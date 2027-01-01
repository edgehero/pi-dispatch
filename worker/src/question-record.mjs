/**
 * The question record (issue #917, REQ-QUESTION-LIFECYCLE, DES-QUESTION-RECORD-IS-THE-TRUTH, INT-QUESTION-STATE-CONTRACT):
 * one durable record per item, flow and key, and the only truth every console surface reads about a question a skill
 * asked. Distinct from the zero-touch `question-groups*` modules, which group parked questions for answer drafts.
 *
 * Every transition is one Valkey script, a compare-and-set on the record (`approval-state.mjs`'s shape): a label, a
 * queue payload or a second reply cannot replace the first accepted answer, and an unrelated run has no transition at
 * all. THE COMPLETE LIST OF WRITERS, each with its own operation below:
 *   1. a bound answer (`answer`, then `claim` by the continuation it started);
 *   2. in resume mode, the run that resumed the parked transcript (`resumed`, `parkedSource.runId === askedRunId`), never a
 *      To do's (issue #1470), which a run that goes on with the conversation leaves as it is;
 *   3. `withdraw_question` from a completed run of the same item and flow that started after the ask (`withdraw`, by
 *      `flow`);
 *   4. an operator's withdraw, person-only and audited (`withdraw`, by `operator`), of an open question or of an
 *      answered one its continuation has not claimed, whose queued continuation then refuses itself;
 *   5. the sweep: expiry (`expire`: an open question past its 30 days, or an answered one whose continuation never
 *      claimed it, `unclaimed`), the item closing, merging or going away (`close`), a trigger change (`withdraw`, by
 *      `policy`);
 *   6. the cap (`publish` supersedes the oldest; a resident's one cap is `QUESTION_CAP_PER_RESIDENT`);
 *   7. the cancel of a waiting job that carries its answer (`cancel`, issue #1436, cancel-state.mjs): a cancel holds, so the
 *      question ends with the job and the sweep queues nothing for it;
 *   8. on an open To do alone (issue #1470), a person's tick of its steps and hold until a day (`tick`, `hold`, `release`),
 *      which leave it open;
 *   9. the run an answer started, where it ended before its container did anything (`giveBack`, issue #1470): the question is
 *      open again, as it was, and says why. A claim is made at the pickup and the container's start is written on it, so a
 *      spend limit or a pending approval takes no answer away. What a project's council answered (issue #1241) goes back in one
 *      step with the council's own record.
 * Asking again (`publish`) updates the same record: a new generation, one more ask, the newest run and text. Nothing
 * piles up, and the fixed "how to answer" comment is the caller's to post only when a record OPENS.
 *
 * A RESIDENT'S QUESTION (issue #1166): the same record, whose subject is a resident and a key (`questionResidentOf`,
 * `residentQuestionId`) in place of an item, flow and key, in the record-only mode `page` (`QUESTION_RECORD_MODES`: the
 * shared `QUESTION_MODES` and the runner's twin stay as they are), always version 2. It is asked by a `question` block on
 * the resident's living page, which its lease holder publishes behind the lease's fence on every read: the block's
 * normalized digest is the record's `askedRunId`, so the same block in any state changes nothing, a changed block asks
 * again with a new generation (an answer drawn on the older one is refused), and only a block that came back after it
 * left the page, or after its entry stopped asking, opens it again. Its writers: the holder (`publish`; `withdraw` and
 * `close` with cause `page` when the block leaves, an open record withdrawn and an answered or delivered one closed, or a
 * delivered one when its entry is removed; and
 * `deliver`, answered to claimed once the answer's file is in its `/inbox`), a person's console answer (`answer`, an
 * operator only, queuing nothing), and the policy (`withdraw` by `policy` when the entry goes or stops asking, by the
 * holder or the sweep). An operator's withdraw is refused: a resident's question goes when it leaves its page. The
 * resident's subject set holds its open, answered and delivered records, so the holder finds them without the page.
 *
 * A TO DO (issue #1470): a question whose options are `todo`, always version 3. What it adds is `todo` (the steps, the day, the
 * cost and the rest as asked), `ticks`, `hold` and, once reported, `answer.report`. A person settles it by a report (`answer`,
 * an operator's alone), and its continuation goes on as a fresh question's does in BOTH modes: in resume mode the record keeps
 * the asking job's data too, so the report needs no comment trigger, no parked mark and no job the queue still keeps, and the
 * run it starts resumes the saved conversation. A hold moves `expiresAt` and the due index past its day, and a record with
 * one is never the question a cap sets aside. Every move on one names its generation.
 *
 * A QUESTION OF A TASK ON A FOLDER (issue #1474): the same record, whose item is the task (`local`, its project, its number), always
 * version 5 and always fresh. Nothing is posted and no comment answers it: an operator does, by name, on the task's page, and says with
 * the answer where the next run starts (`answer.base`: the change so far, or the folder as it is). The run that goes on is the task's
 * own next one, which its folder's host puts in line (folder-task-taker.mjs); the sweep queues nothing for it.
 *
 * A PHOTO (issue #1475) in a To do's report is kept beside its record, under its own key, and moves with it in this script: put there
 * while the To do is open (`photo`), named by its digest in the report, kept as long as the record from then on, and gone with a To
 * do that ends unreported or asks for something else.
 *
 * Text, a choice's label (issue #1165) and the commented question's id are private: stored here, scrubbed, and never in
 * a run record, a log or an index.
 * `continueJob` (fresh mode) is the asking job's data, worker-authored, kept as a JSON string so the script's JSON codec
 * never rewrites a number or an empty list in it, bounded at 128 KiB. Methods return `{ ok, ... }`, `{ refused }` or
 * `{ error }`; a read of a missing record is `{ ok: true, record: null }`. A record of a newer version reads as
 * `{ newer: true }`: shown, never changed.
 */
import { createHash } from "node:crypto";
import { JOB_FIELD, queueKey } from "./bullmq-internals.mjs";
import { ANSWER_TEXT_MAX_BYTES, scrubAnswerText } from "./console-answer.mjs";
import { folderTaskOfJob, localItemOfRecord, parseLocalItem } from "./local-item.mjs";
import { goesOf, LOST, WOKEN, WOKEN_TTL_MS, wokenKey } from "./question-pause-store.mjs";
import { residentNameProblem } from "./container-names.mjs";
import { isNoLimit } from "./no-limit.mjs";
import { normalizeChoices, QUESTION_CHOICE_KEY_RE, QUESTION_CUES, QUESTION_KEY_RE, QUESTION_MODES, QUESTION_OPTIONS, QUESTION_TODO_CUE, QUESTION_TODO_OPTIONS, questionTextValid } from "./question-contract.mjs";
import { closedSitesOk } from "./closed-sites.mjs";
import { normalizeTodoReport, TODO_HOLD_KINDS, TODO_HOLD_MAX_MS, TODO_OUTCOMES, todoPublicOutcome, todoWay, todoFactsOf, todoHoldNote, todoHoldProblem, todoStepOf } from "./question-todo.mjs";
import { questionSetOf } from "./question-set.mjs";
import { RECORD_REASON_RE } from "./record-reason.mjs";
import { REQUEST_DEFAULT_PRIORITY, REQUEST_PRIORITIES, REQUEST_STEP_KINDS, REQUEST_TODO_REPORT, REQUEST_TODO_STEPS_MAX, requestCounts, requestDetailsOf } from "./request-contract.mjs";
import { FORGE_JOB_RETENTION_MS } from "./retention.mjs";
import { TODO_PHOTO_MAX_BYTES, TODO_PHOTO_TYPES, TODO_PHOTO_UNREPORTED_MS, TODO_PHOTOS_TOTAL_MAX } from "./todo-photo.mjs";
import { WORKER_NAME_RE } from "./worker-name.mjs";

/**
 * The highest record version this build reads (DES-STORE-VERSION-WHEN-NEEDED). A record is written at the LOWEST version
 * its content needs (`questionRecordVersionFor`), so a record of today's content stays at 1 and an older build reads it.
 */
export const QUESTION_RECORD_VERSION = 10;
/**
 * The record version each answer option needs, beside 1 for the rest (issue #1165): an older build refuses an option it
 * does not know, and one unreadable record fails a console's whole read of the store, where a newer one is skipped.
 */
export const QUESTION_OPTION_VERSIONS = Object.freeze({ choice: 2, todo: 3 });
/**
 * The record version each cue needs, beside 1 for issue #917's four (issue #1470): a cue an older build does not know fails
 * its whole read of the store exactly as an option does, so a new one needs a rule here even where its options are old.
 */
export const QUESTION_CUE_VERSIONS = Object.freeze({ action: 3 });
/**
 * The record version each subject beside an item needs (issue #1166): a resident's question, whose fields and mode an
 * older build refuses, so it reads such a record as newer (shown, never changed) rather than as a broken store.
 */
export const QUESTION_SUBJECT_VERSIONS = Object.freeze({ resident: 2 });
/**
 * The version of a resident's To do (issue #1462): a record of mode `page` and options `todo`. A build of issue #1470 reads 3 and
 * holds a To do to a job's (`todoFieldsOk` refused one of mode `page`), so it would read such a record as broken, and one broken
 * record fails a console's whole read of the store; at 4 it is newer there, skipped and never changed.
 */
export const QUESTION_RESIDENT_TODO_VERSION = 4;
/**
 * The version of a record whose answer came back because its run did not start (`returned`, issue #1470): an older build would
 * answer it under the continuation id the refused run still holds in the queue, so the answer would start nothing.
 */
export const QUESTION_RETURNED_VERSION = 3;
/**
 * The version of a record whose kept job has a limit its trigger lifted ("none", issue #1456): an older build would queue the
 * answer's run from that job with the word in it and no job data version beside it, so a worker of that build would take it, hand
 * the word to its container, which ends on it, and read the cap as 0.
 */
export const QUESTION_LIFTED_VERSION = 3;

/**
 * The version of a question of a task on a folder (issue #1474), whose item an older build cannot read: it would take the record for a
 * broken one, and one broken record fails a console's whole read of the store.
 */
export const QUESTION_FOLDER_TASK_VERSION = 5;
/**
 * The version of a To do that asks for a photo (issue #1475): an older console shows no field for it, and its report would say nothing
 * of the photo pi asked for.
 */
export const QUESTION_PHOTO_VERSION = 5;

/**
 * The version of a To do with a step that is an object (issue #1743): an older build takes a step for a line of text alone, so it would read
 * the record as broken, and one broken record fails a console's whole read of the store.
 */
export const QUESTION_STEPS_VERSION = 6;
const holdsSteps = (todo) => Array.isArray(todo?.steps) && todo.steps.some((step) => typeof step !== "string");

/**
 * The version of a To do that says what was tried first, names a site or holds the sites that were closed to its task, and of one a person sent
 * another way (issue #1745): an older build refuses the key, the request or the outcome, and one broken record fails a console's whole read.
 */
export const QUESTION_WAYS_VERSION = 7;
const waysIn = ({ options, todo, request, closedSites, answer, returned }) => options === QUESTION_TODO_OPTIONS && (todo?.tried !== undefined || request?.todo?.tried !== undefined || request?.egressHosts !== undefined || request?.changed !== undefined || closedSites !== undefined || todoWay(answer?.report?.outcome) || todoWay(returned?.report?.outcome));

/**
 * The version of a resident's question that shows a picture (issue #1704): an older console asks for every picture as a file of a run, and this one
 * is kept with the question, so it would show an address that opens nothing.
 */
export const QUESTION_RESIDENT_IMAGES_VERSION = 8;
const showsImages = (request) => requestDetailsOf(request).some((detail) => Array.isArray(detail?.images) && detail.images.length > 0);

/** Whether a To do's object, or an ask's request that holds one, wants a photo back (issue #1475). */
const asksPhoto = (todo) => todo?.report?.photo !== undefined;

/**
 * The version of a resident's To do that asks for a photo (issue #1653): an earlier worker hands its report over with the photo's digest where the
 * path belongs, and has then handed it over for good. It leaves this one alone, so the report waits for a worker that brings the photo along.
 */
export const QUESTION_RESIDENT_PHOTO_VERSION = 9;

/**
 * The version of a record that holds its next question (issue #1857): one that another run asked under the same key while the answer to this
 * one waited for its run. An older build would take the answer and never open it.
 */
export const QUESTION_NEXT_VERSION = 10;

/** The version a record of these fields needs: the highest its item, its options, its cue, its subject, a resident's To do or pictures, a photo, a step that is an object, a returned answer, one waiting behind it and a kept job's lifted limit need, else 1. */
export function questionRecordVersionFor({ kind, options, cue, resident, sends, continueJob, todo, request, closedSites, answer, returned, next } = {}) {
	const of = (table, value) => (typeof value === "string" && Object.hasOwn(table, value) ? table[value] : 1);
	const residentOf = resident !== undefined && resident !== null;
	return Math.max(next !== undefined ? QUESTION_NEXT_VERSION : 1, waysIn({ options, todo, request, closedSites, answer, returned }) ? QUESTION_WAYS_VERSION : 1, of(QUESTION_OPTION_VERSIONS, options), of(QUESTION_CUE_VERSIONS, cue), residentOf ? QUESTION_SUBJECT_VERSIONS.resident : 1, residentOf && options === QUESTION_TODO_OPTIONS ? QUESTION_RESIDENT_TODO_VERSION : 1, residentOf && showsImages(request) ? QUESTION_RESIDENT_IMAGES_VERSION : 1, sends !== undefined ? QUESTION_RETURNED_VERSION : 1, isNoLimit(continueJob?.maxTurns) || isNoLimit(continueJob?.maxCostUsd) ? QUESTION_LIFTED_VERSION : 1, kind === LOCAL_KIND ? QUESTION_FOLDER_TASK_VERSION : 1, options === QUESTION_TODO_OPTIONS && (asksPhoto(todo) || asksPhoto(request?.todo)) ? (residentOf ? QUESTION_RESIDENT_PHOTO_VERSION : QUESTION_PHOTO_VERSION) : 1, options === QUESTION_TODO_OPTIONS && (holdsSteps(todo) || holdsSteps(request?.todo)) ? QUESTION_STEPS_VERSION : 1);
}
/**
 * The record-only ask mode of a resident's question (issue #1166): no run parks and no continuation runs, so it is none
 * of the two modes a skill's question arms (`QUESTION_MODES`, shared with the runner), and only the record knows it.
 */
export const QUESTION_PAGE_MODE = "page";
export const QUESTION_RECORD_MODES = Object.freeze([...QUESTION_MODES, QUESTION_PAGE_MODE]);
export const QUESTION_PREFIX = "run:question:";
export const QUESTION_RECORD_PREFIX = `${QUESTION_PREFIX}q:`;
export const QUESTION_ITEM_PREFIX = `${QUESTION_PREFIX}item:`;
export const QUESTION_OPEN_KEY = `${QUESTION_PREFIX}open`;
export const QUESTION_DUE_KEY = `${QUESTION_PREFIX}due`;
export const QUESTION_CHECK_KEY = `${QUESTION_PREFIX}check`;
/**
 * Issue #1166: the residents' open questions, an index beside `QUESTION_OPEN_KEY` (which still holds them, for every
 * reader), so a console reads the residents' and the skills' questions each to its own bound.
 */
export const QUESTION_RESIDENT_OPEN_KEY = `${QUESTION_PREFIX}open:resident`;
/**
 * Issue #1166: one hash per resident, `<prefix>resident:<sha256 of ["resident", name]>`: `v`, raised by every write to one
 * of its records, which its holder's delivery pass and a console's read of its page compare before they read the records
 * again; and `opened` since `since`, the questions it opened in the window (`QUESTION_RESIDENT_OPENS_MAX`).
 */
export const QUESTION_RESIDENT_PREFIX = `${QUESTION_PREFIX}resident:`;

/** The states. `open` needs a person; `answered` waits for its continuation; the rest are terminal. */
export const QUESTION_STATES = Object.freeze(["open", "answered", "claimed", "withdrawn", "closed", "expired", "superseded"]);
export const QUESTION_TERMINAL_STATES = Object.freeze(["claimed", "withdrawn", "closed", "expired", "superseded"]);
/**
 * Why a record closed, by state: who withdrew it, what the item did, or the cap. `page` (issue #1166): a resident's
 * question whose block left its living page, withdrawn while open, closed once answered or delivered. `cancel` (issue
 * #1436): the job that carried its answer was cancelled while it waited.
 */
export const QUESTION_CLOSE_CAUSES = Object.freeze({ withdrawn: ["flow", "operator", "policy", "page", "cancel"], closed: ["merged", "closed", "gone", "page"], expired: ["expiry", "unclaimed"], superseded: ["cap"] });

/**
 * A question expires a fixed 30 days after its latest ask; there is no per-trigger timeout. The same span bounds an
 * ANSWERED record whose continuation never claims it (`answer.claimBy`): until then the sweep queues the continuation
 * again under its own job id, and at that instant the record ends `expired` (cause `unclaimed`), so no key is dead for good.
 */
export const QUESTION_EXPIRY_MS = 30 * 86_400_000;
/**
 * How long a terminal record is kept, in MILLISECONDS: a day past a forge job's retention, so the state a run record
 * points at outlives every run record and queued job that names it. Derived, `APPROVAL_FINISHED_TTL_MS`'s rule.
 */
export const QUESTION_FINISHED_TTL_MS = FORGE_JOB_RETENTION_MS + 86_400_000;
/** The caps: open questions per item and flow (a fourth key supersedes the oldest), and per item. */
export const QUESTION_CAP_PER_FLOW = 3;
export const QUESTION_CAP_PER_ITEM = 8;
/**
 * The open questions one resident holds (issue #1166), in place of both caps above, which a resident's record (no item,
 * no flow) would otherwise meet at its fourth question: the most question blocks its page holds
 * (`RESIDENT_PAGE_QUESTIONS_MAX`, resident-page.mjs; a test pins the pair, since importing it here would carry the page's
 * redactor into every reader of this store). Its holder withdraws a block that left the page before it publishes the
 * rest, so the cap takes a question only after a withdraw that failed: a hard bound on what one resident keeps open.
 */
export const QUESTION_CAP_PER_RESIDENT = 50;
/**
 * The most ids of a resident's subject set its holder reads in one pass (`onResident`): twice its cap, since the set
 * keeps its answered and delivered records beside its open ones, and a pass after a page change still finds the records
 * of the blocks that left it. A pass that could not read them all says so (`complete: false`).
 */
export const QUESTION_RESIDENT_READ_MAX = 2 * QUESTION_CAP_PER_RESIDENT;
/**
 * The questions one resident may open or open again in `QUESTION_RESIDENT_OPENS_WINDOW_MS` (issue #1166): twice its cap
 * an hour, so a page that names new keys on every read (its own code chooses them, often a model) makes at most this many
 * records an hour, and pays a scan at most this often. Past it `publish` is refused `question-rate` before it writes
 * anything, and its holder asks the rest again at the next read after the window. A page that keeps its keys asks nothing
 * new and meets no rate at all.
 */
export const QUESTION_RESIDENT_OPENS_MAX = 2 * QUESTION_CAP_PER_RESIDENT;
export const QUESTION_RESIDENT_OPENS_WINDOW_MS = 3_600_000;
/**
 * How long a resident's question is kept once it ended unanswered because its block left the page (`withdrawn`, cause
 * `page`) or the cap set it aside (`superseded`): a day, not `QUESTION_FINISHED_TTL_MS`'s 32. Long enough that a block
 * back within the day opens the same record at a new generation (an answer drawn on the older one refused); short enough
 * that a page churning its keys at the rate's bound keeps at most a day of such records. An answered or delivered
 * record, and one its entry's policy withdrew, keep the 32 days.
 */
export const QUESTION_RESIDENT_DROPPED_TTL_MS = 86_400_000;
/**
 * How often the sweep judges one resident's record against its entry (issue #1166): two hours, not the item checks' 30
 * minutes, since its holder withdraws its questions at once when its entry stops asking or goes, and the sweep is the
 * backstop for a resident no holder keeps. A full page of them would otherwise crowd the item checks every worker shares.
 */
export const QUESTION_RESIDENT_CHECK_INTERVAL_MS = 2 * 3_600_000;
/** How often the sweep reads one open question's item state, and the most reads one tick makes. */
export const QUESTION_CHECK_INTERVAL_MS = 30 * 60_000;
/** Issue #1857: how long a failed run may still be recovered by whoever finds it stalled; only then does what was asked behind its answer open. */
export const QUESTION_NEXT_SETTLE_MS = 5 * 60_000;
/** The recoveries a run may have, `RECOVERY_CAP` of recovery-queue.mjs (see `recoveredKeys`). */
const RECOVERIES = 2;
export const QUESTION_CHECKS_PER_TICK = 20;
/** The asking job's data a fresh-mode record keeps, in bytes, and the run ids it remembers. */
export const QUESTION_CONTINUE_JOB_MAX_BYTES = 128 * 1024;
/**
 * Issue #1238: the most bytes an ask's request fields take in a record, as JSON. The contract's bounds come to some 49,000
 * characters of text since issue #1356's summary (up to three bytes each as UTF-8, each link written out to at most 2,048),
 * inside it; a larger object is not one the contract let through. `worker/test/request-fields.test.mjs` builds the worst
 * case and holds it inside.
 */
export const QUESTION_REQUEST_MAX_BYTES = 192 * 1024;
export const QUESTION_RUNS_KEPT = 5;

const ID = /^[a-f0-9]{64}$/;
const RUN_ID = /^[A-Za-z0-9._:-]{1,200}$/;
// A console token's name, `consoleAnswerBy`'s rule (TOKEN_NAME_RE): who answered a resident's question, an operator's read.
const BY = /^[a-z0-9._-]{1,32}$/;
/** For whom an agent's session did it (issue #1736): a token's name, or null where a person did it. */
const forOk = (name) => name === null || (typeof name === "string" && BY.test(name));
/** Who ticked or reported, for a page: the name, with whom a session did it for behind it (`signerOf`'s words). One this can't read is left out. */
const whoOf = (x) => (typeof x.for === "string" && BY.test(x.for) ? `${x.by} for ${x.for}` : x.by);
// A resident page's item (`residentPageItemOf`'s shape, resident-page.mjs), kept on a resident's question as written.
const PAGE_ITEM = /^[a-z]{2,16}:[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)+#[1-9][0-9]{0,9}$/;
const word = (v, max = 256) => typeof v === "string" && v.length > 0 && v.length <= max && !/[\u0000-\u001f\u007f]/u.test(v);
const instant = (v) => Number.isSafeInteger(v) && v >= 0;
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const hash = (value) => createHash("sha256").update(value).digest("hex");
/** Valkey's own digest (`redis.sha1hex`), by which a council's settle compares what it read with what is there. */
const sha1 = (text) => createHash("sha1").update(String(text)).digest("hex");
const ITEM_TYPES = ["issue", "pull_request"];

/** What a record of a folder's own task calls its item (issue #1474), as a local job calls its kind. */
const LOCAL_KIND = "local";
const LOCAL_TARGET = "task";

/** The task on a folder a record, an ask or a local job is about, as its reference (`local:ops#15`), or null (issue #1474). */
export function questionTaskOf(source) {
	if (source?.kind !== LOCAL_KIND) return null;
	const own = folderTaskOfJob(source);
	if (own !== null) return own.item;
	return localItemOfRecord(source);
}

/**
 * The item a job or record is about, normalized, or null. The repository is compared without case, as forges do. Issue #1474: a task on a
 * folder is one too, `{ kind: "local", repo: <its project>, target: { type: "task", number } }`, from its record or from its run's job.
 */
export function questionItemOf(source) {
	const task = questionTaskOf(source);
	if (task !== null) {
		const { project, number } = parseLocalItem(task);
		return { kind: LOCAL_KIND, repo: project, target: { type: LOCAL_TARGET, number } };
	}
	if (source?.kind === LOCAL_KIND) return null;
	if (!word(source?.kind, 32) || !word(source?.repo) || !ITEM_TYPES.includes(source?.target?.type) || !Number.isSafeInteger(source.target.number) || source.target.number <= 0) return null;
	return { kind: source.kind, repo: source.repo, target: { type: source.target.type, number: source.target.number } };
}

const itemTuple = (item) => [item.kind, String(item.repo).toLowerCase(), item.target.type, item.target.number];

/**
 * The resident a record or an ask is about (issue #1166), `{ resident }`, or null: a resident's name by the worker's name
 * rule, on a record of the `page` mode only. Beside `questionItemOf`, which knows only items.
 */
export function questionResidentOf(source) {
	return source?.mode === QUESTION_PAGE_MODE && typeof source.resident === "string" && residentNameProblem(source.resident) === null ? { resident: source.resident } : null;
}

/** The record's id: a digest of the item, the flow and the key, so no attacker text is ever a Valkey key. */
export function questionId({ kind, repo, target, flow, key }) {
	const item = questionItemOf({ kind, repo, target });
	if (!item || !word(flow, 200) || typeof key !== "string" || !QUESTION_KEY_RE.test(key)) return null;
	return hash(JSON.stringify([...itemTuple(item), flow, key]));
}

/**
 * A resident's question's id (issue #1166): a digest of the resident's name and the block's key. Its tuple has three
 * members where an item's has six, so it can never be an item's id.
 */
export function residentQuestionId(name, key) {
	if (residentNameProblem(name) !== null || typeof key !== "string" || !QUESTION_KEY_RE.test(key)) return null;
	return hash(JSON.stringify(["resident", name, key]));
}

/** The set of open ids on an item. */
export function questionItemKey(source, prefix = QUESTION_PREFIX) {
	const item = questionItemOf(source);
	return item ? `${prefix}item:${hash(JSON.stringify(itemTuple(item)))}` : null;
}

/**
 * The subject set of a record or an ask: its item's set (`questionItemKey`), or a resident's (issue #1166), which holds
 * its open, answered and delivered records, so its holder finds every question it still owes a person or a file.
 */
export function questionSubjectKey(source, prefix = QUESTION_PREFIX) {
	const resident = questionResidentOf(source);
	return resident ? `${prefix}item:${hash(JSON.stringify(["resident", resident.resident]))}` : questionItemKey(source, prefix);
}

/**
 * Every key of one store, from its prefix: `run:question:` in every deployment. A test passes its own prefix so its
 * records and its sweep's fleet-wide indexes are its own, never another suite's (the indexes are global by design).
 */
export function questionKeys(prefix = QUESTION_PREFIX) {
	return { prefix, recordPrefix: `${prefix}q:`, record: (id) => `${prefix}q:${id}`, item: (source) => questionSubjectKey(source, prefix), open: `${prefix}open`, due: `${prefix}due`, check: `${prefix}check`, decision: (decisionId) => `${prefix}decision:${hash(String(decisionId))}`, photo: (id) => `${prefix}photo:${id}`, photos: `${prefix}photos`, residentOpen: `${prefix}open:resident`, resident: (name) => `${prefix}resident:${hash(JSON.stringify(["resident", name]))}` };
}

/**
 * What a record says of ONE run's ask (issue #917): a run waits on its question only while the record is open AND the
 * record's current ask is still that run's (`generation`). A record asked again since (a later run of a resume chain, or
 * a re-ask under the same key) is `asked-again` for the older run, so one question is one waiting row on every surface.
 * Null without a record; every other state is the record's own.
 */
export function questionStateForRun(record, asked) {
	if (!record || typeof record !== "object" || typeof record.state !== "string") return null;
	if (record.state === "open" && Number.isSafeInteger(asked?.generation) && Number.isSafeInteger(record.generation) && record.generation !== asked.generation) return "asked-again";
	return record.state;
}

/**
 * A resident's ask (issue #1166), from its page's `question` block: `{ resident, key, cue, options, choices?, text, item?,
 * mode: "page", runId, at, worker }`, `runId` the block's normalized digest (64 hex) and `worker` the entry's worker,
 * whose sweep judges the record's policy. The text is required (a person reads it on the console) and scrubbed as an
 * answer is. Null for anything else.
 */
function normalizedPageAsk(ask) {
	const subject = questionResidentOf(ask);
	// Issue #1462: a page of version 2 may ask for a To do, its cue and its options together as a job's (issue #1470). Its report
	// is a person's word that reaches the resident's /inbox as an answer does, and goes on with no run.
	if (!subject || typeof ask.key !== "string" || !QUESTION_KEY_RE.test(ask.key) || !QUESTION_CUES.includes(ask.cue) || !QUESTION_OPTIONS.includes(ask.options) || (ask.cue === QUESTION_TODO_CUE) !== (ask.options === QUESTION_TODO_OPTIONS)) return null;
	const todo = ask.options === QUESTION_TODO_OPTIONS;
	if (!ID.test(ask.runId ?? "") || !instant(ask.at) || !questionTextValid(ask.text) || typeof ask.worker !== "string" || !WORKER_NAME_RE.test(ask.worker)) return null;
	if (ask.item !== undefined && (typeof ask.item !== "string" || !PAGE_ITEM.test(ask.item))) return null;
	const choices = ask.options === "choice" ? normalizeChoices(ask.choices) : null;
	if ((ask.options === "choice") !== (choices !== null) || (ask.options !== "choice" && ask.choices !== undefined)) return null;
	const text = scrubAnswerText(ask.text);
	if (!questionTextValid(text)) return null;
	const out = { resident: subject.resident, key: ask.key, cue: ask.cue, options: ask.options, mode: QUESTION_PAGE_MODE, runId: ask.runId, at: ask.at, text, worker: ask.worker, needed: questionRecordVersionFor({ options: ask.options, resident: subject.resident, request: ask.request, closedSites: todo ? ask.closedSites : undefined }) };
	if (choices !== null) {
		out.choices = normalizeChoices(choices.map((choice) => ({ key: choice.key, label: scrubAnswerText(choice.label) })));
		if (out.choices === null) return null;
	}
	if (ask.item !== undefined) out.item = ask.item;
	if (!closedOn(ask, out)) return null;
	// Issue #1495: its request fields, as a job's ask's are kept (`normalizedAsk`): PRIVATE like `text`, judged against its
	// item's forge when its page was, scrubbed before it got here (resident-questions.mjs, `scrubRequest`), kept only as a
	// plain object of bounded size, and with the block's digest as the ask that wrote them, so `questionRequestOf` reads them
	// for this block's words alone. Issue #1462: a To do's own object is the record's, beside its ticks and its hold, as a job's.
	if (ask.request !== undefined) {
		if (ask.request === null || typeof ask.request !== "object" || Array.isArray(ask.request) || Buffer.byteLength(JSON.stringify(ask.request)) > QUESTION_REQUEST_MAX_BYTES) return null;
		const { todo: asked, ...fields } = ask.request;
		if (asked !== undefined && (!todo || !todoAsked(asked))) return null;
		if (asked !== undefined) out.todo = asked;
		if (asked === undefined || Object.keys(fields).length > 0) out.request = { ...fields, askedRunId: ask.runId };
	}
	return out;
}

/** The sites that were closed to a To do's task (issue #1745, `closed-sites.mjs`), put on `out`: false for a list this build did not make. */
function closedOn(ask, out) {
	if (ask.closedSites === undefined) return true;
	if (ask.options !== QUESTION_TODO_OPTIONS || !closedSitesOk(ask.closedSites)) return false;
	out.closedSites = structuredClone(ask.closedSites);
	return true;
}

/** A new ask, held to the contract before it reaches the script. Returns the record's fields, or null. */
function normalizedAsk(ask) {
	if (ask?.mode === QUESTION_PAGE_MODE) return normalizedPageAsk(ask);
	const item = questionItemOf(ask);
	// Issue #1474: a task on a folder has no conversation to go back to and no comment that could answer it.
	if (item?.kind === LOCAL_KIND && (ask.mode !== "fresh" || ask.commentId !== undefined)) return null;
	if (!item || !word(ask?.flow, 200) || typeof ask.key !== "string" || !QUESTION_KEY_RE.test(ask.key) || !QUESTION_CUES.includes(ask.cue) || !QUESTION_OPTIONS.includes(ask.options) || !QUESTION_MODES.includes(ask.mode)) return null;
	if (!RUN_ID.test(ask.runId ?? "") || !instant(ask.at) || (ask.text !== undefined && !questionTextValid(ask.text))) return null;
	// Issue #1470: a To do is its cue and its options together.
	const todo = ask.options === QUESTION_TODO_OPTIONS;
	if ((ask.cue === QUESTION_TODO_CUE) !== todo) return null;
	// Fresh mode's continuation knows only what the question says, so a fresh record without it is never written; nor a To
	// do's, whose text is all it must have.
	if ((ask.mode === "fresh" || todo) && ask.text === undefined) return null;
	if (ask.commentId !== undefined && !/^(?:[1-9][0-9]{0,19}|[a-fA-F0-9-]{36})$/.test(ask.commentId)) return null;
	if (ask.triggerIndex !== undefined && (!Number.isSafeInteger(ask.triggerIndex) || ask.triggerIndex < 0)) return null;
	if (ask.configDigest !== undefined && !ID.test(ask.configDigest)) return null;
	// Issue #1165: a `choice` question's choices come with it and only with it; each label is model text, scrubbed as the
	// question is.
	const choices = ask.options === "choice" ? normalizeChoices(ask.choices) : null;
	if ((ask.options === "choice") !== (choices !== null) || (ask.options !== "choice" && ask.choices !== undefined)) return null;
	if (ask.startedAt !== undefined && !instant(ask.startedAt)) return null;
	const out = { ...item, flow: ask.flow, key: ask.key, cue: ask.cue, options: ask.options, mode: ask.mode, runId: ask.runId, at: ask.at, needed: questionRecordVersionFor(ask), ...(ask.startedAt !== undefined ? { startedAt: ask.startedAt } : {}) };
	if (choices !== null) {
		out.choices = normalizeChoices(choices.map((choice) => ({ key: choice.key, label: scrubAnswerText(choice.label) })));
		if (out.choices === null) return null;
	}
	if (!closedOn(ask, out)) return null;
	if (ask.projectId !== undefined) out.projectId = ask.projectId;
	if (ask.azure !== undefined) out.azure = ask.azure;
	if (typeof ask.text === "string") out.text = scrubAnswerText(ask.text);
	// Issue #1238: the ask's request fields, PRIVATE like `text`, judged against the job's forge and scrubbed with its
	// redactor before they got here (question-runtime.mjs readQuestionHandoff, request-fields.mjs scrubRequest). Kept
	// only as a plain object of bounded size; the publish sets or clears it on every ask, so a record holds its open
	// generation's fields and never an earlier ask's. No version: a reader that does not know the field skips it. The
	// fields carry the run that asked (`askedRunId`): a worker of an earlier release re-asking copies only its own fields
	// and leaves this one as it was, and `questionRequestOf` then reads none rather than the earlier ask's.
	if (ask.request !== undefined) {
		if (ask.request === null || typeof ask.request !== "object" || Array.isArray(ask.request) || Buffer.byteLength(JSON.stringify(ask.request)) > QUESTION_REQUEST_MAX_BYTES) return null;
		// Issue #1470: a To do's own object is the record's, beside its ticks and its hold, and no request field.
		const { todo: asked, ...fields } = ask.request;
		if (asked !== undefined && (!todo || !todoAsked(asked))) return null;
		if (asked !== undefined) out.todo = asked;
		if (asked === undefined || Object.keys(fields).length > 0) out.request = { ...fields, askedRunId: ask.runId };
	}
	if (ask.commentId !== undefined) out.commentId = ask.commentId;
	if (ask.triggerIndex !== undefined) out.triggerIndex = ask.triggerIndex;
	if (ask.configDigest !== undefined) out.configDigest = ask.configDigest;
	// Issue #1470: which trigger asked, by what makes it that trigger and not by its place in the file, and whether the run's
	// conversation could not be saved. The run that asked stands on it, as on the request: a worker of an earlier release that
	// asks again leaves this field behind, and `questionAskerOf` then reads none rather than the earlier ask's.
	if (ask.asker !== undefined) {
		const asker = normalizedAsker(ask.asker);
		if (asker === null) return null;
		out.asker = { ...asker, askedRunId: ask.runId };
	}
	if (ask.mode === "resume") {
		if (!word(ask.sessionKey) || !word(ask.host)) return null;
		out.sessionKey = ask.sessionKey;
		out.host = ask.host;
	}
	// Issue #1470: a resume-mode To do keeps the asking job's data as a fresh question does, since its report starts that
	// trigger's next run itself, however long after; and when its saved conversation goes, which bounds a hold.
	if (todo && ask.sessionUntil !== undefined && ask.sessionUntil !== null) {
		if (ask.mode !== "resume" || !instant(ask.sessionUntil)) return null;
		out.sessionUntil = ask.sessionUntil;
	}
	if (ask.mode === "fresh" || todo) {
		if (!ask.continueJob || typeof ask.continueJob !== "object" || Array.isArray(ask.continueJob)) return null;
		const json = JSON.stringify(ask.continueJob);
		if (Buffer.byteLength(json) > QUESTION_CONTINUE_JOB_MAX_BYTES) return null;
		out.continueJobJson = json;
		if (ask.queue !== undefined) {
			if (!word(ask.queue, 80)) return null;
			out.queue = ask.queue;
		}
	}
	return out;
}

/** What a match says of the trigger it was on, the words `forgeTriggerMismatch` reads. */
const ASKER_WORDS = Object.freeze(["type", "action", "label", "phrase"]);

/** The asker as the record keeps it: `{ flow, matched?, run?, unsaved?, review?, main?, mainSince? }`, `flow` the trigger's own (`laneFlowOf`), `run` what its run was made of (`askerRunDigest`), or null. */
function normalizedAsker(asker) {
	if (!isObject(asker) || !word(asker.flow, 200)) return null;
	if (asker.run !== undefined && (typeof asker.run !== "string" || !/^[a-f0-9]{64}$/.test(asker.run))) return null;
	const m = asker.matched;
	if (m !== undefined && (!isObject(m) || !Number.isSafeInteger(m.index) || m.index < 0 || ASKER_WORDS.some((key) => m[key] !== undefined && !word(m[key], 400)))) return null;
	return { flow: asker.flow, ...(m !== undefined ? { matched: { index: m.index, ...Object.fromEntries(ASKER_WORDS.filter((key) => m[key] !== undefined).map((key) => [key, m[key]])) } } : {}), ...(asker.run !== undefined ? { run: asker.run } : {}), ...(typeof asker.main === "string" && word(asker.main, 64) ? { main: asker.main, ...(Number.isSafeInteger(asker.mainSince) ? { mainSince: asker.mainSince } : {}) } : {}), ...(asker.unsaved === true ? { unsaved: true } : {}), ...(asker.review === true ? { review: true } : {}) };
}

/**
 * Who asked a record's question (issue #1470): `{ flow, matched?, run?, unsaved? }`, or null for a record that does not say (an earlier
 * release's, or one such a worker asked again). `unsaved`: the conversation of the run that asked could not be kept, so the run
 * its answer starts begins without it. `review` (issue #1573): the review of that run's change asked, for a test only a person can do.
 */
export function questionAskerOf(record) {
	if (!isObject(record?.asker) || record.asker.askedRunId !== record.askedRunId) return null;
	return normalizedAsker(record.asker);
}

/**
 * The run that an answer to `record` goes on from, whose logins it keeps (issue #1605), or null. A question the worker asks about main (issue #1581) names the
 * run that tested main, or none that ran; its answer starts a new round of the automation that fixes main, which is new work on that automation's own login.
 */
export const goesOnFrom = (record) => (typeof record?.askedRunId === "string" && questionAskerOf(record)?.main === undefined ? record.askedRunId : null);

/**
 * Whether `generation`, as somebody read it, is still the ask this record holds (issue #1470): the current one, or an earlier one
 * that asked for the same (`same`, kept by the store's publish). A run that asks again for exactly what is asked already moves
 * the generation under a person who is answering, and their answer is to the same words.
 */
export function askStands(record, generation) {
	if (!Number.isSafeInteger(generation) || !Number.isSafeInteger(record?.generation)) return false;
	if (record.generation === generation) return true;
	const { from, to } = isObject(record.same) ? record.same : {};
	return to === record.generation && Number.isSafeInteger(from) && generation >= from && generation < record.generation;
}

/** Whether a step's number, as somebody read it at `generation`, is still that step's (issue #1743): not once pi wrote the steps anew since. */
export const stepsStand = (record, generation) => askStands(record, generation) && !(isObject(record.restepped) && generation < record.restepped.generation);

/** Whether a step is one the record keeps: a line, or an object that says what to do and where (issue #1743), whose every part the contract judged as it was asked. */
const stepAsked = (step) => (typeof step === "string" ? step !== "" : isObject(step) && typeof step.do === "string" && step.do !== "" && isObject(step.where) && REQUEST_STEP_KINDS.includes(step.where.kind));

/** Whether `value` is a To do's object as the record keeps it: every part optional, its steps at most the contract's. */
function todoAsked(value) {
	if (!isObject(value)) return false;
	return value.steps === undefined || (Array.isArray(value.steps) && value.steps.length >= 1 && value.steps.length <= REQUEST_TODO_STEPS_MAX && value.steps.every(stepAsked));
}

/** Whether a question's answer starts a job of its own that the record names (`answer.continuation`): a fresh question's and, in either mode, a To do's (issue #1470). */
const startsJob = (record) => record?.mode === "fresh" || record?.options === QUESTION_TODO_OPTIONS;

/** A photo as `readTodoPhoto` hands it out (issue #1475). */
const photoOk = (photo) => isObject(photo) && ID.test(photo.digest ?? "") && Object.hasOwn(TODO_PHOTO_TYPES, photo.type ?? "") && [photo.width, photo.height].every((side) => Number.isSafeInteger(side) && side > 0) && Buffer.isBuffer(photo.bytes) && photo.bytes.length > 0 && photo.bytes.length <= TODO_PHOTO_MAX_BYTES;

const SCRIPT = `local op = ARGV[1]; local at = tonumber(ARGV[2]); local p = cjson.decode(ARGV[3])
local prefix = ARGV[4]; local ttl = tonumber(ARGV[5]); local interval = tonumber(ARGV[6])
local perFlow = tonumber(ARGV[7]); local perItem = tonumber(ARGV[8]); local expiry = tonumber(ARGV[9]); local keep = tonumber(ARGV[10])
local perResident = tonumber(ARGV[11]); local droppedTtl = tonumber(ARGV[12]); local opensMax = tonumber(ARGV[13])
local opensWindow = tonumber(ARGV[14]); local residentInterval = tonumber(ARGV[15]); local holdMax = tonumber(ARGV[16]); local returnedVersion = tonumber(ARGV[17])
local photos = ARGV[18]
-- Issue #1166: a resident's record comes with eight keys, KEYS[7] its resident's hash (\`v\` and the opens window) and
-- KEYS[8] the residents' open index; KEYS[6] its holder's lease, or its own key where no lease is handed.
-- Issue #1470: a move that asks for a run's job has the job's keys there instead, p.recovered of them its recoveries': no resident's.
local resident = #KEYS >= 8 and (tonumber(p.recovered) or 0) == 0
local function decode(raw)
 if not raw then return nil, nil end
 local valid, v = pcall(cjson.decode, raw)
 if not valid or type(v) ~= 'table' then return nil, 'state-invalid' end
 if type(v.version) == 'number' and v.version > ${QUESTION_RECORD_VERSION} then return nil, 'question-newer' end
 if type(v.version) ~= 'number' or v.version < 1 or v.version ~= math.floor(v.version) then return nil, 'state-invalid' end
 return v, nil
end
local function unindex(id)
 redis.call('SREM', KEYS[2], id); redis.call('ZREM', KEYS[3], id); redis.call('ZREM', KEYS[4], id); redis.call('ZREM', KEYS[5], id)
 if resident then redis.call('ZREM', KEYS[8], id) end
end
-- A resident's record's next check: two hours on, and a first one spread over the two after that by its id, so a full
-- page published at once never comes due at once, ahead of every item check the fleet shares.
local function residentCheckAt(id, first)
 if not first then return at + residentInterval end
 return at + residentInterval + (tonumber(string.sub(id, 1, 8), 16) or 0) % residentInterval
end
-- Every write to a resident's record raises its \`v\`, which its holder and a console compare before reading again.
local function touch()
 if resident then redis.call('HINCRBY', KEYS[7], 'v', 1); redis.call('PEXPIRE', KEYS[7], expiry + ttl) end
end
-- Issue #1475: a photo is kept as long as the record that names it, which its report does. Any other goes.
local function photoOf(rec)
 local a = rec.answer
 return type(a) == 'table' and type(a.report) == 'table' and a.report.photo or nil
end
-- It stays for \`ms\` from now, and so does the index that says how much all photos take: one the index forgot would count for nothing.
local function keepPhoto(id, ms)
 local index = string.sub(photos, 1, -2) .. 's'
 redis.call('PEXPIRE', photos .. id, ms)
 if redis.call('PTTL', index) < ms then redis.call('PEXPIRE', index, ms) end
end
local function terminal(rec, state, cause, by)
 if rec.options == 'todo' and not photoOf(rec) then redis.call('DEL', photos .. rec.id) end
 rec.state = state; rec.closed = {cause = cause, at = at}
 if by and by ~= '' then rec.closed.by = by end
 unindex(rec.id)
 -- Issue #1857: what was asked behind it goes with its item or its place, and is the sweep's to open at once where only this one ended.
 if state == 'closed' or state == 'superseded' then rec.next = nil
 elseif type(rec.next) == 'table' then redis.call('ZADD', KEYS[5], at, rec.id) end
end
local function save(key, rec, final)
 redis.call('SET', key, cjson.encode(rec))
 if final then redis.call('PEXPIRE', key, ttl); if photoOf(rec) then keepPhoto(rec.id, ttl) end end
end
local function claimBy(rec)
 local a = rec.answer or {}
 return tonumber(a.claimBy) or ((tonumber(a.at) or 0) + expiry)
end
-- Issue #1470: whether an ask asks what this record already asks: the same words and choices, and of a To do the same day and
-- links beside its steps, or beside its words where it has none. A person's answer on its way, their ticks and their hold are
-- about those, so they stand through a run that asks again, and go where pi now asks for something else. A To do's words are
-- left out where it has steps: pi writes them anew each time (two batteries, 2 batteries), and the steps are what is ticked.
local function sameList(a, b, fields)
 if type(a) ~= 'table' and type(b) ~= 'table' then return true end
 if type(a) ~= 'table' or type(b) ~= 'table' or #a ~= #b then return false end
 for i, x in ipairs(a) do
  if fields then for _, f in ipairs(fields) do if x[f] ~= b[i][f] then return false end end
  elseif x ~= b[i] then return false end
 end
 return true
end
-- Issue #1743: two steps that say the same, line or object. Where this host found the command is no part of what was asked.
local function sameStep(a, b)
 if type(a) ~= 'table' or type(b) ~= 'table' then return a == b end
 for k, v in pairs(a) do if k ~= 'source' and not sameStep(v, b[k]) then return false end end
 for k in pairs(b) do if k ~= 'source' and a[k] == nil then return false end end
 return true
end
local function sameSteps(a, b)
 if type(a) ~= 'table' and type(b) ~= 'table' then return true end
 if type(a) ~= 'table' or type(b) ~= 'table' or #a ~= #b then return false end
 for i, x in ipairs(a) do if not sameStep(x, b[i]) then return false end end
 return true
end
local function sameAsk(had, asks)
 if had.options ~= asks.options or had.cue ~= asks.cue then return false end
 local a = type(had.todo) == 'table' and had.todo or {}; local b = type(asks.todo) == 'table' and asks.todo or {}
 local steps = had.options == 'todo' and type(a.steps) == 'table' and #a.steps > 0
 if not steps and (type(had.text) ~= 'string' or had.text ~= asks.text) then return false end
 if not sameList(had.choices, asks.choices, {'key', 'label'}) then return false end
 if had.options ~= 'todo' then return true end
 local da = type(a.neededBy) == 'table' and a.neededBy.date or nil; local db = type(b.neededBy) == 'table' and b.neededBy.date or nil
 local la = type(had.request) == 'table' and had.request.links or nil; local lb = type(asks.request) == 'table' and asks.request.links or nil
 return da == db and sameSteps(a.steps, b.steps) and sameList(la, lb, {'label', 'url'})
end
-- askStands in question-record.mjs: the generation a person read, or an earlier one that asked for the same.
local function stands(rec, g)
 if rec.generation == g then return true end
 local s = rec.same
 return type(s) == 'table' and type(g) == 'number' and s.to == rec.generation and g >= s.from and g < rec.generation
end
-- todoHoldStands in question-todo.mjs: a report came after the last day somebody gave, so that day holds nothing any more.
local function holdStands(rec)
 local h = rec.hold
 if type(h) ~= 'table' then return false end
 local last = type(h.moved) == 'table' and h.moved.at or h.at
 return not (type(rec.returned) == 'table' and tonumber(rec.returned.at) >= tonumber(last))
end
-- todoHeld in question-todo.mjs: held until a day that has not come, and not reported since.
local function heldNow(rec)
 return rec.options == 'todo' and holdStands(rec) and at < tonumber(rec.hold['until'])
end
-- What an open To do's own moves share: no other question has them, and each is on the generation the person saw.
local function todoRefused(rec)
 if rec.options ~= 'todo' then return 'question-options' end
 if rec.state == 'answered' or rec.state == 'claimed' then return 'question-already-answered' end
 if rec.state ~= 'open' then return 'question-closed' end
 if not stands(rec, p.generation) then return 'question-stale' end
 return nil
end
-- Issue #1241: what a council's own step compares beside this record, byte for byte, and what it writes there with it.
local function besideStands()
 for _, b in ipairs(p.beside) do
  local now = redis.call('GET', b.key)
  if not now or redis.sha1hex(now) ~= b.was then return false end
 end
 return true
end
local function writeBeside()
 for _, b in ipairs(p.beside) do if type(b.next) == 'string' then redis.call('SET', b.key, b.next, 'KEEPTTL') end end
end
-- Issue #1857: whether the run that took this record's answer is over, so that its answer is used and nobody goes on with it any more. Its jobs are
-- KEYS[6] on (takerKeys): its own on each of its p.queues queues, then each recovery's claim and its jobs. The last of them that there is decides, since a
-- crashed run goes on under the next. One that failed may yet be recovered by whoever finds it stalled, so it is over only a while later: the second
-- value is when. A claim whose job is on no queue that is known here is over where that very job says so (p.ended), or once the claim lapsed.
-- And one whose job completed as anything but a refusal, with no container and so no start: an answer about main is carried out by the worker itself.
local function ranWith(key)
 local read, value = pcall(cjson.decode, redis.call('HGET', key, '${JOB_FIELD.result}') or '')
 if not read or type(value) ~= 'table' or type(value.outcome) ~= 'string' or value.reason == 'question-answered' then return false, nil end
 return value.outcome ~= 'policy' or (value.startOnRecord ~= true and (value.budgetReserved == true or type(value.exitCode) == 'number')), value.reason
end
local function used(rec)
 local a = rec.answer
 if type(a) ~= 'table' then return false end
 if a.startedAt ~= nil or (type(a.actor) == 'table' and a.actor.kind == 'resume') then return true end
 for i = 6, 5 + p.queues do if redis.call('HGET', KEYS[i], '${JOB_FIELD.finished}') and ranWith(KEYS[i]) then return true end end
 return false
end
local function runOver(rec)
 local q = p.queues
 for n = ${RECOVERIES}, 0, -1 do
  local first = n == 0 and 6 or 7 + q + (n - 1) * (q + 1)
  local seen = false
  for i = first, first + q - 1 do if redis.call('EXISTS', KEYS[i]) == 1 then
   seen = true
   local ended = tonumber(redis.call('HGET', KEYS[i], '${JOB_FIELD.finished}') or '')
   if not ended then return false end
   if not redis.call('HGET', KEYS[i], '${JOB_FIELD.result}') and at < ended + ${QUESTION_NEXT_SETTLE_MS} then return false, ended + ${QUESTION_NEXT_SETTLE_MS} end
  end end
  if seen then return true end
  if n > 0 and redis.call('EXISTS', KEYS[first - 1]) == 1 then return p.ended == rec.answer.continuation .. '.r' .. n end
 end
 return true
end
local r, bad = decode(redis.call('GET', KEYS[1]))
if bad then return {'refused', bad} end
-- Issue #1166: a write a resident's lease holder makes runs behind that lease (KEYS[6], its value in p.lease), as the
-- holder's other writes do: a holder that lost its lease changes nothing, however late its write arrives.
if p.lease ~= nil and redis.call('GET', KEYS[6]) ~= p.lease then return {'refused', 'question-fenced'} end
-- Issue #1857: the question another run asked while this one's answer waited or was worked on opens once that run is over, or once this one ended
-- without one: opened sooner it would take the answer from a run that is tried again. From here on it is published as any ask is, under the
-- generation that was kept for it.
local opens = nil
if op == 'next' then
 if not r then return {'refused', 'question-missing'} end
 if type(r.next) ~= 'table' then return {'refused', 'question-none-next'} end
 if r.generation ~= p.generation then return {'refused', 'question-stale'} end
 if r.state ~= 'withdrawn' and r.state ~= 'expired' then
  if r.state ~= 'claimed' or not used(r) then return {'refused', 'question-run-waits'} end
  if r.answer.continuation ~= p.taker then return {'refused', 'question-moved'} end
  local over, when = runOver(r)
  if not over then redis.call('ZADD', KEYS[5], when or at + interval, r.id); return {'refused', 'question-run-waits'} end
 end
 opens = r.next; p = opens; r.next = nil; op = 'publish'
end
if op == 'publish' then
 local role
 local page = p.mode == 'page' and resident
 -- Issue #1857: the answer's own run may ask again as it ends, and so may a recovery of it.
 local own = false
 if r and type(r.answer) == 'table' and type(r.answer.continuation) == 'string' then
  own = r.answer.continuation == p.runId
  for n = 1, ${RECOVERIES} do own = own or p.runId == r.answer.continuation .. '.r' .. n end
 end
 local working = false
 if r and not opens and not page and not own and r.state == 'claimed' then
  if r.answer.continuation ~= p.taker then return {'refused', 'question-moved'} end
  -- One whose run has not started is not used, whatever became of its job: the sweep gives it back, and it is asked again first. One that no sweep looks
  -- at was taken by a worker that wrote no start, so there its job alone says it.
  working = (not used(r) and redis.call('ZSCORE', KEYS[5], r.id) ~= false) or not runOver(r)
 end
 if page and r then
  -- Issue #1166: the same block in any state changes nothing, so the page read every minute writes nothing; only a
  -- block that left the page (or whose entry stopped asking) and came back opens it again. A changed block asks again.
  -- The holder's worker is kept on every publish, the record's time to live untouched, since the question sweep's
  -- policy check is the worker that the record names: a resident moved to another worker is judged there, not by the
  -- sweep of the worker that first asked.
  -- A block the cap set aside while it stayed on the page (after a withdraw that failed) opens again too, at once,
  -- rather than leaving the person's list until its record lapses.
  if r.askedRunId == p.runId and r.state ~= 'withdrawn' and r.state ~= 'closed' and r.state ~= 'superseded' then
   if r.worker ~= p.worker then r.worker = p.worker; redis.call('SET', KEYS[1], cjson.encode(r), 'KEEPTTL') end
   return {'ok', cjson.encode(r), 'unchanged', '[]'}
  end
  role = r.state == 'open' and 're-asked' or 'reopened'
 elseif r and r.state == 'open' then
  if r.askedRunId == p.runId then return {'ok', cjson.encode(r), 'unchanged', '[]'} end
  role = 're-asked'
 elseif working or (r and not opens and r.state == 'answered' and at < claimBy(r)) then
  -- Issue #1857: a run that began after the answer knew of it, or could have, so what else it asks is a question of its own. It is kept
  -- here until the answer's run is over: opened now it would take the place of an answer that is not used yet. The newest one alone, as an
  -- open question's own next ask takes its place. Its generation is its own from here on, so no other ask gets it and its run names no other.
  if p.startedAt and p.startedAt > r.answer.at and not sameAsk(r, p) then
   p.at = at; p.generation = (type(r.next) == 'table' and r.next.generation or r.generation) + 1; p.taker = nil; p.queues = nil; p.recovered = nil; r.next = p
   if r.version < ${QUESTION_NEXT_VERSION} then r.version = ${QUESTION_NEXT_VERSION} end
   redis.call('SET', KEYS[1], cjson.encode(r), 'KEEPTTL')
   if r.state == 'claimed' then redis.call('ZADD', KEYS[5], at + interval, r.id) end
   return {'ok', cjson.encode(r), 'next', '[]', p.generation}
  end
  return {'ok', cjson.encode(r), 'kept', '[]'}
 elseif r then role = 'reopened'
 else role = 'opened' end
 -- Issue #1166: a resident opens at most opensMax questions a window, counted before anything is written, so a page that
 -- names new keys on every read makes a bounded number of records; one it keeps asks nothing new and is never counted.
 if page and role ~= 're-asked' then
  local since = tonumber(redis.call('HGET', KEYS[7], 'since')) or 0
  local opened = tonumber(redis.call('HGET', KEYS[7], 'opened')) or 0
  if at - since >= opensWindow or at < since then since = at; opened = 0 end
  if opened >= opensMax then return {'refused', 'question-rate'} end
  redis.call('HSET', KEYS[7], 'since', since, 'opened', opened + 1)
 end
 -- Issue #1857: what waits behind this one is asked here by a run that asks the same, and any later one takes its place where nothing is asked now. The
 -- answer's own run puts its question before it: a person sees that first.
 local before, kept = type(r) == 'table' and r.generation or 0, type(r) == 'table' and type(r.next) == 'table' and r.next.generation or 0
 if kept > 0 and ((role == 'reopened' and not own) or sameAsk(r.next, p)) then r.next = nil end
 if role == 're-asked' then
  r.generation = math.max(before, kept) + 1; r.askCount = r.askCount + 1
 elseif role == 'reopened' then
  r.generation = opens and opens.generation > before and opens.generation or math.max(before, kept) + 1; r.askCount = 1; r.answer = nil; r.closed = nil; r.state = 'open'; r.openedAt = at
  redis.call('PERSIST', KEYS[1])
 else
  r = {version = 1, id = p.id, state = 'open', generation = 1, askCount = 1, runs = {}, firstAskedAt = at, openedAt = at}
 end
 -- The version the ask needs (issue #1165), never lowered: a record a choice made 2 stays 2 when it is asked again
 -- without one, so a release reads the same record the same way whatever its latest ask was.
 local needed = tonumber(p.needed) or 1
 local same = role == 're-asked' and (not page or r.options == 'todo') and sameAsk(r, p)
 if r.version < needed then r.version = needed end
 for _, f in ipairs({'kind', 'repo', 'target', 'projectId', 'azure', 'flow', 'key', 'cue', 'options', 'choices', 'mode', 'text', 'commentId', 'triggerIndex', 'configDigest', 'sessionKey', 'host', 'continueJobJson', 'queue', 'resident', 'item', 'worker', 'request', 'todo', 'sessionUntil', 'asker', 'closedSites'}) do r[f] = p[f] end
 local askedAt = at
 -- Issue #1857: a person was asked now, but a run that began after the question was kept knew of it, so that run may take it back.
 r.keptAt = opens and opens.at or nil
 r.askedRunId = p.runId; r.askedAt = askedAt; r.expiresAt = at + expiry
 if not same then r.ticks = nil; r.hold = nil; r.returned = nil; r.same = nil; r.restepped = nil; redis.call('DEL', photos .. r.id)
 else
  local from = type(r.same) == 'table' and r.same.to == before and r.same.from or before
  r.same = {from = from, to = r.generation}
 end
 if type(r.hold) == 'table' then r.expiresAt = math.max(r.expiresAt, tonumber(r.hold['until']) + expiry) end
 -- A resident's question names no run: its askedRunId is its block's digest, and no run id is kept.
 local runs = {}
 if not page then
  runs = {p.runId}
  for _, id in ipairs(r.runs or {}) do if #runs < keep and id ~= p.runId then table.insert(runs, id) end end
 end
 r.runs = runs
 local superseded = {}
 if role == 'opened' or role == 'reopened' then
  -- The caps, oldest first: a fourth key of this flow, then a ninth on the item, supersedes the oldest open record. A
  -- resident's records have no flow, so they would all be one flow's: their one cap is the resident's (issue #1166).
  local capMine, capAll = perFlow, perItem
  if page then capMine, capAll = perResident, perResident end
  -- A resident's set holds the records of its page's blocks and of blocks that just left it: below its cap none can be
  -- over it, so the scan (a decode of every other record) runs only at a full set, never on an ordinary page change.
  local scan = not page or redis.call('SCARD', KEYS[2]) >= perResident
  local mine, all = {}, {}
  for _, id in ipairs(scan and redis.call('SMEMBERS', KEYS[2]) or {}) do
   if id ~= r.id then
    local other, why = decode(redis.call('GET', prefix .. id))
    if other and other.state == 'open' then
     -- Issue #1470: a To do a person holds, or held until a day that came, is no question left lying: they ordered it or
     -- asked to be reminded, so no later question sets it aside, and it takes no place of one.
     if type(other.hold) ~= 'table' then
      table.insert(all, other)
      if other.flow == r.flow then table.insert(mine, other) end
     end
    elseif why ~= 'question-newer' and not (other and other.mode == 'page' and (other.state == 'answered' or other.state == 'claimed')) then redis.call('SREM', KEYS[2], id) end
   end
  end
  local function oldest(list) table.sort(list, function(a, b) if a.askedAt == b.askedAt then return a.id < b.id end return a.askedAt < b.askedAt end) end
  oldest(mine); oldest(all)
  local gone = {}
  while #mine >= capMine do
   local o = table.remove(mine, 1); gone[o.id] = true
   terminal(o, 'superseded', 'cap'); save(prefix .. o.id, o, true); table.insert(superseded, o.id)
   if page then redis.call('PEXPIRE', prefix .. o.id, droppedTtl) end
  end
  local left = {}
  for _, o in ipairs(all) do if not gone[o.id] then table.insert(left, o) end end
  while #left >= capAll do
   local o = table.remove(left, 1)
   terminal(o, 'superseded', 'cap'); save(prefix .. o.id, o, true); table.insert(superseded, o.id)
   if page then redis.call('PEXPIRE', prefix .. o.id, droppedTtl) end
  end
 end
 redis.call('SADD', KEYS[2], r.id); redis.call('ZADD', KEYS[3], askedAt, r.id); redis.call('ZADD', KEYS[4], r.expiresAt, r.id)
 if page then redis.call('ZADD', KEYS[8], at, r.id) end
 if role ~= 're-asked' then redis.call('ZADD', KEYS[5], page and residentCheckAt(r.id, true) or at + interval, r.id) end
 save(KEYS[1], r, false)
 touch()
 return {'ok', cjson.encode(r), role, cjson.encode(superseded)}
end
if not r then return {'refused', 'question-missing'} end
if op == 'answer' then
 if r.state == 'answered' or r.state == 'claimed' then
  if r.answer and r.answer.decisionId == p.decisionId then return {'ok', cjson.encode(r)} end
  return {'refused', 'question-already-answered'}
 end
 if r.state ~= 'open' then return {'refused', 'question-closed'} end
 if not stands(r, p.generation) then return {'refused', 'question-stale'} end
 if r.mode ~= 'fresh' and r.mode ~= 'page' and r.options ~= 'todo' then return {'refused', 'question-mode'} end
 -- Issue #1470: a To do takes a person's report from the console and nothing else does: no forge comment ever settles one.
 if r.options == 'todo' then
  if type(p.actor) ~= 'table' or p.actor.kind ~= 'operator' or type(p.by) ~= 'string' or p.by == '' then return {'refused', 'question-actor'} end
  if type(p.report) ~= 'table' then return {'refused', 'answer-invalid'} end
 elseif p.report ~= nil then return {'refused', 'answer-invalid'} end
 -- Issue #1474: a person answers a task on a folder, on its own page and by name, and says where its next run starts.
 if r.kind == 'local' then
  if type(p.actor) ~= 'table' or p.actor.kind ~= 'operator' or type(p.by) ~= 'string' or p.by == '' then return {'refused', 'question-actor'} end
  if type(p.base) ~= 'table' then return {'refused', 'answer-invalid'} end
 elseif p.base ~= nil then return {'refused', 'answer-invalid'} end
 if r.mode == 'page' then
  -- Issue #1166: a person answers a resident's question on a console, and no tool, forge reply or panel does; it queues
  -- nothing. Who answered is kept by name for an operator's read. An approve-decline question takes a decision, a
  -- free-text one its text.
  if type(p.actor) ~= 'table' or p.actor.kind ~= 'operator' or type(p.by) ~= 'string' or p.by == '' then return {'refused', 'question-actor'} end
  if r.options == 'approve-decline' and p.decision ~= 'approved' and p.decision ~= 'declined' then return {'refused', 'answer-invalid'} end
  if r.options ~= 'approve-decline' and p.decision ~= nil and p.decision ~= '' then return {'refused', 'answer-invalid'} end
  if r.options == 'free-text' and (type(p.text) ~= 'string' or p.text == '') then return {'refused', 'answer-invalid'} end
 elseif type(p.continuation) ~= 'string' or p.continuation == '' then return {'refused', 'answer-invalid'} end
 -- Issue #1165: a choice question takes one of the choices it lists at this generation, and only it takes a choice.
 -- Issue #1566: or, in place of one, a person's own words. Never a resident's question (its program reads a key), and never a
 -- council, whose answer is a vote for a choice.
 local chosen = type(p.choice) == 'string' and p.choice ~= '' and p.choice or nil
 if r.options == 'choice' then
  local listed = false
  for _, c in ipairs(type(r.choices) == 'table' and r.choices or {}) do if c.key == chosen then listed = true end end
  local words = not chosen and r.mode == 'fresh' and type(p.actor) == 'table' and p.actor.kind ~= 'council' and type(p.text) == 'string' and string.find(p.text, '%S') ~= nil
  if not listed and not words then return {'refused', 'question-choice-invalid'} end
 elseif chosen then return {'refused', 'question-choice-invalid'} end
 if type(p.actor) == 'table' and p.actor.kind == 'council' then
  -- Issue #1241: a project's council answers with no person. Everything it was judged on is compared here, byte for byte, in the step that
  -- writes: this record as it was read, and beside it the council's own record and the switch that lets it decide. An open question past
  -- its time is the sweep's to end. What goes with the answer is written with it, so neither says what the other does not.
  if r.mode ~= 'fresh' then return {'refused', 'question-mode'} end
  if tonumber(r.expiresAt) and at >= tonumber(r.expiresAt) then return {'refused', 'question-closed'} end
  if redis.sha1hex(redis.call('GET', KEYS[1])) ~= p.seen or not besideStands() then return {'refused', 'question-moved'} end
  writeBeside()
 end
 -- Issue #1475: a report names the photo that is kept for this To do, which it then keeps as long as itself. One it does not name goes.
 if r.options == 'todo' then
  local wants = type(r.todo) == 'table' and type(r.todo.report) == 'table' and r.todo.report.photo
  if p.report.photo and not wants then return {'refused', 'answer-invalid'} end
  if p.report.photo and redis.call('HGET', photos .. r.id, 'digest') ~= p.report.photo then return {'refused', 'question-photo-missing'} end
  if p.report.photo then keepPhoto(r.id, expiry + ttl) else redis.call('DEL', photos .. r.id) end
 end
 r.state = 'answered'; r.answer = {decisionId = p.decisionId, actor = p.actor, text = p.text, at = at, continuation = p.continuation, claimBy = at + expiry}
 if p.decision and p.decision ~= '' then r.answer.decision = p.decision end
 if chosen then r.answer.choice = chosen end
 if r.mode == 'page' or r.options == 'todo' or r.kind == 'local' then r.answer.by = p.by; r.answer['for'] = p.forPerson end
 if r.kind == 'local' then r.answer.base = p.base end
 if r.options == 'todo' then r.answer.report = p.report end
 if p.needed and r.version < p.needed then r.version = p.needed end
 r.returned = nil
 -- Waiting for its continuation: due at claimBy (then 'unclaimed'), and on the check schedule, where the sweep queues
 -- the continuation again under its own id. The decision key finds the record from the answering job's id on a retry.
 -- A resident's answer waits for its holder's delivery instead, and stays in the resident's set (issue #1166).
 unindex(r.id); redis.call('ZADD', KEYS[4], r.answer.claimBy, r.id); redis.call('ZADD', KEYS[5], r.mode == 'page' and residentCheckAt(r.id, true) or at + interval, r.id)
 if r.mode == 'page' then redis.call('SADD', KEYS[2], r.id) end
 if type(p.decisionKey) == 'string' and p.decisionKey ~= '' then redis.call('SET', p.decisionKey, r.id, 'PX', expiry + ttl) end
 save(KEYS[1], r, false); redis.call('PEXPIRE', KEYS[1], expiry + ttl)
elseif op == 'deliver' then
 -- Issue #1166: the resident's holder wrote the answer's file (sequence p.seq) into its /inbox: answered to claimed, once,
 -- behind the lease. A retry with the same file is the same delivery.
 if r.state == 'claimed' and r.mode == 'page' and r.generation == p.generation and type(r.answer) == 'table' and type(r.answer.delivered) == 'table' and r.answer.delivered.seq == p.seq then return {'ok', cjson.encode(r)} end
 if p.lease == nil or r.mode ~= 'page' then return {'refused', 'question-mode'} end
 if r.state ~= 'answered' then return {'refused', r.state == 'open' and 'question-not-answered' or 'question-closed'} end
 if r.generation ~= p.generation then return {'refused', 'question-stale'} end
 r.state = 'claimed'; r.answer.claimedAt = at; r.answer.delivered = {seq = p.seq, at = at}
 unindex(r.id); redis.call('SADD', KEYS[2], r.id); save(KEYS[1], r, true)
elseif op == 'wake' then
 -- Issue #1567: the run that asked waited paused, and takes the answer itself: from answered alone, so of it and the continuation
 -- the answer queued one goes on and never both. It is written as started in the same step, since the sandbox goes on right after.
 -- KEYS[6] says which way this answer went (wokenKey): here, beside the record, so that no step in between can say otherwise.
 local taken = p.undo or p.goesAt
 if taken and (r.state ~= 'claimed' or not r.answer or r.answer.continuation ~= p.jobId or r.answer.startedAt ~= taken) then return {'refused', 'question-closed'} end
 local went = taken and redis.call('GET', KEYS[6])
 if p.goesAt then
  -- The last word before anything may run with it: from here on only its own worker, or whoever finds its job over, may take it back.
  if went then return {'refused', 'question-started'} end
  redis.call('SET', KEYS[6], p.goes, 'PX', p.goesFor)
  return {'ok', cjson.encode(r)}
 end
 if p.undo then
  -- The sandbox did not go on after all. Only the wake that wrote this instant is taken back, and the queued run has the answer again.
  -- One that said it read the answer keeps it; one that may have, for all this caller knows (p.others), does too.
  if went == '${WOKEN}' or (went and p.others == true) then return {'refused', 'question-started'} end
  if p.keep == true then redis.call('SET', KEYS[6], '${LOST}', 'PX', p.goesFor) elseif went then redis.call('DEL', KEYS[6]) end
  r.state = 'answered'; r.answer.continuation = p.continuation; r.answer.claimedAt = nil; r.answer.startedAt = nil
  redis.call('ZADD', KEYS[4], claimBy(r), r.id); redis.call('ZADD', KEYS[5], at + interval, r.id)
  save(KEYS[1], r, false); redis.call('PEXPIRE', KEYS[1], expiry + ttl)
  if photoOf(r) then keepPhoto(r.id, expiry + ttl) end
  return {'ok', cjson.encode(r)}
 end
 if r.state ~= 'answered' then return {'refused', r.state == 'open' and 'question-not-answered' or 'question-closed'} end
 if r.generation ~= p.generation or r.mode ~= 'fresh' or r.askedRunId ~= p.jobId then return {'refused', 'question-stale'} end
 r.state = 'claimed'; r.answer.continuation = p.jobId; r.answer.claimedAt = at; r.answer.startedAt = at
 unindex(r.id); save(KEYS[1], r, true)
 -- Until that run read it, the sweep looks whether it still goes on (sweep in question-runtime.mjs).
 redis.call('ZADD', KEYS[5], at + interval, r.id)
elseif op == 'claim' then
 if r.state == 'claimed' and r.answer and r.answer.continuation == p.jobId then
  -- Issue #1470: the same job says that its container starts now (p.started): from here on its run did something with the
  -- answer, so nothing puts the question back to be answered again.
  if p.started == true and not r.answer.startedAt then r.answer.startedAt = at; if type(r.next) == 'table' then redis.call('ZADD', KEYS[5], at + interval, r.id) else redis.call('ZREM', KEYS[5], r.id) end; save(KEYS[1], r, true); return {'ok', cjson.encode(r), 'wrote'} end
  -- That start was written for nothing (p.unstarted, the instant it wrote): no container came of it. Only its own writer says so,
  -- by that instant, so an attempt that never started leaves the start of an earlier one that ran.
  if p.unstarted and r.answer.startedAt == p.unstarted then r.answer.startedAt = nil; redis.call('ZADD', KEYS[5], at + interval, r.id); save(KEYS[1], r, true) end
  return {'ok', cjson.encode(r)}
 end
 if p.unstarted then return {'refused', 'question-closed'} end
 if r.state ~= 'answered' then return {'refused', r.state == 'open' and 'question-not-answered' or 'question-closed'} end
 if r.generation ~= p.generation then return {'refused', 'question-stale'} end
 if not r.answer or r.answer.continuation ~= p.jobId then return {'refused', 'question-continuation-mismatch'} end
 r.state = 'claimed'; r.answer.claimedAt = at; unindex(r.id); save(KEYS[1], r, true)
 -- Issue #1470: until its container starts, the sweep looks whether its job still goes on (op return, p.settled).
 redis.call('ZADD', KEYS[5], at + interval, r.id)
elseif op == 'return' then
 -- Issue #1470: the run that took the answer ended before its container started (a spend limit, a pending approval, a changed
 -- gate), so the question is open again as it was, with a To do's ticks and hold, and says when and why. What a person
 -- reported is kept beside it, to be sent again. The next answer's run takes another id (sends): the queue keeps the
 -- refused one's, and would start nothing under it.
 if r.state == 'open' and type(r.returned) == 'table' and r.returned.continuation == p.jobId then return {'ok', cjson.encode(r), 'already'} end
 local a = type(r.answer) == 'table' and r.answer or {}
 if r.mode == 'page' or (r.state ~= 'claimed' and r.state ~= 'answered') or a.continuation ~= p.jobId then return {'refused', 'question-closed'} end
 if a.startedAt then return {'refused', 'question-started'} end
 -- Issue #1241: what a project's council answered goes back with the council's own record beside it (p.beside), so that neither says it
 -- settled what a person is asked again. Without that nothing moves, and whoever asked is told whose answer it is.
 local council = type(a.actor) == 'table' and a.actor.kind == 'council'
 if council and type(p.beside) ~= 'table' then return {'refused', 'question-council'} end
 local reason = p.reason
 -- Asked by the sweep (p.settled), which saw no run end: judged here, beside the write, by the job itself (KEYS[6] on). One that
 -- waits, runs or is tried again has no finish time and keeps its answer; one that completed as anything but a refusal ran, in a
 -- worker of an earlier release, which writes no start, and so did one whose refusal holds money or an exit code (its run ended on
 -- its cost cap, say), unless its worker says that it writes starts (startOnRecord). An answer nobody claimed whose job is missing
 -- was never queued.
 -- The last p.recovered keys are its recoveries': a crashed run goes on under another job, from a checkpoint its container wrote.
 if p.settled then
  for i = #KEYS - p.recovered + 1, #KEYS do if redis.call('EXISTS', KEYS[i]) == 1 then return {'refused', 'question-started'} end end
  local found = false
  for i = 6, #KEYS - p.recovered do if redis.call('EXISTS', KEYS[i]) == 1 then
   found = true
   if not redis.call('HGET', KEYS[i], '${JOB_FIELD.finished}') then return {'refused', 'question-run-waits'} end
   -- Issue #1567: one that ended since a paused run had the answer (question-answered) took nothing itself.
   local ran, why = ranWith(KEYS[i])
   if ran then return {'refused', 'question-started'} end
   if type(why) == 'string' and #why <= 64 and string.match(why, '^[a-z0-9][a-z0-9-]*$') then reason = why end
  end end
  if not found and r.state == 'answered' then return {'refused', 'question-run-missing'} end
 end
 if council then
  if not besideStands() then return {'refused', 'question-moved'} end
  writeBeside()
 end
 -- Issue #1567: what was said of the way this answer went ends with it, in the step that opens the question: the next answer has none yet.
 redis.call('DEL', p.wokenKey)
 r.returned = {at = at, reason = reason, continuation = p.jobId}
 if council then r.returned.council = true end
 if r.options == 'todo' then r.returned.report = a.report; r.returned.by = a.by; r.returned['for'] = a['for']; r.returned.text = a.text; r.returned.reportedAt = a.at end
 -- Issue #1474: a folder task's answer was given nowhere else, so its words are kept beside the question, to be sent again.
 if r.kind == 'local' and r.options ~= 'todo' then r.returned.said = {text = a.text, decision = a.decision, choice = a.choice}; r.returned.by = a.by; r.returned.reportedAt = a.at end
 -- And where it was to go on from, for a To do's report too: it is sent again as it was.
 if r.kind == 'local' then r.returned.base = a.base end
 r.state = 'open'; r.answer = nil; r.sends = (tonumber(r.sends) or 0) + 1
 if r.version < returnedVersion then r.version = returnedVersion end
 r.expiresAt = at + expiry
 if type(r.hold) == 'table' then r.expiresAt = math.max(r.expiresAt, tonumber(r.hold['until']) + expiry) end
 -- Its photo has no end while it is open again; the index is kept for as long as that takes as it stands now. Put off after this it can take longer:
 -- then it is counted for less than there is, until the next photo.
 redis.call('PERSIST', KEYS[1]); keepPhoto(r.id, r.expiresAt - at + ttl); redis.call('PERSIST', photos .. r.id)
 redis.call('SADD', KEYS[2], r.id); redis.call('ZADD', KEYS[3], r.askedAt, r.id); redis.call('ZADD', KEYS[4], r.expiresAt, r.id); redis.call('ZADD', KEYS[5], at + interval, r.id)
 save(KEYS[1], r, false)
elseif op == 'resumed' then
 if r.state == 'claimed' and r.answer and r.answer.continuation == p.runId then return {'ok', cjson.encode(r)} end
 if r.state ~= 'open' or r.mode ~= 'resume' then return {'refused', 'question-closed'} end
 -- Issue #1470: a run that goes on with the conversation for another reason (a comment with the phrase) reported nothing.
 if r.options == 'todo' then return {'refused', 'question-not-reported'} end
 if r.askedRunId ~= p.askedRunId then return {'refused', 'question-stale'} end
 r.state = 'claimed'; r.answer = {decisionId = p.runId, actor = {kind = 'resume', id = 'resume'}, text = '', at = at, continuation = p.runId, claimedAt = at}
 unindex(r.id); save(KEYS[1], r, true)
 if type(r.next) == 'table' then redis.call('ZADD', KEYS[5], at + interval, r.id) end
elseif op == 'withdraw' then
 if r.state == 'withdrawn' and r.closed and r.closed.cause == p.cause and (r.closed.by or '') == (p.by or '') then return {'ok', cjson.encode(r)} end
 -- Issue #1166: a resident's question goes when its block leaves the page (page) or its entry stops asking
 -- (policy), never by an operator or a flow; and only a resident's question leaves a page.
 if r.mode == 'page' and p.cause ~= 'page' and p.cause ~= 'policy' then return {'refused', 'question-resident'} end
 if r.mode ~= 'page' and p.cause == 'page' then return {'refused', 'question-mode'} end
 -- Issue #1857: a flow that began after the question behind this one was asked takes that one back too.
 if p.cause == 'flow' and type(r.next) == 'table' and r.flow == p.flow and p.startedAt > r.next.at then
  r.next = nil
  if r.state ~= 'open' then redis.call('SET', KEYS[1], cjson.encode(r), 'KEEPTTL'); return {'ok', cjson.encode(r)} end
 end
 if p.cause == 'policy' or p.cause == 'operator' then
  -- A changed trigger, or an operator, also ends an ANSWERED record its continuation has not claimed: the sweep then
  -- queues nothing again, and a continuation still queued refuses at its pickup. A claimed record ran: it stays.
  -- Issue #1357: but one whose run's job is gone (KEYS[6] on) never went on, which only the job could: judged in this step.
  local lost = r.state == 'claimed' and (r.mode == 'fresh' or r.options == 'todo') and type(p.lost) == 'string' and r.answer and r.answer.continuation == p.lost and #KEYS >= 6
  if lost then for i = 6, #KEYS do if redis.call('EXISTS', KEYS[i]) == 1 then return {'refused', 'job-exists'} end end end
  if r.state ~= 'open' and r.state ~= 'answered' and not lost then return {'refused', r.state == 'claimed' and 'question-already-answered' or 'question-closed'} end
 else
  if r.state ~= 'open' then return {'refused', r.state == 'answered' and 'question-already-answered' or 'question-closed'} end
 end
 -- Issue #1474: a person who drops a task on a folder withdraws its question, never an answer somebody gave to it meanwhile.
 if p.open and r.state ~= 'open' then return {'refused', 'question-already-answered'} end
 if p.cause == 'flow' and (r.flow ~= p.flow or not (p.startedAt > (r.keptAt or r.askedAt))) then return {'refused', 'question-withdraw-stale'} end
 -- The policy's generation is exact: a run that asked again since, whatever it asked, asked under the trigger as it is now.
 if p.generation and (p.cause == 'policy' and p.generation ~= r.generation or not stands(r, p.generation)) then return {'refused', 'question-stale'} end
 -- Issue #1567: an answer of the kind p.actor alone. A question that opened again keeps its generation, so what stands there now may be another's.
 if p.actor and not (r.state == 'answered' and type(r.answer) == 'table' and type(r.answer.actor) == 'table' and r.answer.actor.kind == p.actor) then return {'refused', 'question-stale'} end
 -- Issue #1470: a To do somebody holds was ordered all the same, so a changed trigger ends it only once its day came. Judged
 -- here, in the step a hold is written in: one that landed after the sweep looked stands.
 if p.cause == 'policy' and r.state == 'open' and heldNow(r) then return {'refused', 'question-held'} end
 terminal(r, 'withdrawn', p.cause, p.by); save(KEYS[1], r, true)
 if r.mode == 'page' and p.cause == 'page' then redis.call('PEXPIRE', KEYS[1], droppedTtl) end
elseif op == 'cancel' then
 -- Issue #1436: the job p.jobId, which carries this question's answer, is being cancelled while it waits, or was just
 -- removed (p.removed). An answered record ends here, in the step its continuation's claim and the sweep's enqueue meet
 -- too: whichever comes first is the one winner. A claimed one is its continuation's alone, and ends only once that job is
 -- gone, since until then it may be running; an open one only where the caller knows this job answers it (p.open).
 if r.mode == 'page' then return {'refused', 'question-resident'} end
 if p.generation and not stands(r, p.generation) then return {'refused', 'question-stale'} end
 if r.state == 'withdrawn' and r.closed and r.closed.cause == 'cancel' then return {'ok', cjson.encode(r)} end
 if r.state == 'answered' or r.state == 'claimed' then
  local a = type(r.answer) == 'table' and r.answer or {}
  if a.continuation ~= p.jobId and (r.state == 'claimed' or a.decisionId ~= p.jobId) then return {'refused', 'question-already-answered'} end
  if r.state == 'claimed' and p.removed ~= true then return {'refused', 'question-claimed'} end
 elseif r.state ~= 'open' then return {'refused', 'question-closed'}
 elseif p.open ~= true then return {'refused', 'question-not-answered'} end
 terminal(r, 'withdrawn', 'cancel', p.by); save(KEYS[1], r, true)
elseif op == 'close' then
 if r.state == 'closed' and r.closed and r.closed.cause == p.cause then return {'ok', cjson.encode(r)} end
 if p.cause == 'page' then
  -- Issue #1166: an answered or delivered resident's question whose block left the page, the answer kept to read.
  if r.mode ~= 'page' or (r.state ~= 'answered' and r.state ~= 'claimed') then return {'refused', 'question-closed'} end
 elseif r.state ~= 'open' then return {'refused', 'question-closed'} end
 terminal(r, 'closed', p.cause); save(KEYS[1], r, true)
elseif op == 'expire' then
 if r.state == 'expired' then return {'ok', cjson.encode(r)} end
 if r.state == 'answered' then
  if at < claimBy(r) then return {'refused', 'question-not-expired'} end
  terminal(r, 'expired', 'unclaimed'); save(KEYS[1], r, true)
 elseif r.state ~= 'open' then redis.call('ZREM', KEYS[4], r.id); return {'refused', 'question-closed'}
 else
  if at < r.expiresAt then return {'refused', 'question-not-expired'} end
  terminal(r, 'expired', 'expiry'); save(KEYS[1], r, true)
 end
elseif op == 'photo' then
 -- Issue #1475: one photo for an open To do that asks for one, in place of the one before it. The index beside them says how much all
 -- of them take; an entry whose photo lapsed is dropped here, where the sum is needed.
 local why = todoRefused(r)
 if why then return {'refused', why} end
 if type(r.todo) ~= 'table' or type(r.todo.report) ~= 'table' or not r.todo.report.photo then return {'refused', 'question-photo-unasked'} end
 local sum = #ARGV[19]
 local held = redis.call('HGETALL', p.index)
 for i = 1, #held, 2 do
  if held[i] ~= r.id then
   if redis.call('EXISTS', photos .. held[i]) == 1 then sum = sum + (tonumber(held[i + 1]) or 0) else redis.call('HDEL', p.index, held[i]) end
  end
 end
 if sum > p.most then return {'refused', 'question-photos-full'} end
 local key = photos .. r.id
 redis.call('DEL', key)
 redis.call('HSET', key, 'digest', p.digest, 'type', p.type, 'width', p.width, 'height', p.height, 'bytes', #ARGV[19], 'by', p.by, 'at', at, 'data', ARGV[19])
 -- One nobody reports goes by itself. A To do whose report came back names one already, so it stays as long as the question.
 local back = type(r.returned) == 'table' and type(r.returned.report) == 'table' and r.returned.report.photo
 if not back then redis.call('PEXPIRE', key, p.unreported) end
 redis.call('HSET', p.index, r.id, #ARGV[19])
 if redis.call('PTTL', p.index) < expiry + ttl then redis.call('PEXPIRE', p.index, expiry + ttl) end
 return {'ok', cjson.encode(r)}
elseif op == 'tick' then
 local why = todoRefused(r)
 if why then return {'refused', why} end
 if type(r.restepped) == 'table' and p.generation < r.restepped.generation then return {'refused', 'question-stale'} end
 local count = type(r.todo) == 'table' and type(r.todo.steps) == 'table' and #r.todo.steps or 0
 local marks = {}
 for _, t in ipairs(type(r.ticks) == 'table' and r.ticks or {}) do marks[t.step] = t end
 local changed = {}
 for _, s in ipairs(p.steps) do
  if s > count then return {'refused', 'question-step-invalid'} end
  -- A step ticked twice keeps who ticked it first and when.
  if p.done ~= true then
   -- Issue #1743: a step that was not over after all brings the steps after it back with it.
   if marks[s] and marks[s].skip == s then for k = s + 1, count do if marks[k] and marks[k].skip == s then table.insert(changed, k); marks[k] = nil end end end
   if marks[s] then table.insert(changed, s) end; marks[s] = nil
  elseif not marks[s] then marks[s] = {step = s, at = at, by = p.by, ['for'] = p.forPerson, skip = p.over and s or nil}; table.insert(changed, s) end
  -- It is over already: nobody has to do what comes after it, and a step somebody did stays theirs.
  if p.done == true and p.over then for k = s + 1, count do if not marks[k] then marks[k] = {step = k, at = at, by = p.by, ['for'] = p.forPerson, skip = s}; table.insert(changed, k) end end end
 end
 local kept = {}
 for s = 1, count do if marks[s] then table.insert(kept, marks[s]) end end
 r.ticks = #kept > 0 and kept or nil
 save(KEYS[1], r, false)
 -- Which of them this move changed, for its own undo: a step somebody else ticked before is theirs.
 return {'ok', cjson.encode(r), table.concat(changed, ',')}
elseif op == 'restep' then
 local why = todoRefused(r)
 if why then return {'refused', why} end
 if r.generation ~= p.generation then return {'refused', 'question-stale'} end
 if type(r.todo) ~= 'table' or type(r.todo.steps) ~= 'table' then return {'refused', 'question-step-invalid'} end
 -- Issue #1743: the steps pi wrote anew. A tick goes with its step, and one of a step that is no more goes with that. The request is the
 -- same one (\`same\`), so a report or a day given on a page drawn before still counts. Only a tick does not: other steps have those numbers now.
 local marks = {}
 for _, t in ipairs(type(r.ticks) == 'table' and r.ticks or {}) do marks[t.step] = t end
 local to, kept = {}, {}
 for i, old in ipairs(p.from) do if old > 0 then to[old] = i end end
 for i, old in ipairs(p.from) do
  local t = marks[old]
  if t and (t.skip == nil or to[t.skip]) then t.step = i; if t.skip then t.skip = to[t.skip] end; table.insert(kept, t) end
 end
 r.todo.steps = p.steps; r.ticks = #kept > 0 and kept or nil
 r.same = {from = type(r.same) == 'table' and r.same.to == r.generation and r.same.from or r.generation, to = r.generation + 1}
 r.generation = r.generation + 1; r.restepped = {at = at, generation = r.generation}
 if r.version < p.needed then r.version = p.needed end
 save(KEYS[1], r, false)
elseif op == 'hold' then
 local why = todoRefused(r)
 if why then return {'refused', why} end
 local day = tonumber(p.day)
 if not day or day <= at then return {'refused', 'question-hold-past'} end
 if day - at > holdMax then return {'refused', 'question-hold-beyond'} end
 if tonumber(r.sessionUntil) and day > tonumber(r.sessionUntil) then return {'refused', 'question-hold-session'} end
 -- Another day for the same thing keeps who said it first and when, and says beside it who gave the new day: an order is the
 -- one that was placed, however often its parcel is late. A note is the last one given; one left out keeps the one that is there.
 local had = holdStands(r) and r.hold.kind == p.kind and r.hold or nil
 r.hold = {kind = p.kind, ['until'] = day, at = had and had.at or at, by = had and had.by or p.by}
 if had then r.hold.moved = day ~= tonumber(had['until']) and {at = at, by = p.by} or had.moved end
 local note = p.note
 -- A note is the words of who gave it: where that is not who the hold is by, it says who. The same words sent again are no new note.
 local noteBy = p.by
 if had and (note == nil or note == had.note) then note = had.note; noteBy = had.noteBy or had.by end
 if type(note) == 'string' and note ~= '' then r.hold.note = note; if noteBy ~= r.hold.by then r.hold.noteBy = noteBy end end
 -- It waits out its day and then as long as any question: the expiry and the due index follow it, so no sweep ends it before.
 r.expiresAt = day + expiry
 redis.call('ZADD', KEYS[4], r.expiresAt, r.id)
 save(KEYS[1], r, false)
elseif op == 'release' then
 local why = todoRefused(r)
 if why then return {'refused', why} end
 if type(r.hold) ~= 'table' then return {'ok', cjson.encode(r)} end
 r.hold = nil; r.expiresAt = at + expiry
 redis.call('ZADD', KEYS[4], r.expiresAt, r.id)
 save(KEYS[1], r, false)
elseif op == 'checked' then
 if r.state ~= 'open' then redis.call('ZREM', KEYS[5], r.id); return {'refused', 'question-closed'} end
 r.checkedAt = at; save(KEYS[1], r, false)
 -- Issue #1470: a worker of an earlier release that opens a question on this item takes a record it cannot read out of the
 -- item's set, which the follow-ups and the caps read: each check of an open one puts it back.
 redis.call('SADD', KEYS[2], r.id)
 if r.mode == 'page' then redis.call('ZADD', KEYS[5], residentCheckAt(r.id, false), r.id) end
else return {'refused', 'operation-invalid'} end
if op ~= 'checked' then touch() end
return {'ok', cjson.encode(r)}`;

// Issue #1166: the residents' open index's entries whose id is no longer open (oldest first, at most ARGV[1] looked at),
// removed: a resident's question an earlier release ended, whose scripts keep \`open\` but not this index.
const PRUNE_RESIDENT_OPEN = `local n = 0
for _, id in ipairs(redis.call('ZRANGE', KEYS[1], 0, tonumber(ARGV[1]) - 1)) do
 if not redis.call('ZSCORE', KEYS[2], id) then redis.call('ZREM', KEYS[1], id); n = n + 1 end
end
return n`;

// Issue #1470: KEYS[1] a question's record, the rest the indexes its id (ARGV[1]) may be in.
const FORGET = `if redis.call('EXISTS', KEYS[1]) == 1 then return 0 end
for i = 2, #KEYS do redis.call('ZREM', KEYS[i], ARGV[1]) end
return 1`;

const CLAIM_CHECKS = `local due = redis.call('ZRANGEBYSCORE', KEYS[1], '-inf', ARGV[1], 'LIMIT', 0, tonumber(ARGV[2]))
for _, id in ipairs(due) do redis.call('ZADD', KEYS[1], tonumber(ARGV[1]) + tonumber(ARGV[3]), id) end
return due`;

/**
 * Issue #1470: a To do's record as this build writes one, and no other record with any of its fields: its cue with its
 * options, its steps, a tick per step at most once, a hold of a kind this build knows, and a report once it was settled.
 */
function todoFieldsOk(record) {
	const todo = record.options === QUESTION_TODO_OPTIONS;
	if ((record.cue === QUESTION_TODO_CUE) !== todo) return false;
	if (record.closedSites !== undefined && (!todo || !closedSitesOk(record.closedSites))) return false;
	if (!todo) return record.todo === undefined && record.ticks === undefined && record.hold === undefined && record.sessionUntil === undefined && record.answer?.report === undefined;
	// Issue #1462: a resident's To do is one too, of version 4 (`QUESTION_RESIDENT_TODO_VERSION`), with no saved conversation to bound it.
	if ((record.mode === QUESTION_PAGE_MODE && (record.sessionUntil !== undefined || record.version < QUESTION_RESIDENT_TODO_VERSION)) || (record.todo !== undefined && !todoAsked(record.todo)) || (record.sessionUntil !== undefined && !instant(record.sessionUntil))) return false;
	const count = record.todo?.steps?.length ?? 0;
	const ticks = record.ticks ?? [];
	if (!Array.isArray(ticks) || ticks.length > count || ticks.some((t) => !Number.isSafeInteger(t?.step) || t.step < 1 || t.step > count || (t.skip !== undefined && (!Number.isSafeInteger(t.skip) || t.skip < 1 || t.skip > t.step)) || !instant(t.at) || typeof t.by !== "string" || !BY.test(t.by)) || new Set(ticks.map((t) => t.step)).size !== ticks.length) return false;
	const hold = record.hold;
	if (hold !== undefined && (!isObject(hold) || !TODO_HOLD_KINDS.includes(hold.kind) || !instant(hold.until) || !instant(hold.at) || typeof hold.by !== "string" || !BY.test(hold.by) || (hold.noteBy !== undefined && (typeof hold.noteBy !== "string" || !BY.test(hold.noteBy))) || (hold.moved !== undefined && (!instant(hold.moved?.at) || typeof hold.moved.by !== "string" || !BY.test(hold.moved.by))))) return false;
	return record.answer === undefined || (isObject(record.answer.report) && TODO_OUTCOMES.includes(record.answer.report.outcome) && typeof record.answer.by === "string" && BY.test(record.answer.by));
}

/** Issue #1470: what a record says of an answer whose run did not start: when, a reason's token, and of a To do the report. */
function returnedOk(record) {
	if (record.sends !== undefined && (!Number.isSafeInteger(record.sends) || record.sends < 1)) return false;
	const r = record.returned;
	if (r === undefined) return true;
	if (!isObject(r) || !instant(r.at) || typeof r.reason !== "string" || !RECORD_REASON_RE.test(r.reason) || record.sends === undefined) return false;
	if (r.base !== undefined && (record.kind !== LOCAL_KIND || normalizedAnswerBase(r.base) === null)) return false;
	if (record.options !== QUESTION_TODO_OPTIONS) return r.report === undefined && (r.council === undefined || r.council === true) && (record.kind === LOCAL_KIND ? isObject(r.said) && typeof r.said.text === "string" && typeof r.by === "string" && BY.test(r.by) : r.said === undefined);
	return isObject(r.report) && TODO_OUTCOMES.includes(r.report.outcome) && typeof r.by === "string" && BY.test(r.by);
}

/**
 * Where a folder task's next run starts (issue #1474), as the person who answered was shown it: `on` the change so far (`change`) or the
 * folder as it is (`folder`), and whether what they have there uncommitted goes along (`work` the digest of what they saw), or null.
 */
export function normalizedAnswerBase(base) {
	if (!isObject(base) || !["change", "folder"].includes(base.on) || typeof base.uncommitted !== "boolean" || Object.keys(base).some((key) => !["on", "of", "uncommitted", "work"].includes(key))) return null;
	if (base.uncommitted ? !ID.test(base.work ?? "") : base.work !== undefined) return null;
	if (base.of !== undefined && (base.on !== "change" || !Number.isSafeInteger(base.of) || base.of < 1)) return null;
	return { on: base.on, ...(base.of !== undefined && { of: base.of }), uncommitted: base.uncommitted, ...(base.uncommitted ? { work: base.work } : {}) };
}

/**
 * The record as the store hands it out: shape-checked, `continueJob` parsed back, or null for anything this build did
 * not write. A version above `reads`, what this build reads, is `{ newer: true }`.
 */
export function exposedQuestion(raw, reads = QUESTION_RECORD_VERSION) {
	let record;
	try {
		record = typeof raw === "string" ? JSON.parse(raw) : raw;
	} catch {
		return null;
	}
	if (!record || typeof record !== "object") return null;
	if (Number.isSafeInteger(record.version) && record.version > reads) return { newer: true, id: ID.test(record.id ?? "") ? record.id : null };
	// A version below what the record's own content needs was not written by this build's publish (issue #1165).
	if (!Number.isSafeInteger(record.version) || record.version < questionRecordVersionFor(record) || !ID.test(record.id ?? "") || !QUESTION_STATES.includes(record.state) || !QUESTION_KEY_RE.test(record.key ?? "") || !QUESTION_CUES.includes(record.cue) || !QUESTION_OPTIONS.includes(record.options) || !QUESTION_RECORD_MODES.includes(record.mode)) return null;
	// Issue #1166: a resident's question has a resident and none of an item's fields; every other record an item and a flow.
	if (record.mode === QUESTION_PAGE_MODE) {
		if (!questionResidentOf(record) || record.kind !== undefined || record.flow !== undefined || (record.item !== undefined && (typeof record.item !== "string" || !PAGE_ITEM.test(record.item)))) return null;
		if (record.answer?.by !== undefined && (typeof record.answer.by !== "string" || !BY.test(record.answer.by))) return null;
	} else if (!questionItemOf(record) || !word(record.flow, 200) || record.resident !== undefined) return null;
	if (!Number.isSafeInteger(record.generation) || record.generation < 1 || !Number.isSafeInteger(record.askCount) || record.askCount < 1 || !RUN_ID.test(record.askedRunId ?? "") || !instant(record.askedAt) || !instant(record.expiresAt)) return null;
	// Issue #1165: a choice record's choices as the contract holds them, its answer one of them; no other record has either.
	const choices = record.options === "choice" ? normalizeChoices(record.choices) : null;
	if ((record.options === "choice") !== (choices !== null) || (record.options !== "choice" && record.choices !== undefined)) return null;
	if (record.answer?.choice !== undefined && !choices?.some((c) => c.key === record.answer.choice)) return null;
	if (!todoFieldsOk(record) || !returnedOk(record)) return null;
	if (record.next !== undefined && (record.mode === QUESTION_PAGE_MODE || !isObject(record.next) || !RUN_ID.test(record.next.runId ?? ""))) return null;
	// Issue #1474: a folder task's answer says by whom and where its next run starts; no other record's does.
	if (record.kind === LOCAL_KIND) {
		if (record.mode !== "fresh" || (record.answer !== undefined && (normalizedAnswerBase(record.answer.base) === null || typeof record.answer.by !== "string" || !BY.test(record.answer.by)))) return null;
	} else if (record.answer?.base !== undefined) return null;
	const out = { ...record, runs: Array.isArray(record.runs) ? record.runs.filter((id) => RUN_ID.test(id ?? "")) : [] };
	if (choices !== null) out.choices = choices;
	delete out.continueJobJson;
	// Issue #1857: that one waits behind it, and none of its words, which are nobody's to answer yet.
	if (record.next !== undefined) out.next = true;
	if (typeof record.continueJobJson === "string") {
		try {
			out.continueJob = JSON.parse(record.continueJobJson);
		} catch {
			return null;
		}
	}
	return out;
}

/**
 * The fields a console may show: no text, no comment id, no continuation data, no session key. A choice question's
 * choices by their keys alone (`choiceKeys`, issue #1165): a label is model text, private like the question, and only an
 * operator's read carries it (`questionChoicesOf`).
 */
/**
 * Issue #1495: what every reader of a resident's question learns of its request, as a run's record keeps of a job's
 * (`run-history.mjs` `requestRecordOf`): its priority, a closed word, and how many blocks, choices, details and links it
 * carries, and how many images where it shows any (issue #1704). No text, no ref, no address. Null where its record holds no request of its latest ask.
 */
function pageRequestFacts(record) {
	const r = record.request;
	if (!isObject(r) || r.askedRunId !== record.askedRunId) return null;
	const n = (list) => (Array.isArray(list) ? list.length : 0);
	const { images } = requestCounts(r);
	return { priority: REQUEST_PRIORITIES.includes(r.priority) ? r.priority : REQUEST_DEFAULT_PRIORITY, blocks: n(r.blocks), choices: n(record.choices), details: n(r.details), links: n(r.links), ...(images > 0 ? { images } : {}) };
}

/**
 * The same of a job's question that waits on its own record (issue #1567): while its sandbox waits paused its run is not over, so no run
 * record says yet how many questions it asked, and the console draws them by that count. A run that ended has it on its own record.
 */
function freshRequestFacts(record) {
	if (record.mode !== "fresh" || !isObject(record.request) || record.request.askedRunId !== record.askedRunId) return null;
	return requestCounts(record.request, { choices: Array.isArray(record.choices) ? record.choices.length : 0 });
}

export function publicQuestion(record) {
	if (!record || record.newer === true) return record?.newer === true ? { newer: true, id: record.id ?? null } : null;
	// Issue #1166: a resident's question by its resident's name, with no item, no run and no words: when its answer
	// reached the resident's /inbox (`delivered`), never who answered or what.
	if (record.mode === QUESTION_PAGE_MODE) {
		return {
			id: record.id, state: record.state, mode: record.mode, resident: record.resident, cue: record.cue, options: record.options,
			...(Array.isArray(record.choices) ? { choiceKeys: record.choices.map((choice) => choice.key) } : {}),
			// Issue #1462: of a To do its counts, its day and its hold, as a job's (`todoFactsOf`); none of its words.
			...(todoFactsOf(record) !== null ? { todo: todoFactsOf(record) } : {}),
			generation: record.generation, askCount: record.askCount, askedRunId: record.askedRunId, askedAt: record.askedAt, firstAskedAt: record.firstAskedAt ?? record.askedAt, expiresAt: record.expiresAt, runs: [],
			// Issue #1860: the askings that asked the same, as a job's has them. Of a To do alone: a question of its page that is asked anew is another.
			...(isObject(record.same) ? { same: { from: record.same.from, to: record.same.to } } : {}),
			// Issue #1461: when it opened under its key, which a resident rewording it leaves as it was, so the console says how long it
			// has waited rather than when it was last reworded. A time, never a word.
			...(Number.isSafeInteger(record.openedAt) ? { openedAt: record.openedAt } : {}),
			// Issue #1495: its request's priority and counts, which every role reads of a job's request too.
			...(pageRequestFacts(record) !== null ? { request: pageRequestFacts(record) } : {}),
			...(record.answer ? { answer: { at: record.answer.at, actorKind: record.answer.actor?.kind ?? null, ...(record.answer.decision ? { decision: record.answer.decision } : {}), ...(record.answer.choice ? { choice: record.answer.choice } : {}), ...(record.answer.report ? { outcome: todoPublicOutcome(record.answer.report.outcome), ...(record.answer.report.photo ? { photo: true } : {}) } : {}), ...(Number.isSafeInteger(record.answer.delivered?.at) ? { deliveredAt: record.answer.delivered.at } : {}) } } : {}),
			...(record.closed ? { closed: { cause: record.closed.cause, at: record.closed.at } } : {}),
		};
	}
	return {
		id: record.id, state: record.state, mode: record.mode, kind: record.kind, repo: record.repo, target: { ...record.target }, flow: record.flow, cue: record.cue, options: record.options,
		...(Array.isArray(record.choices) ? { choiceKeys: record.choices.map((choice) => choice.key) } : {}),
		// Issue #1470: of a To do its counts, its day and its hold, so every reader can say when it is due; none of its words. Of its report
		// how it ended, and that a photo came with it (issue #1475), never the photo or its digest.
		...(todoFactsOf(record) !== null ? { todo: todoFactsOf(record) } : {}),
		generation: record.generation, askCount: record.askCount, askedRunId: record.askedRunId, askedAt: record.askedAt, firstAskedAt: record.firstAskedAt ?? record.askedAt, expiresAt: record.expiresAt, runs: [...record.runs],
		// Issue #1470: the earlier generations that asked for the same, for `askStands`: an answer to one of them is an answer to this.
		...(isObject(record.same) ? { same: { from: record.same.from, to: record.same.to } } : {}),
		// Issue #1470: that the run its last answer started was refused before it began, when, and the reason's token; and that the
		// run an answer starts begins without the conversation, which could not be saved.
		...(record.state === "open" && record.returned ? { returned: { at: record.returned.at, reason: record.returned.reason, ...(record.returned.council === true ? { council: true } : {}) } } : {}),
		...(questionAskerOf(record)?.unsaved === true ? { unsaved: true } : {}),
		// Issue #1581: that the test of main asked it, and which automation that is.
		...(questionAskerOf(record)?.main !== undefined ? { main: questionAskerOf(record).main } : {}),
		// Issue #1573: that a review asked it, and not the run.
		...(questionAskerOf(record)?.review === true ? { review: true } : {}),
		// Issue #1461: when it opened under its key, as a resident's question carries it: a flow that asks the same question again
		// moves `askedAt` and leaves this, so the console says how long it has waited rather than when it was last asked.
		...(Number.isSafeInteger(record.openedAt) ? { openedAt: record.openedAt } : {}),
		...(freshRequestFacts(record) !== null ? { request: freshRequestFacts(record) } : {}),
		...(record.answer ? { answer: { at: record.answer.at, actorKind: record.answer.actor?.kind ?? null, ...(record.answer.decision ? { decision: record.answer.decision } : {}), ...(record.answer.choice ? { choice: record.answer.choice } : {}), ...(record.answer.report ? { outcome: todoPublicOutcome(record.answer.report.outcome), ...(record.answer.report.photo ? { photo: true } : {}) } : {}), ...(record.answer.continuation ? { continuation: record.answer.continuation } : {}) } } : {}),
		...(record.closed ? { closed: { cause: record.closed.cause, at: record.closed.at, ...(record.closed.cause === "cancel" && record.closed.by === "agent" ? { agent: true } : {}) } } : {}),
	};
}

/**
 * A question's request fields (issue #1238): its summary (issue #1356), priority, blocks, choices' effects,
 * recommendation, details and links, scrubbed, or null for a record without them. An operator's read only, as `questionChoicesOf` is: `publicQuestion`
 * never carries them, and the run record holds only their counts.
 */
export function questionRequestOf(record) {
	if (!record || record.newer === true || record.request === null || typeof record.request !== "object" || Array.isArray(record.request)) return null;
	// Fields an earlier ask left behind (a re-ask by a worker of an earlier release) are not this ask's.
	if (record.request.askedRunId !== record.askedRunId) return null;
	const { askedRunId, ...fields } = structuredClone(record.request);
	return fields;
}

/**
 * The answer to a folder's task's question that came back since its run did not start (issue #1474), to be sent again as it was: `{ text,
 * decision, choice, by, at, reason, start? }`, or null. A person's words, so an operator's alone.
 */
export function questionReturnedOf(record) {
	const back = record?.state === "open" && record.kind === LOCAL_KIND ? record.returned : undefined;
	return isObject(back?.said) ? { text: back.said.text, decision: back.said.decision || null, choice: back.said.choice || null, by: back.by, at: back.reportedAt, reason: back.reason, ...startOf(back) } : null;
}

/**
 * Where an answer or a report that came back was to start its run, `{ start: { folder, earlier, uncommitted } }`, or `{}`: the folder as it is, or the
 * change they were shown, which may be one that was left out before. What the folder holds uncommitted is looked at anew.
 */
const startOf = ({ base }) => (base === undefined ? {} : { start: { folder: base.on === "folder", earlier: base.of !== undefined, uncommitted: base.uncommitted } });

/**
 * Where a To do stands, for the links of its steps (issue #1743): `{ forge, repo, run?, host? }`, or null for one of a folder and for an always-on
 * automation's that names no item. `run` is the run that asked and `host` the machine that keeps its files.
 */
function todoStandsAt(record) {
	const item = record.mode === QUESTION_PAGE_MODE ? /^([a-z]+):(.+)[#!][0-9]+$/.exec(record.item ?? "") : null;
	const at = item !== null ? { forge: item[1], repo: item[2] } : record.kind === "local" || typeof record.repo !== "string" ? {} : { forge: record.kind, repo: record.repo };
	const host = record.request?.imagesHost;
	const out = { ...at, ...(record.mode !== QUESTION_PAGE_MODE && typeof record.askedRunId === "string" ? { run: record.askedRunId, ...(typeof host === "string" ? { host } : {}) } : {}) };
	return Object.keys(out).length === 0 ? null : out;
}

/**
 * A To do's words as an operator reads them (issue #1470), or null for any other record: `{ stands?, steps: [{ text, done, by?, at?, skip? }],
 * neededBy?, outsideCost?, report, for?, effects?, hold?, sessionUntil?, reported?, returned? }`, `report` what pi wants back
 * (`{ reference?, date?, note? }`, each true or what it is called), `reported` what a person said once they did, `{ outcome,
 * reference?, date?, note?, by, at }`, and `returned` the same of a report whose run did not start, with the run's `reason`, `at` when it came
 * back and `reportedAt` when the person sent it. A step that is an object (issue #1743) has its other parts beside its `text`: `where`,
 * `command`, `open`, `message`, `parts`, `value`, `over`, `deletes`, `changes`, `then`, and what the worker said of it, `source` and `lost`. An operator's read only, as `questionRequestOf`
 * is: names, steps, a cost, a reference and a note never reach a viewer, an agent's page, a run record or a log.
 */
export function questionTodoOf(record) {
	if (!record || record.newer === true || record.options !== QUESTION_TODO_OPTIONS) return null;
	const { steps = [], report = {}, ...asked } = isObject(record.todo) ? structuredClone(record.todo) : {};
	const ticks = new Map((record.ticks ?? []).map((t) => [t.step, t]));
	const a = record.answer;
	const stands = todoStandsAt(record);
	// Issue #1745: the sites that were closed to its task, as the worker counted them, beside the ones the agent named and what it says changed.
	const request = questionRequestOf(record);
	return {
		// Issue #1743: what a step's links are built from. Not one a reader follows as it stands: each link is judged where it is drawn.
		...(steps.length > 0 && stands !== null ? { stands } : {}),
		steps: steps.map((text, i) => { const t = ticks.get(i + 1); return { ...todoStepOf(text), done: t !== undefined, ...(t ? { by: whoOf(t), at: t.at, ...(t.skip !== undefined ? { skip: t.skip } : {}) } : {}) }; }),
		// In one order whoever draws them: the script's codec keeps none.
		...asked, report: Object.fromEntries(REQUEST_TODO_REPORT.filter((part) => report[part] !== undefined).map((part) => [part, report[part]])),
		...(record.closedSites !== undefined ? { closedSites: structuredClone(record.closedSites) } : {}),
		...(request?.egressHosts !== undefined ? { egressHosts: request.egressHosts } : {}),
		...(request?.changed !== undefined ? { changed: request.changed } : {}),
		// Also once it was reported: that it was ordered, by whom and for when, stays true.
		...(isObject(record.hold) ? { hold: { ...record.hold } } : {}),
		...(record.sessionUntil !== undefined ? { sessionUntil: record.sessionUntil } : {}),
		...(a ? { reported: { ...a.report, ...(typeof a.text === "string" && a.text !== "" ? { note: a.text } : {}), by: whoOf(a), at: a.at } } : {}),
		...(record.state === "open" && record.returned?.report ? { returned: { ...record.returned.report, ...(typeof record.returned.text === "string" && record.returned.text !== "" ? { note: record.returned.text } : {}), by: whoOf(record.returned), at: record.returned.at, ...(instant(record.returned.reportedAt) ? { reportedAt: record.returned.reportedAt } : {}), reason: record.returned.reason, ...startOf(record.returned) } } : {}),
	};
}

/**
 * A choice question's choices with their labels (issue #1165), `[{ key, label }]`, or null for any other record: an
 * operator's read only (the run page's private copy, Needs you's buttons), never a viewer's, an agent's or a log's.
 */
export function questionChoicesOf(record) {
	if (!record || record.newer === true || record.options !== "choice") return null;
	const choices = normalizeChoices(record.choices);
	return choices === null ? null : choices.map((choice) => ({ ...choice }));
}

/**
 * A resident's question's words as an operator reads them (issue #1166), or null for any other record: the question,
 * its item, its choices with their labels and, once answered, who answered it (the console token's name), when, and
 * what: the decision, the choice or the text, and when it reached the resident's /inbox (`deliveredAt`). Never a
 * viewer's, an agent's or a log's.
 */
export function residentQuestionWordsOf(record) {
	if (!record || record.newer === true || record.mode !== QUESTION_PAGE_MODE) return null;
	const a = record.answer;
	return {
		resident: record.resident,
		text: typeof record.text === "string" ? record.text : null,
		item: typeof record.item === "string" ? record.item : null,
		choices: questionChoicesOf(record),
		// Issue #1462: a To do's report as a person gave it, its note the answer's text.
		answer: a ? { by: typeof a.by === "string" ? a.by : null, at: a.at ?? null, decision: a.decision ?? null, choice: a.choice ?? null, text: typeof a.text === "string" ? a.text : "", deliveredAt: Number.isSafeInteger(a.delivered?.at) ? a.delivered.at : null, ...(isObject(a.report) ? { report: { ...a.report } } : {}) } : null,
	};
}

/**
 * A lease's fence as the store takes it, `{ key, value }` (the resident lease's `key` and `value()`), or null. Exported
 * for the resident message store (issue #1266), which takes its fences by the same rule.
 */
export function fenceOf(fence) {
	return fence && typeof fence.key === "string" && fence.key !== "" && fence.key.length <= 200 && typeof fence.value === "string" && fence.value !== "" && fence.value.length <= 200 ? { key: fence.key, value: fence.value } : null;
}

const recoverClaimKey = (jobId, n) => `run:recover:claim:${jobId}:${n}`;

/**
 * What says that the run `jobId` crashed and goes on as a recovery (issue #645): the claim of each, which names no queue, since a
 * recovery goes to the queue of the host with the checkpoint and the record knows no host; and each one's BullMQ hash on `queues`,
 * for a claim that ran out. Spelled here, since `recovery-queue.mjs` brings the whole queue with it, and this module is a leaf the
 * console's pages read: held to its `RECOVERY_CAP`, `recoveryClaimKey` and `recoveryJobId` by worker/test/question-enqueue.test.mjs.
 */
export const recoveredKeys = (jobId, queues) => Array.from({ length: RECOVERIES }, (_, i) => i + 1).flatMap((n) => {
	const recovery = `${jobId}.r${n}`;
	return [recoverClaimKey(jobId, n), ...queues.map((queue) => queueKey(queue, recovery))];
});

/**
 * Where an answered question's new run is while it exists: its BullMQ hash, on the queue the record names or the shared one, where a name nobody runs goes; then its
 * recoveries', `recovered` of them. `hosts` are the machines those went to, whose own queues the record does not name either (issue #1857).
 */
const takerKeys = (record, hosts = []) => {
	const queues = [...new Set([record.queue ?? "pi-jobs", "pi-jobs", ...hosts.map((host) => `pi-jobs@${host}`)])];
	const recovered = recoveredKeys(record.answer?.continuation, queues);
	return { all: [...queues.map((queue) => queueKey(queue, record.answer?.continuation)), ...recovered], recovered: recovered.length, queues: queues.length };
};

/** Methods return `{ ok, ... }`, `{ refused }` or `{ error }` (a code only, never a value). */
export function makeQuestionStore({ redis, now = () => Date.now(), prefix = QUESTION_PREFIX } = {}) {
	const keys = questionKeys(prefix);
	const recordKey = keys.record;
	// A reader (`status --target`, the console) needs no `eval`; a writer without one fails each write as a store error.
	if (!redis || (typeof redis.eval !== "function" && typeof redis.get !== "function")) throw new TypeError("makeQuestionStore needs a Valkey client");
	const safe = async (fn) => {
		try {
			return await fn();
		} catch (error) {
			return { error: typeof error?.code === "string" && /^[A-Z0-9_]{1,40}$/.test(error.code) ? error.code : "question-store-error" };
		}
	};
	const clock = () => {
		const at = now();
		return instant(at) ? at : null;
	};
	// Issue #1166: a resident's holder hands its lease's fence (`fenceOf`), checked in the same script as the move. A
	// resident's record (`item` a resident's ask or record) comes with eight keys: the lease's, or its own key where none is
	// handed, then its resident's hash and the residents' open index.
	const run = (op, id, item, payload, fence = null, job = null, bytes = null) => {
		const subject = questionResidentOf(item);
		const list = [recordKey(id), keys.item(item), keys.open, keys.due, keys.check];
		if (job !== null) list.push(...job);
		else if (fence || subject) list.push(fence ? fence.key : recordKey(id));
		if (subject) list.push(keys.resident(subject.resident), keys.residentOpen);
		return redis.eval(SCRIPT, list.length, ...list, op, String(clock()), JSON.stringify({ ...(payload ?? {}), ...(fence ? { lease: fence.value } : {}) }), keys.recordPrefix, String(QUESTION_FINISHED_TTL_MS), String(QUESTION_CHECK_INTERVAL_MS), String(QUESTION_CAP_PER_FLOW), String(QUESTION_CAP_PER_ITEM), String(QUESTION_EXPIRY_MS), String(QUESTION_RUNS_KEPT), String(QUESTION_CAP_PER_RESIDENT), String(QUESTION_RESIDENT_DROPPED_TTL_MS), String(QUESTION_RESIDENT_OPENS_MAX), String(QUESTION_RESIDENT_OPENS_WINDOW_MS), String(QUESTION_RESIDENT_CHECK_INTERVAL_MS), String(TODO_HOLD_MAX_MS), String(QUESTION_RETURNED_VERSION), keys.photo(""), ...(bytes === null ? [] : [bytes]));
	};
	const decode = (result) => {
		if (!Array.isArray(result) || result[0] !== "ok") return { refused: typeof result?.[1] === "string" ? result[1] : "state-invalid" };
		const record = exposedQuestion(result[1]);
		return record && record.newer !== true ? { ok: true, record } : { refused: "state-invalid" };
	};
	const read = (id) => safe(async () => {
		if (!ID.test(id ?? "")) return { refused: "question-invalid" };
		const raw = await redis.get(recordKey(id));
		if (raw === null) return { ok: true, record: null };
		const record = exposedQuestion(raw);
		if (record?.newer === true) return { ok: true, newer: true, record: null };
		return record ? { ok: true, record } : { refused: "state-invalid" };
	});
	const publishedOf = (result) => {
		const out = decode(result);
		if (!out.ok) return out;
		let superseded = [];
		try {
			superseded = JSON.parse(result[3]);
		} catch {}
		return { ...out, role: result[2], ...(result[2] === "next" ? { generation: Number(result[4]) } : {}), superseded: Array.isArray(superseded) ? superseded.filter((x) => ID.test(x)) : [] };
	};
	const besideOf = (list) => list.map(({ key, was, next }) => ({ key, was: sha1(was), ...(typeof next === "string" ? { next } : {}) }));
	// Each move reads the record first, so the item set key comes from the record itself, never from the caller.
	// `job` (issue #1357), a question's taker: KEYS[6] on are then its continuation's job, which the script asks for.
	/** `takerKeys` with the machines its recoveries went to, each named by its own claim. */
	const takerOf = async (record) => {
		const jobId = record.answer?.continuation;
		const hosts = typeof jobId === "string" ? await redis.mget(...Array.from({ length: RECOVERIES }, (_, i) => recoverClaimKey(jobId, i + 1))) : [];
		return takerKeys(record, [...new Set(hosts)].filter((host) => typeof host === "string" && RUN_ID.test(host)));
	};
	const move = (op, id, payload, fence = null, { job = false, beside = null, bytes = null } = {}) => safe(async () => {
		const got = await read(id);
		if (!got.ok) return got;
		if (got.newer) return { refused: "question-newer" };
		if (!got.record) return { refused: "question-missing" };
		if (clock() === null) return { refused: "clock-invalid" };
		const taker = job && startsJob(got.record) ? takerKeys(got.record) : null;
		const result = await run(op, id, got.record, { ...payload, ...(op === "return" ? { wokenKey: wokenKey(id, got.record.generation) } : {}), ...(job ? { recovered: taker?.recovered ?? 0 } : {}) }, fence, beside ?? taker?.all ?? null, bytes);
		const out = decode(result);
		// A tick names the steps it changed, which its undo takes back and no other.
		if (out.ok && op === "tick") return { ...out, changed: String(result[2] ?? "").split(",").filter((step) => step !== "").map(Number) };
		// And a claim whether it was this call that wrote the container's start, which alone may take it back.
		if (out.ok && op === "claim") return { ...out, wrote: result[2] === "wrote" };
		// And a give-back whether it was given back before, so that its item hears it once.
		return out.ok && op === "return" ? { ...out, already: result[2] === "already" } : out;
	});
	return {
		read,
		/** Issue #1357: whether the job of a claimed question's new run is gone from its queue, `{ ok, gone }`. A read alone. */
		taken: (record) => safe(async () => ({ ok: true, gone: record?.state === "claimed" && startsJob(record) && (await redis.exists(...takerKeys(record).all)) === 0 })),
		/**
		 * Publish an ask: `{ ok, record, role, superseded }`, role one of opened, reopened, re-asked, unchanged, kept, and next (issue #1857):
		 * asked by a run that began (`startedAt`) after the answer whose run is not over, and kept behind it until `openNext`, `generation` the one it will
		 * have. One whose asker names no `startedAt` is dropped (`kept`) while that run goes on. A
		 * resident's ask (issue #1166, mode `page`) comes from its holder with its lease's `fence`, and is refused without one.
		 */
		publish: (ask, { fence = null } = {}) => safe(async () => {
			const fields = normalizedAsk(ask);
			if (!fields) return { refused: "question-invalid" };
			const page = fields.mode === QUESTION_PAGE_MODE;
			if (page && fenceOf(fence) === null) return { refused: "question-fenced" };
			const id = page ? residentQuestionId(fields.resident, fields.key) : questionId(fields);
			if (clock() === null) return { refused: "clock-invalid" };
			if (page) return publishedOf(await run("publish", id, fields, { ...fields, id }, fenceOf(fence)));
			// Issue #1857: whether the run that took an answer under this key still goes on is its jobs' to say, so they are named first. Asked again where another
			// run has it by the time the script looks.
			for (let tries = 0; ; tries += 1) {
				const got = await read(id);
				const taker = got.ok && got.record?.state === "claimed" ? await takerOf(got.record) : null;
				const out = publishedOf(await run("publish", id, fields, { ...fields, id, ...(taker === null ? {} : { taker: got.record.answer.continuation, queues: taker.queues, recovered: taker.recovered }) }, null, taker?.all ?? null));
				if (out.refused !== "question-moved" || tries === 2) return out;
			}
		}),
		/**
		 * Issue #1857: open the question that waits behind `id` at `generation`, now that the run which took the answer is over, or the question before
		 * it ended: as `publish` answers, `reopened`. Refused `question-run-waits` before that, looked at again by the sweep when it may be, and
		 * `question-none-next` where there is none. `ended` is a job that is known to be over, for a recovery on a queue this record does not name.
		 */
		openNext: ({ id, generation, ended = null } = {}) => safe(async () => {
			const got = await read(id);
			if (!got.ok || got.newer) return got.newer ? { refused: "question-newer" } : got;
			if (!got.record) return { refused: "question-missing" };
			if (clock() === null) return { refused: "clock-invalid" };
			if (got.record.next !== true) return { refused: "question-none-next" };
			const taker = await takerOf(got.record);
			return publishedOf(await run("next", id, got.record, { generation, taker: got.record.answer?.continuation ?? null, queues: taker.queues, recovered: taker.recovered, ...(RUN_ID.test(ended ?? "") ? { ended } : {}) }, null, taker.all));
		}),
		/**
		 * Bind an answer: a decision (`approved`, `declined`) on an approve-decline question, a `choice` key on a choice one
		 * (issue #1165, refused `question-choice-invalid` unless the record lists it at this generation) or, on a fresh one, a
		 * person's own words in `text` with no `choice` (issue #1566), a `report` on a To do
		 * (issue #1470, an operator's with `by` alone; its note is kept as the answer's text), else text alone.
		 */
		answer: ({ id, generation, decisionId, actor, decision = null, choice = null, text = "", report = null, continuation = null, by = null, forPerson = null, base = null } = {}) => {
			const reported = report === null ? null : normalizeTodoReport(report);
			// A job's report starts its run (`continuation`, which the script requires of it); a resident's (issue #1462) starts none.
			if (report !== null && (reported === null || decision !== null || choice !== null || text !== "")) return Promise.resolve({ refused: "answer-invalid" });
			const { note = "", ...closed } = reported ?? {};
			if (reported !== null) text = note;
			if (!Number.isSafeInteger(generation) || !RUN_ID.test(decisionId ?? "") || (continuation !== null && !RUN_ID.test(continuation)) || (by !== null && (typeof by !== "string" || !BY.test(by))) || !forOk(forPerson) || !["forge", "operator", "panel"].includes(actor?.kind) || !word(actor?.id, 200) || (decision !== null && !["approved", "declined"].includes(decision)) || (choice !== null && (typeof choice !== "string" || !QUESTION_CHOICE_KEY_RE.test(choice))) || (decision !== null && choice !== null) || typeof text !== "string" || Buffer.byteLength(text) > ANSWER_TEXT_MAX_BYTES || (typeof text.isWellFormed === "function" && !text.isWellFormed())) return Promise.resolve({ refused: "answer-invalid" });
			// Issue #1166: a resident's question takes `by` (the console token's name) and no continuation, and queues
			// nothing; the script refuses a fresh record without a continuation and a resident's from anyone but an operator.
			return move("answer", id, { generation, decisionId, actor: { kind: actor.kind, id: actor.id }, decision: decision ?? "", choice: choice ?? "", text: scrubAnswerText(text), ...(reported !== null ? { report: closed, ...(todoWay(closed.outcome) ? { needed: QUESTION_WAYS_VERSION } : {}) } : {}), ...(continuation !== null ? { continuation, decisionKey: keys.decision(decisionId) } : {}), ...(by !== null ? { by } : {}), ...(forPerson !== null ? { forPerson } : {}), ...(base !== null ? { base: normalizedAnswerBase(base) } : {}) });
		},
		/**
		 * Issue #1743: `steps` in place of an open To do's own, as steps-draft-runtime.mjs made and cleaned them, `from` the number each had
		 * before, or null for a new one. Its ticks go with their steps, and the generation moves. `question-stale` for any other generation.
		 */
		restep: ({ id, generation, steps, from } = {}) => {
			if (!Number.isSafeInteger(generation) || !todoAsked({ steps }) || !Array.isArray(steps) || !Array.isArray(from) || from.length !== steps.length || !from.every((n) => n === null || (Number.isSafeInteger(n) && n >= 1 && n <= REQUEST_TODO_STEPS_MAX))) return Promise.resolve({ refused: "question-step-invalid" });
			return move("restep", id, { generation, steps, from: from.map((n) => n ?? 0), needed: questionRecordVersionFor({ options: QUESTION_TODO_OPTIONS, todo: { steps } }) });
		},
		/**
		 * Issue #1475: keep `photo` (`readTodoPhoto`'s, todo-photo.mjs) for an open To do that asks for one, in place of the one before it,
		 * until its report names it (`report.photo`, its digest) or an hour went by. `{ ok, record }`, or `question-photo-unasked`,
		 * `question-photos-full` (all of them together take `TODO_PHOTOS_TOTAL_MAX`) and what any move on a To do is refused for.
		 */
		addPhoto: ({ id, generation, photo, by } = {}) => {
			if (!Number.isSafeInteger(generation) || typeof by !== "string" || !BY.test(by) || !photoOk(photo)) return Promise.resolve({ refused: "answer-invalid" });
			return move("photo", id, { generation, by, digest: photo.digest, type: photo.type, width: photo.width, height: photo.height, index: keys.photos, most: TODO_PHOTOS_TOTAL_MAX, unreported: TODO_PHOTO_UNREPORTED_MS }, null, { bytes: photo.bytes });
		},
		/** The photo a To do has, `{ ok, photo: { digest, type, width, height, bytes, by, at } | null }`, `bytes` a Buffer. An operator's read, and the run's that goes on. */
		photo: (id) => safe(async () => {
			if (!ID.test(id ?? "")) return { refused: "question-invalid" };
			const raw = await redis.hgetallBuffer(keys.photo(id));
			const text = (field) => raw?.[field]?.toString("utf8") ?? "";
			const photo = { digest: text("digest"), type: text("type"), width: Number(text("width")), height: Number(text("height")), bytes: raw?.data };
			// Never a photo that is not the one its digest names: a run is told what its report said, or that it is gone.
			return { ok: true, photo: photoOk(photo) && hash(photo.bytes) === photo.digest ? { ...photo, by: text("by"), at: Number(text("at")) } : null };
		}),
		/**
		 * Issue #1470: a person ticks steps of an open To do (`done` true) or takes a tick back (false), `steps` their numbers
		 * from 1, `by` the console token's name. `{ ok, record, changed }`, a step ticked already kept as it was and left out of
		 * `changed`, the steps this move changed; `question-step-invalid`
		 * for one it does not have. `over` (issue #1743), with one step, says that it is over already, which marks the steps after it
		 * that nobody ticked too (`skip`, the step it was said at). `question-already-answered` once it was reported, `question-stale` for an older generation.
		 */
		tick: ({ id, generation, steps, done = true, over = false, by, forPerson = null } = {}) => {
			const listed = Array.isArray(steps) && steps.length >= 1 && steps.length <= REQUEST_TODO_STEPS_MAX && steps.every((s) => Number.isSafeInteger(s) && s >= 1 && s <= REQUEST_TODO_STEPS_MAX);
			if (!Number.isSafeInteger(generation) || !listed || typeof done !== "boolean" || typeof over !== "boolean" || (over && (!done || steps.length !== 1)) || typeof by !== "string" || !BY.test(by) || !forOk(forPerson)) return Promise.resolve({ refused: "tick-invalid" });
			return move("tick", id, { generation, steps: [...new Set(steps)], done, over, by, ...(forPerson === null ? {} : { forPerson }) });
		},
		/**
		 * Issue #1470: a person holds an open To do until a day: `kind` `ordered` (it is on its way) or `remind`, `until` the
		 * instant it asks again, `note` a line for an operator. It stays open, starts no job and holds no slot. Refused as
		 * `todoHoldProblem` words it, judged in the script against the record's own clock and its saved conversation's end.
		 * Another day for a hold of the same kind that still stands keeps its first `at` and `by`, with `moved` (`{ at, by }`) who
		 * gave the day it has now; a `note` left out keeps the note, and "" takes it away. `noteBy` is whose words the note is, where they are not `by`'s.
		 */
		hold: ({ id, generation, kind, until, note, by } = {}) => {
			const at = clock();
			const why = at === null ? "clock-invalid" : todoHoldProblem({ kind, until, note, now: at });
			if (why !== null || !Number.isSafeInteger(generation) || typeof by !== "string" || !BY.test(by)) return Promise.resolve({ refused: why ?? "question-hold-invalid" });
			return move("hold", id, { generation, kind, day: until, ...(note === undefined ? {} : { note: todoHoldNote(note) }), by });
		},
		/** Issue #1470: take a hold off ("it came early"), so the To do asks again now; none on it is `ok` unchanged. */
		release: ({ id, generation } = {}) => (Number.isSafeInteger(generation) ? move("release", id, { generation }) : Promise.resolve({ refused: "question-hold-invalid" })),
		/**
		 * Issue #1241: a council's own answer, `council` its id, to a fresh question with named choices, one to approve or decline, or a set of
		 * questions (issue #1566), whose answer is text alone, with no choice. `judge(record)` is
		 * handed the record as it is stored now and answers at once, with no wait between its answer and the write: null for "a person's",
		 * or `{ choice, text, continuation, beside }`: the key it chose, the fixed words the run is given, the id of the run that goes on, and what must not
		 * have moved either, `[{ key, was, next? }]` with `was` the bytes it was read as. Refused `not-settled`, `question-moved` and every refusal of
		 * `answer` leave the question exactly as it was.
		 */
		settle: ({ id, generation, council, decisionId, judge } = {}) => safe(async () => {
			if (!ID.test(id ?? "") || !Number.isSafeInteger(generation) || !ID.test(council ?? "") || !RUN_ID.test(decisionId ?? "") || typeof judge !== "function") return { refused: "answer-invalid" };
			const raw = await redis.get(recordKey(id));
			const record = raw === null ? null : exposedQuestion(raw);
			if (record === null) return { refused: raw === null ? "question-missing" : "state-invalid" };
			if (record.newer === true) return { refused: "question-newer" };
			if (clock() === null) return { refused: "clock-invalid" };
			const ruling = judge(structuredClone(record));
			if (ruling === null || typeof ruling !== "object" || !RUN_ID.test(ruling.continuation ?? "") || typeof ruling.text !== "string" || !Array.isArray(ruling.beside)) return { refused: "not-settled" };
			const decides = record.options === "approve-decline";
			const decision = decides ? { approve: "approved", decline: "declined" }[ruling.choice] : "";
			// One free-text question is answered in words, which no council has: a set alone, each of whose questions has a choice in that text.
			const set = record.options === "free-text" && questionSetOf(record.request) !== null;
			if (decision === undefined || (!decides && !set && record.options !== "choice") || (set && ruling.choice !== null)) return { refused: "not-settled" };
			return decode(await run("answer", id, record, {
				generation, decisionId, actor: { kind: "council", id: council }, decision, choice: decides || set ? "" : ruling.choice, text: ruling.text, continuation: ruling.continuation, decisionKey: keys.decision(decisionId),
				seen: sha1(raw), beside: besideOf(ruling.beside),
			}));
		}),
		/**
		 * Issue #1166: a resident's answer reached its /inbox as the file of sequence `seq`: answered to claimed, behind the
		 * holder's lease (`fence`). `{ ok, record }`; `{ refused: "question-fenced" }` for a lease no longer held, and a
		 * record that moved since it was read (asked again, closed) is refused as the store's other moves are.
		 */
		deliver: ({ id, generation, seq, fence = null } = {}) => {
			if (!Number.isSafeInteger(generation) || generation < 1 || !Number.isSafeInteger(seq) || seq < 1 || seq > 999_999) return Promise.resolve({ refused: "deliver-invalid" });
			const fenced = fenceOf(fence);
			if (fenced === null) return Promise.resolve({ refused: "question-fenced" });
			return move("deliver", id, { generation, seq }, fenced);
		},
		/**
		 * The record a job already answered (`answer.decisionId === decisionId`), found by the answering job's id even though
		 * it left the open index: `{ ok, record }`, `{ ok, record: null }` for none. A retry of an answering job reads this
		 * first, so it queues the same continuation again rather than running as an ordinary comment or refusing itself.
		 */
		answeredBy: (decisionId) => safe(async () => {
			if (!RUN_ID.test(decisionId ?? "")) return { refused: "job-invalid" };
			const id = await redis.get(keys.decision(decisionId));
			if (id === null || !ID.test(id)) return { ok: true, record: null };
			const got = await read(id);
			if (!got.ok || got.newer) return got.newer ? { refused: "question-newer" } : got;
			return { ok: true, record: got.record?.answer?.decisionId === decisionId ? got.record : null };
		}),
		/**
		 * The continuation `jobId` takes the answer, at its pickup; `started` (issue #1470) says that its container starts now,
		 * which the same job says once it has passed every gate, and after which `giveBack` refuses: `{ ok, record, wrote }`, `wrote`
		 * where this call wrote that start. `unstarted`, the instant it wrote, takes that start back where no container came of it.
		 */
		claim: ({ id, generation, jobId, started = false, unstarted = null } = {}) =>
			Number.isSafeInteger(generation) && RUN_ID.test(jobId ?? "") && (unstarted === null || instant(unstarted)) ? move("claim", id, { generation, jobId, started: started === true, ...(unstarted !== null ? { unstarted } : {}) }) : Promise.resolve({ refused: "job-invalid" }),
		/**
		 * Issue #1567: the run `runId` asked this and waited paused in its sandbox, which now goes on with the answer: `{ ok, record }`,
		 * answered to claimed as `claim` moves it, so of the two one takes the answer. `undo`, the instant this call wrote
		 * (`record.answer.startedAt`), gives the answer back to `continuation`, the queued run it was bound to, where the sandbox did not go on:
		 * by its own worker, by `others`, who may only while nothing says that it goes on, or by who ends a lost run (`keep`), whose word is then
		 * LOST in the same step, so that a late one of that run finds none of its own, until the question is open again (`giveBack`). `goes`, `{ at, job }`, writes that word: the last step before anything runs, `job` the key of its queue job.
		 */
		wake: async ({ id, generation, runId, undo = null, continuation = null, others = false, keep = false, goes = null } = {}) => {
			if (!Number.isSafeInteger(generation) || !RUN_ID.test(runId ?? "") || (undo !== null && (!instant(undo) || !RUN_ID.test(continuation ?? ""))) || (goes !== null && (!instant(goes.at) || !word(goes.job, 400)))) return { refused: "job-invalid" };
			return move("wake", id, { generation, jobId: runId, ...(undo !== null ? { undo, continuation, others, keep, goesFor: WOKEN_TTL_MS } : {}), ...(goes !== null ? { goesAt: goes.at, goes: goesOf(goes.job), goesFor: WOKEN_TTL_MS } : {}) }, null, { beside: [wokenKey(id, generation)] });
		},
		/**
		 * Issue #1470: the continuation `jobId` ended with no container started, for `reason` (a record reason's token): the
		 * question is open again as it was before the answer, a To do with its ticks, its hold and what was reported
		 * (`returned`). `question-started` once the run began, `question-closed` where another move came first. `settled` is the
		 * sweep's, which was told of no end: the job itself is asked in the same step, `question-run-waits` while it waits, runs or
		 * is tried again, and `question-run-missing` for an answer nobody claimed whose job is not there.
		 * `question-council` for what a project's council answered (issue #1241), which goes back only with `beside`, what of the council's
		 * own changes with it as `settle`'s is, and stays where one of those moved meanwhile (`question-moved`).
		 */
		giveBack: ({ id, jobId, reason, settled = false, beside = null } = {}) => RUN_ID.test(jobId ?? "") && typeof reason === "string" && RECORD_REASON_RE.test(reason) ? move("return", id, { jobId, reason, ...(settled === true ? { settled: true } : {}), ...(beside !== null ? { beside: besideOf(beside) } : {}) }, null, { job: settled === true }) : Promise.resolve({ refused: "job-invalid" }),
		/**
		 * Issue #1470: an id whose record is gone (its time ran out, or somebody deleted it) leaves the indexes the sweep reads, where
		 * it would be due for good. In one step with the look, so one that is asked again in between stays.
		 */
		forget: (id) => safe(async () => {
			if (ID.test(id ?? "")) await redis.eval(FORGET, 5, recordKey(id), keys.open, keys.due, keys.check, keys.residentOpen, id);
			return { ok: true };
		}),
		/** How many questions the sweep's checks still hold, open, answered or taken by a run whose container has not started: `{ ok, total }`. */
		checkable: () => safe(async () => ({ ok: true, total: await redis.zcard(keys.check) })),
		resumed: ({ id, askedRunId, runId } = {}) => RUN_ID.test(askedRunId ?? "") && RUN_ID.test(runId ?? "") ? move("resumed", id, { askedRunId, runId }) : Promise.resolve({ refused: "job-invalid" }),
		/**
		 * `fence` (issue #1166): a resident's holder's lease, behind which its `page` and `policy` withdrawals run. `lost` (issue
		 * #1357): the job a claimed question's new run had, for an operator's withdraw of one whose job is gone (`taken`).
		 * `actor` (issue #1567): only an answer nobody took yet that this kind gave (`council`), judged in the step that withdraws it.
		 * `open` (issue #1474): only one nobody answered yet, judged there too.
		 */
		withdraw: ({ id, cause, by = "", flow = null, startedAt = null, generation = null, fence = null, lost = null, actor = null, open = false } = {}) => {
			if (!QUESTION_CLOSE_CAUSES.withdrawn.includes(cause) || cause === "cancel" || typeof by !== "string" || by.length > 200 || (cause === "flow" && (!word(flow, 200) || !instant(startedAt))) || (generation !== null && !Number.isSafeInteger(generation))) return Promise.resolve({ refused: "withdraw-invalid" });
			if (cause === "page" && fenceOf(fence) === null) return Promise.resolve({ refused: "question-fenced" });
			if (lost !== null && (cause !== "operator" || !RUN_ID.test(lost))) return Promise.resolve({ refused: "withdraw-invalid" });
			return move("withdraw", id, { cause, by, ...(flow !== null ? { flow } : {}), ...(startedAt !== null ? { startedAt } : {}), ...(generation !== null ? { generation } : {}), ...(lost !== null ? { lost } : {}), ...(actor !== null ? { actor } : {}), ...(open === true ? { open: true } : {}) }, fenceOf(fence), { job: lost !== null });
		},
		/**
		 * Issue #1436: end the question whose answer the waiting job `jobId` carries, as that job is cancelled: an answered
		 * record of this answering job or of its continuation, with `open` an open one this job answers (a console's answer no
		 * worker took yet), and once the job is gone (`removed`) a claimed one too. `by` is `agent` where an agent cancelled it.
		 * Refused `question-already-answered` for another job's answer, `question-claimed` while the job may still run, and as
		 * every other move is for a record that moved; a second cancel answers as the first did.
		 */
		cancel: ({ id, jobId, generation = null, open = false, removed = false, by = "" } = {}) =>
			RUN_ID.test(jobId ?? "") && (generation === null || Number.isSafeInteger(generation)) && ["", "agent"].includes(by)
				? move("cancel", id, { jobId, by, ...(generation !== null ? { generation } : {}), ...(open === true ? { open: true } : {}), ...(removed === true ? { removed: true } : {}) })
				: Promise.resolve({ refused: "job-invalid" }),
		close: ({ id, cause, fence = null } = {}) => {
			if (!QUESTION_CLOSE_CAUSES.closed.includes(cause)) return Promise.resolve({ refused: "close-invalid" });
			if (cause === "page" && fenceOf(fence) === null) return Promise.resolve({ refused: "question-fenced" });
			return move("close", id, { cause }, fenceOf(fence));
		},
		expire: (id) => move("expire", id, {}),
		checked: (id) => move("checked", id, {}),
		/** The open records on an item, newest ask first. A record this build cannot read is skipped, never counted as none. */
		openOnItem: (source) => safe(async () => {
			const key = keys.item(source);
			if (!key) return { refused: "item-invalid" };
			const ids = (await redis.smembers(key)).filter((id) => ID.test(id));
			const records = [];
			let unreadable = 0;
			for (const id of ids) {
				const got = await read(id);
				if (got.ok && got.record && got.record.state === "open") records.push(got.record);
				else if (!got.ok || got.newer) unreadable++;
			}
			records.sort((a, b) => b.askedAt - a.askedAt || (a.id < b.id ? -1 : 1));
			return { ok: true, records, unreadable };
		}),
		/**
		 * Issue #1166: a resident's open, answered and delivered questions, read off its subject set (at most `limit` ids,
		 * `QUESTION_RESIDENT_READ_MAX` by default, in one read: its holder asks every tick, and a page may ask 200):
		 * `{ ok, records, unreadable, complete }`, `unreadable` counting the records this build could not read (a newer one
		 * among them), never counted as none, and `complete` false where the set held more ids than were read. A record gone
		 * or in another state is left out.
		 */
		onResident: (name, { limit = QUESTION_RESIDENT_READ_MAX } = {}) => safe(async () => {
			const key = residentNameProblem(name) === null ? keys.item({ mode: QUESTION_PAGE_MODE, resident: name }) : null;
			if (!key || !Number.isSafeInteger(limit) || limit < 1 || limit > 1000) return { refused: "resident-invalid" };
			const all = (await redis.smembers(key)).filter((id) => ID.test(id)).sort();
			const ids = all.slice(0, limit);
			const records = [];
			let unreadable = 0;
			const raws = ids.length === 0 ? [] : await redis.mget(...ids.map(recordKey));
			for (const raw of raws) {
				if (raw === null || raw === undefined) continue;
				const record = exposedQuestion(raw);
				if (record === null || record.newer === true) unreadable++;
				else if (record.mode === QUESTION_PAGE_MODE && record.resident === name && ["open", "answered", "claimed"].includes(record.state)) records.push(record);
			}
			records.sort((a, b) => a.askedAt - b.askedAt || (a.id < b.id ? -1 : 1));
			return { ok: true, records, unreadable, complete: all.length <= limit };
		}),
		/**
		 * Several records by id in one read (the console's): `{ ok, records }`, a Map of id to the record, `{ newer: true }`
		 * for a newer version, or null for none. One unreadable record fails the read whole, never shown as missing.
		 */
		readMany: (ids) => safe(async () => {
			const wanted = [...new Set((Array.isArray(ids) ? ids : []).filter((id) => ID.test(id ?? "")))].slice(0, 1000);
			const records = new Map();
			if (wanted.length === 0) return { ok: true, records };
			const raws = await redis.mget(...wanted.map(recordKey));
			for (const [i, id] of wanted.entries()) {
				if (raws[i] === null || raws[i] === undefined) { records.set(id, null); continue; }
				const record = exposedQuestion(raws[i]);
				if (record === null) return { refused: "state-invalid" };
				records.set(id, record.newer ? { newer: true, id } : record);
			}
			return { ok: true, records };
		}),
		/**
		 * Issue #1166: a resident's `v`, raised by every write to one of its records: `{ ok, version }`, 0 where none was
		 * written yet. Its holder's delivery pass and a console's read of its page read the records again only when it moved.
		 */
		residentVersion: (name) => safe(async () => {
			if (residentNameProblem(name) !== null) return { refused: "resident-invalid" };
			const raw = await redis.hget(keys.resident(name), "v");
			const version = raw === null || raw === undefined ? 0 : Number(raw);
			return Number.isSafeInteger(version) && version >= 0 ? { ok: true, version } : { refused: "state-invalid" };
		}),
		/**
		 * Issue #1166: the residents' open ids, newest first (at most `limit`), with their total: the console reads them to
		 * their own bound beside the skills' (`openIds`), so neither side's questions hide the other's.
		 */
		residentOpenIds: (limit = 1000) => safe(async () => {
			if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) return { refused: "limit-invalid" };
			const ids = await redis.zrevrange(keys.residentOpen, 0, limit - 1);
			return { ok: true, ids: ids.filter((id) => ID.test(id)), total: await redis.zcard(keys.residentOpen) };
		}),
		/**
		 * Issue #1166: the console's read of the open index in two bounds, `{ ok, skills: { ids, total }, residents: { ids,
		 * total } }`, each newest first: up to `skills` questions skills asked and up to `residents` questions residents
		 * asked, so a full page of a resident's never takes the room of a skill's, nor the other way. The residents' ids
		 * come from their own index (at most 1000 of them are told apart); a resident's question an earlier release opened,
		 * which that index does not hold, is read with the skills'.
		 */
		openIdsByKind: ({ skills = 200, residents = 100 } = {}) => safe(async () => {
			if (![skills, residents].every((n) => Number.isSafeInteger(n) && n >= 1 && n <= 1000)) return { refused: "limit-invalid" };
			const indexed = (await redis.zrevrange(keys.residentOpen, 0, 999)).filter((id) => ID.test(id));
			// An entry no longer in `open` is a question an earlier release ended (its scripts keep `open`, not this index):
			// never read or counted, so it takes no resident's place. The sweep removes it (`pruneResidentOpen`).
			const scores = indexed.length > 0 ? await redis.zmscore(keys.open, ...indexed) : [];
			const known = indexed.filter((_, i) => scores[i] !== null && scores[i] !== undefined);
			const residentTotal = Math.max(0, (await redis.zcard(keys.residentOpen)) - (indexed.length - known.length));
			const mine = new Set(known);
			const window = await redis.zrevrange(keys.open, 0, skills + mine.size - 1);
			const total = await redis.zcard(keys.open);
			return { ok: true, skills: { ids: window.filter((id) => ID.test(id) && !mine.has(id)).slice(0, skills), total: Math.max(0, total - residentTotal) }, residents: { ids: known.slice(0, residents), total: residentTotal } };
		}),
		/**
		 * Issue #1166: remove from the residents' open index every entry, of the oldest `limit`, that is no longer open: a
		 * question an earlier release ended there. The sweep asks each tick: `{ ok, removed }`.
		 */
		pruneResidentOpen: (limit = 1000) => safe(async () => {
			if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) return { refused: "limit-invalid" };
			return { ok: true, removed: Number(await redis.eval(PRUNE_RESIDENT_OPEN, 2, keys.residentOpen, keys.open, String(limit))) || 0 };
		}),
		/** The console's index: up to `limit` open ids, newest first, with the total. */
		openIds: (limit = 200) => safe(async () => {
			if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) return { refused: "limit-invalid" };
			const ids = await redis.zrevrange(keys.open, 0, limit - 1);
			return { ok: true, ids: ids.filter((id) => ID.test(id)), total: await redis.zcard(keys.open) };
		}),
		/**
		 * The open questions on an item as `status --target` names it (`owner/repo#12`, `group/project!7`), read off the
		 * console's index (newest first, at most `limit` ids): the public fields only, no text and no key. A To do's says its counts,
		 * its day and its hold (issue #1470).
		 */
		openForItemName: (name, { limit = 1000, itemName } = {}) => safe(async () => {
			if (typeof name !== "string" || typeof itemName !== "function" || !Number.isSafeInteger(limit) || limit < 1 || limit > 1000) return { refused: "item-invalid" };
			const ids = (await redis.zrevrange(keys.open, 0, limit - 1)).filter((id) => ID.test(id));
			const questions = [];
			let unreadable = 0;
			for (const id of ids) {
				const got = await read(id);
				if (!got.ok || got.newer) { unreadable++; continue; }
				const record = got.record;
				// Issue #1166: a resident's question is on no item, so no item name ever names it.
				if (!record || record.state !== "open" || record.mode === QUESTION_PAGE_MODE || String(itemName(record)).toLowerCase() !== name.toLowerCase()) continue;
				const shown = publicQuestion(record);
				questions.push({ id: shown.id, state: shown.state, mode: shown.mode, cue: shown.cue, options: shown.options, flow: shown.flow, generation: shown.generation, askCount: shown.askCount, askedRunId: shown.askedRunId, askedAt: shown.askedAt, expiresAt: shown.expiresAt, ...(shown.todo ? { todo: shown.todo } : {}) });
			}
			return { ok: true, questions, unreadable, complete: ids.length < limit };
		}),
		due: (limit = 100) => safe(async () => {
			const at = clock();
			if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000 || at === null) return { refused: "limit-invalid" };
			return { ok: true, ids: (await redis.zrangebyscore(keys.due, "-inf", String(at), "LIMIT", 0, limit)).filter((id) => ID.test(id)) };
		}),
		/**
		 * Claim up to `limit` open questions whose item state is due a read, across the fleet: one script moves each claimed
		 * id's next check `QUESTION_CHECK_INTERVAL_MS` ahead, so two workers never read the same item in one interval.
		 */
		claimChecks: (limit = QUESTION_CHECKS_PER_TICK) => safe(async () => {
			const at = clock();
			if (!Number.isSafeInteger(limit) || limit < 1 || limit > QUESTION_CHECKS_PER_TICK || at === null) return { refused: "limit-invalid" };
			const ids = await redis.eval(CLAIM_CHECKS, 1, keys.check, String(at), String(limit), String(QUESTION_CHECK_INTERVAL_MS));
			return { ok: true, ids: (Array.isArray(ids) ? ids : []).filter((id) => ID.test(id)) };
		}),
	};
}

/** The open questions' records, or null where not every one was read by this build. */
export async function openQuestions(store) {
	const open = await store.openIds(1000);
	if (!open?.ok || open.total > open.ids.length) return null;
	const got = open.ids.length === 0 ? { ok: true, records: new Map() } : await store.readMany(open.ids);
	if (!got?.ok || [...got.records.values()].some((r) => r?.newer === true)) return null;
	return [...got.records.values()].filter((r) => r !== null);
}
