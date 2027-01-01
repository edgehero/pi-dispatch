/**
 * The question runtime (issue #917, REQ-QUESTION-LIFECYCLE): what the worker does with a question a skill asked, around
 * the record store (`question-record.mjs`). Wired in start.mjs beside the approval runtime; every method is free (no
 * container, no spend) and runs before the token mint and every reserve when it runs at pickup
 * (CONST-BUDGET-BEFORE-TOKENS).
 *
 *   - `afterRun`: a COMPLETED run's ask and withdrawals, from its verified question file (`readQuestionHandoff`). Resume
 *     mode keeps today's park and writes the record beside it; fresh mode writes the record, and the processor releases
 *     the window and posts the fixed opening comment only when the record OPENED (never on a re-ask).
 *   - `before`: at pickup. A forge comment that answers the newest open fresh question on its item that OPENED before the
 *     comment was queued (with `approve-decline`, only `/approve` or `/decline [reason]` binds; with `choice`,
 *     `/choose <key>` naming one of its choices, issue #1165, or the person's own words, issue #1566), a console answer naming
 *     a record and its generation, or a continuation an answer started. The first answer wins by compare-and-set; the
 *     continuation is queued under a BullMQ id made of the record and its generation, so it exists once; at its own pickup
 *     it checks the record and the live trigger again and claims the record before it runs like any other job. A RETRY of
 *     a job that already answered (the record's `answer.decisionId` is its id, found by `answeredBy` on the forge path,
 *     since the record left the open index) queues the same continuation again and ends answered, never a paid run.
 *   - `resumed`: in resume mode, the run that resumed the asking run's transcript closes its record.
 *   - A TO DO (issue #1470) is settled by a console answer that carries a person's report (`todoReport`) and by nothing else:
 *     no forge comment binds to one, and no run that merely goes on with the conversation closes one. Its continuation is a
 *     job of the asking trigger in both modes, which in resume mode resumes the saved conversation. While a person holds it
 *     until a day the sweep neither expires nor withdraws it; its item closing still ends it.
 *   - `sweep`: expiry, the item's state (merged, closed, gone) at most once per 30 minutes per question and 20 reads a
 *     tick, claimed across the fleet, and a trigger that changed. An answered record its continuation has not claimed
 *     is on the same schedule: its continuation is queued again under its own id (a no-op while that job exists; one a
 *     person cancelled ended its question, issue #1436, so it is never queued again), and
 *     at `answer.claimBy` the record ends `unclaimed`. A resident's question (issue #1166, mode `page`) has no item, no
 *     continuation and no comment: the sweep only expires it and judges its entry (`checkResidentPolicy`), and never
 *     queues anything or reads a forge for it.
 *
 * Nothing here reads a run record, a label or review prose: an unrelated run on the item has no path to a record.
 */
import * as nodeFs from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { approvalActor } from "./approval-policy.mjs";
import { COUNCIL_GIVEN_BACK_COMMENT, QUESTION_COMMENTS, QUESTION_GIVEN_BACK_COMMENT, REVIEW_TODO_COMMENT, mainAskComment, QUESTION_LOST_COMMENT, questionOpenComment, TODO_GIVEN_BACK_COMMENT } from "./comment-tables.mjs";
import { ANSWER_TEXT_MAX_BYTES, consoleAnswerBy, consoleForOf, consoleQuestionOf, scrubAnswerText } from "./console-answer.mjs";
import { forgeDeliveryJobId } from "./job-id.mjs";
import { askDigestOf, parseQuestionFile, QUESTION_DEFAULT_CUE, QUESTION_DEFAULT_KEY, QUESTION_DEFAULT_OPTIONS, QUESTION_FILE, QUESTION_FILE_MAX_BYTES, questionChoiceLabel } from "./question-contract.mjs";
import { followUpPolicyOf } from "./follow-up.mjs";
import { ITEM_CLOSED_REASON } from "./item-closed.mjs";
import { RECOVERY_FIELDS } from "./job-data-version.mjs";
import { folderTaskJobId, localItemOfRecord, runOfFolderJob } from "./local-item.mjs";
import { laneFlowOf } from "./new-task-job.mjs";
import { isNoLimit } from "./no-limit.mjs";
import { todoPlaceOf } from "./needs-person-events.mjs";
import { askStands, QUESTION_CHECKS_PER_TICK, QUESTION_PAGE_MODE, questionAskerOf, questionId, questionItemOf, questionTaskOf } from "./question-record.mjs";
import { ownWordsIn } from "./question-set.mjs";
import { isTodo, normalizeTodoReport, todoDayOf, todoRecordHeld, todoReportText, todoStepOf } from "./question-todo.mjs";
import { RECORD_REASON_RE } from "./record-reason.mjs";
import { todoPhotoPath } from "./todo-photo.mjs";
import { questionSetText } from "./request-contract.mjs";
import { scrubModelText, scrubRequest } from "./request-fields.mjs";
import { reviewOfEntry } from "./review-stage.mjs";
import { DRIVE_RUN_FIELDS, driveRunFields } from "./roadmap-drive-start.mjs";
import { settledEntries } from "./settled.mjs";
import { isForgeTriggerOf, matchedEventType, queuedByOf } from "./trigger-identity.mjs";
import { entriesAsWritten, isFreshAskRun } from "./triggers.mjs";

const hash = (value) => createHash("sha256").update(value).digest("hex");

/** The statuses a forge answers for an item that no longer exists: 404, and 410 (GitHub's deleted issue). */
export const ITEM_GONE_STATUSES = Object.freeze([404, 410]);

/** The mode a job asks in: `resume` beside `run.resume`, else `fresh`. */
export function askModeOf(job) {
	return job?.resume === true ? "resume" : "fresh";
}

/**
 * The digest of what makes a trigger the same asker: its event type, forge, flow and mode. An operator who changes any of
 * them changed the question's policy (`question-policy-changed`); one who changes a model, a secret or a limit did not,
 * and the continuation runs under the trigger as it is then.
 */
export function questionConfigDigest({ type, kind, flow, mode }) {
	return hash(JSON.stringify([type ?? null, kind ?? null, flow ?? null, mode ?? null]));
}

/** How a live trigger entry asks: `fresh` or `resume`, or null when it arms no question at all. */
const entryAskMode = (entry) => (entry?.run?.awaitInput === true ? (isFreshAskRun(entry.run) ? "fresh" : "resume") : null);

/** The digest of a live trigger entry, or null when it arms no question at all. */
export function entryQuestionDigest(entry) {
	const mode = entryAskMode(entry);
	return mode === null ? null : questionConfigDigest({ type: entry.on?.type, kind: entry.run.kind, flow: entry.run.flow, mode });
}

const ordered = (value) => (Array.isArray(value) ? value.map(ordered) : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, ordered(value[key])])) : value);

/**
 * What the run of `entry` is made of, as one digest: its whole `run` as the loader reads it. Its `name` and `off` stand beside
 * that and decide no run. The whole, and not the fields a job carries alone: a merge grant, a follow-up's cap and the way out of a
 * project's secret bundle are read from the live entry by its row, so a trigger that differs in one of those is another trigger.
 */
export const askerRunDigest = (entry) => hash(JSON.stringify(ordered(entry.run)));

/** The fields of a job that its trigger decides, to hold two against each other. */
const runFieldsOf = (job) => JSON.stringify(ordered(Object.fromEntries([...DRIVE_RUN_FIELDS, "mayMerge"].filter((key) => job[key] !== undefined).map((key) => [key, job[key]]))));
/** Whether `entry` would start `job`'s run again just as it was, what a person chose for that one task aside. */
const startedBy = (job, entry) => runFieldsOf(job) === runFieldsOf(withTriggerNow(job, entry));

/**
 * The trigger that asked `record`'s question, in the file as it is now: `{ entry, index }`, or null where it changed or is gone.
 * By what makes it that trigger and not by its place, as every check that goes back to the file for a job it holds
 * (`trigger-identity.mjs`): a rule added above it, or a file put in another order, moves it and changes nothing of it.
 *
 * A LOOK-ALIKE IS NOT IT (issue #1359). The label, the forge, the skill and the way of asking are what another rule can have too:
 * its replacement, put above it once it was switched off. The run that goes on takes the live fields of the entry found here, so a
 * look-alike would give it a cap, secrets and leave to merge that the asker never had. So:
 *   - the only one that matches, standing where the asker stood, is the asker, as it is or edited there since;
 *   - where more than one matches, or the only one stands elsewhere, it is one whose run is the one the question was asked under
 *     (`asker.run`, `askerRunDigest` as it asked), the one at the asker's place first. Two alike start the same run, so either is right;
 *   - else none, and the question is withdrawn.
 * A record without that digest (an earlier release's, or one asked while its trigger was being edited) goes by its job's own fields, and
 * then no trigger with a merge grant, which no job carries. REJECTED: the first match at the asker's place, which is where a
 * replacement stands; and the nearest in fields, since a guess here is a guess about money.
 *
 * ONE A REVIEW ASKED (`asker.review`, issue #1573) is its trigger's while that trigger has a review, whether or not its runs ask
 * questions themselves, and in whichever way.
 *
 * ITS PLACE ALONE ONLY FOR A RECORD THAT DOES NOT SAY WHO ASKED (no `asker`: an earlier release's), by the digest, the rule it
 * was asked under, and by its job's own fields where that job says what it matched. For any other that would hand the question to whatever
 * stands there now. So a rule whose label or phrase was taken off where it stands asks no more, and its questions are withdrawn.
 *
 * ON OR OFF (issue #1359): `loaded` are the loader's entries, and an automation that is switched off is found, judged and answered
 * as the file has it. It starts nothing new, and what it asked goes on: its To do is held, comes back on its day and is reported,
 * and the run that goes on with it has the model, the cap and the secrets its entry holds. Read as the loader answers one that is
 * off, every question of it would be withdrawn at the next sweep. Done here and not by each caller, so that none can forget it.
 */
export function askerEntryOf(record, loaded) {
	const entries = entriesAsWritten(loaded);
	const asker = questionAskerOf(record);
	const job = record?.continueJob;
	const matched = asker?.matched ?? job?.trigger?.matched;
	const at = Number.isSafeInteger(record?.triggerIndex) ? record.triggerIndex : null;
	const same = (entry) => (asker?.run !== undefined ? askerRunDigest(entry) === asker.run : Boolean(job) && entry.run.mergeGrant === undefined && startedBy(job, entry));
	if (matched !== null && typeof matched === "object" && record.target) {
		const asked = { kind: record.kind, flow: asker?.flow ?? laneFlowOf(job), target: record.target, trigger: { matched } };
		// The trigger's own way of asking, which a question whose conversation could not be saved no longer shows in its mode.
		const mode = job ? askModeOf(job) : record.mode;
		const found = entries.flatMap((entry, index) => ((asker?.main !== undefined ? true : asker?.review === true ? reviewOfEntry(entry) !== undefined : entryAskMode(entry) === mode) && isForgeTriggerOf(entries, entry, asked) ? [{ entry, index }] : []));
		if (found.length === 1 && found[0].index === at) return found[0];
		const proven = found.filter(({ entry }) => same(entry));
		if (found.length > 0) return proven.find(({ index }) => index === at) ?? proven[0] ?? null;
	}
	if (asker !== null) return null;
	const digest = at === null ? null : entryQuestionDigest(entries[at]);
	return digest !== null && digest === record.configDigest && (!matched || same(entries[at])) ? { entry: entries[at], index: at } : null;
}

/**
 * The live-file policy check (`makeCheckApprovalPolicy`'s shape): `{ ok, entry, index }` when the live file still holds the
 * trigger that asked `record` (`askerEntryOf`), `{ refused: "question-policy-changed" }` when it does not, `{ newer: true }`
 * for a file a newer pi-dispatch wrote (passed through: neither changed nor kept), `{ unavailable: true }` when the file
 * cannot be read.
 */
export function makeCheckQuestionPolicy({ triggersPath, parseTriggers, fs = nodeFs }) {
	return (record = {}) => {
		try {
			const found = askerEntryOf(record, parseTriggers(fs.readFileSync(triggersPath, "utf8"), triggersPath));
			return found !== null ? { ok: true, ...found } : { refused: "question-policy-changed" };
		} catch (error) {
			if (error?.newer === true) return { newer: true };
			return { unavailable: true };
		}
	};
}

/**
 * The live-file policy check of a resident's question (issue #1166): `{ ok }` while its entry asks questions, `{ refused:
 * "question-policy-changed" }` when it does not, `{ unavailable: true }` when the residents block could not be read.
 * `entries()` is the worker's residents block (`makeResidentEntriesReader`, its last good read, null before one). Only
 * the worker the record names (`record.worker`, its holder's, kept on every publish) judges it: on a fleet where each
 * host keeps its own file another host's file need not name the resident at all, so there an entry it does not hold
 * says nothing. For that worker, an entry gone from its file, or one that no longer asks, changed the policy; an entry
 * its file now gives another worker is that worker's to judge, through its holder.
 */
export function makeCheckResidentQuestionPolicy({ entries, workerName }) {
	return (record) => {
		let block;
		try {
			block = entries();
		} catch {
			return { unavailable: true };
		}
		if (block === null || typeof block !== "object") return { unavailable: true };
		if (record?.worker !== workerName) return { ok: true };
		const entry = Object.hasOwn(block, record.resident) ? block[record.resident] : null;
		if (entry === null) return { refused: "question-policy-changed" };
		if (entry.worker !== workerName) return { ok: true };
		return entry.pages?.questions === true ? { ok: true } : { refused: "question-policy-changed" };
	};
}

/**
 * The continuation's delivery id: the record and its generation, so BullMQ makes the job once whoever enqueues it. `sends`
 * (issue #1470) counts the answers whose run did not start: the queue keeps a refused run's job, so the next answer's is another.
 * A council's answer (`by`, issue #1241) has ids of its own, so that a run's id already says that no person's answer started it.
 */
export function questionContinuationDeliveryId(id, generation, sends = undefined, by = "person") {
	return `${by === "council" ? "council" : "question"}-${String(id).slice(0, 12)}-${generation}${sends === undefined ? "" : `-${sends}`}`;
}
/** Whose answer a record holds: a project's council's (issue #1241), else a person's. */
const answeredBy = (record) => (record.answer?.actor?.kind === "council" ? "council" : "person");

/**
 * The continuation's queue id, which the record keeps beside the answer and the continuation claims with. Of a task on a folder (issue
 * #1474) it is the task's next run's, as the one who answered read it, or, where the run that asked has the answer itself, the one after that run.
 */
export function questionContinuationJobId(record, by = answeredBy(record)) {
	if (record.kind === "local") {
		const named = record.answer?.continuation;
		return typeof named === "string" && named !== record.askedRunId ? named : folderTaskJobId(questionTaskOf(record), (runOfFolderJob(record.askedRunId) ?? 0) + 1);
	}
	return forgeDeliveryJobId(record.kind, questionContinuationDeliveryId(record.id, record.generation, record.sends, by));
}

/** What a person chose for this one task (`NEW_TASK_OPTIONS`), and the fields of a job each choice is. */
const OWN_OPTION_FIELDS = Object.freeze({ flow: ["flow"], model: ["provider", "model", "models", "fallbackModels", "modelSelection"], maxTurns: ["maxTurns"], image: ["image"] });

/**
 * `job` with its trigger's run fields as `entry`, the trigger in the file now, has them (issue #1470): the model, the cap, the
 * turns, the image, the secrets and the rest, whatever they were when the run asked. A question can wait for weeks, and an operator
 * who lowered a cap or changed a model meanwhile changed it for the run that goes on too. What is not the trigger's stays the
 * job's: the flow of a comment that named one, what a person chose for this one task, and that a follow-up may not land its change
 * and has the cap of follow-ups.
 *
 * A LIMIT THE TRIGGER LIFTED ("none", issue #1456) HOLDS for the run that goes on, as it does for any run a person starts: somebody
 * answered or reported. `turnLimitOf` then keeps the word, since a continuation is on none of its lists but two: a follow-up's,
 * which keeps a number in both limits as `followUpJobFields` gave it, its own cap where the trigger names none for one now; and one a
 * project's council answered (`byCouncil`, issue #1241), which keeps a number of turns and has no cap where the trigger lifted it, so
 * that its pickup gives the question back to its person.
 */
export function withTriggerNow(job, entry) {
	const { mayMerge, mayMergePolicy, ...run } = driveRunFields(entry.run, entry.on, job.repo);
	const own = Array.isArray(job.newTask?.options) ? job.newTask.options : [];
	const kept = new Set(["flow", ...own.flatMap((name) => OWN_OPTION_FIELDS[name] ?? [])]);
	const out = { ...job };
	for (const key of [...DRIVE_RUN_FIELDS, "mayMerge", "mayMergePolicy"]) if (!kept.has(key)) delete out[key];
	for (const [key, value] of Object.entries(run)) if (!kept.has(key)) out[key] = value;
	out.queuedBy = queuedByOf(entry);
	if (mayMerge === true && own.length === 0 && job.followUp === undefined) Object.assign(out, { mayMerge, mayMergePolicy });
	if (job.followUp !== undefined) {
		const cap = followUpPolicyOf(entry)?.cap ?? (isNoLimit(out.maxCostUsd) ? job.maxCostUsd : undefined);
		if (cap !== undefined) out.maxCostUsd = cap;
		for (const key of ["maxTurns", "maxCostUsd"]) if (isNoLimit(out[key])) delete out[key];
	}
	return out;
}

/**
 * The continuation's job data, from the asking job's (`continueJob`) under its trigger as it is now (`found`, `askerEntryOf`'s
 * answer): the fields a queue builder or a pickup owns are taken out (its id, a cap and the logins the pickup derives, any earlier answer or
 * decision, a date it was held to, that an agent started the one that asked), the earlier comment too, since the answer takes its place at pickup, and the record and
 * generation it continues are named. `byCouncil` where a project's council answered (issue #1241): what keeps the run from being
 * taken for a person's, here and by an earlier release.
 */
export function continuationFields(record, found = null) {
	let base = { ...(record.continueJob ?? {}) };
	for (const field of ["id", "maxCostMicros", "logins", "planOnly", "questionAnswer", "questionContinuation", "byCouncil", "todoReport", "dataVersion", "approvalDecision", "approvalRequestId", "replyReceivedAt", "commentAt", "parkedReply", "console", "deferredStart", "deferredStartWake", "agentStart", ...RECOVERY_FIELDS]) delete base[field];
	if (found !== null) base = withTriggerNow(base, found.entry);
	const trigger = { ...(base.trigger ?? {}) };
	delete trigger.comment;
	if (found !== null && trigger.matched) trigger.matched = { ...trigger.matched, index: found.index };
	const by = answeredBy(record);
	return { ...base, kind: record.kind, trigger: { ...trigger, deliveryId: questionContinuationDeliveryId(record.id, record.generation, record.sends, by) }, questionContinuation: { id: record.id, generation: record.generation }, ...(by === "council" ? { byCouncil: true } : {}) };
}

/**
 * Whether the reply `reply` (`readReply`) is an answer that the open question `record` takes. With approve-decline only a decision is: any
 * other request on the item runs as it would have. With choice, `/choose` and a key the question lists (issue #1165), and a person's own words
 * (issue #1566); `/choose` answers no other question, and a key that is not listed runs as it would have.
 */
export function questionTakes(record, reply) {
	if (record.options === "approve-decline" && reply.decision === null) return false;
	if (record.options === "choice" ? !listedChoice(record, reply.choice) && !ownWordsIn(reply.text) : reply.choice !== undefined) return false;
	return reply.text.trim() !== "";
}

/** The choice a record's answer names, `{ key, label }`, or null (issue #1165): a key its choices list, never another. */
export function chosenOf(record) {
	const key = record?.answer?.choice;
	const choice = typeof key === "string" && Array.isArray(record.choices) ? record.choices.find((c) => c?.key === key) : undefined;
	return choice ? { key: choice.key, label: choice.label } : null;
}

/** Whether `key` is one of a choice record's choices (issue #1165). */
const listedChoice = (record, key) => record?.options === "choice" && typeof key === "string" && Array.isArray(record.choices) && record.choices.some((c) => c?.key === key);

/**
 * The `question` block of a continuation's event.json: the closed words, the private question, the decision, and on a
 * choice question the choice taken with its label (issue #1165), or none where the person wrote their own words (issue #1566), which
 * are the comment. Issue #1470: on a To do what was asked, each step with
 * whether a person ticked it, the day an ordered thing was due, and the report. Never who ticked or reported: the comment on
 * the item says who reported, and a name is of no use to pi. `by: "council"` where no person answered (issue #1241). `photo` (issue
 * #1475) is the report's own, `{ type }`, which is said as the path the run reads it at; one that is no longer kept is not named here.
 */
export function questionEventBlock(record, photo = null) {
	const chosen = chosenOf(record);
	return { key: record.key, cue: record.cue, options: record.options, text: record.text ?? "", ...(record.answer?.decision ? { decision: record.answer.decision } : {}), ...(chosen ? { choice: chosen } : {}), ...(answeredBy(record) === "council" ? { by: "council" } : {}), ...(isTodo(record) ? todoEventFields(record, photo) : {}), askedRunId: record.askedRunId };
}

/** What a To do's continuation reads of it (issue #1470): `{ todo, report? }`. */
function todoEventFields(record, photo) {
	const { steps = [], ...asked } = record.todo ?? {};
	// Issue #1743: a step that was over already, and those after it, were ticked by nobody.
	const marks = new Map((record.ticks ?? []).map((tick) => [tick.step, tick]));
	const hold = record.hold?.kind === "ordered" ? { ordered: { until: todoDayOf(record.hold.until), ...(record.hold.note ? { note: record.hold.note } : {}) } } : {};
	const { photo: _digest, ...reported } = record.answer?.report ?? {};
	const report = record.answer?.report ? { report: { ...reported, ...(photo !== null ? { photo: todoPhotoPath(photo.type) } : {}), ...(record.answer.text ? { note: record.answer.text } : {}) } } : {};
	return { todo: { ...(steps.length > 0 ? { steps: steps.map((step, i) => { const mark = marks.get(i + 1); return { ...todoStepOf(step), done: mark !== undefined && mark.skip === undefined, ...(mark?.skip !== undefined ? { skip: mark.skip } : {}) }; }) } : {}), ...asked, ...hold }, ...report };
}

/** The words a continuation reads as the comment that answered its question: the answer's, or a To do's report in words (issue #1470). */
function answerWords(record, photo = null) {
	if (!record.answer?.report) return record.answer?.text ?? "";
	return todoReportText({ ...record.answer.report, ...(record.answer.text ? { note: record.answer.text } : {}) }, { steps: record.todo?.steps, ticks: record.ticks, photo: photo === null ? null : todoPhotoPath(photo.type) });
}

/**
 * Whether a reply (`parkedReply`) holds its comment automation's phrase. A phrase-free one is routed by the forge's marker alone;
 * one with the phrase is made only while the automation is switched off, where a comment may go on with something and never
 * start anything (issue #1359, the receiver's off-comment.mjs).
 */
export const phrasedReply = (job) => {
	const [phrase, body] = [job?.trigger?.matched?.phrase, job?.trigger?.comment?.body];
	return job?.parkedReply === true && job.console === undefined && !job.answerDraft && typeof phrase === "string" && typeof body === "string" && body.includes(phrase);
};

/**
 * Whether a job only answers a question (issue #1501): a console answer or a person's report of a To do (`questionAnswer`),
 * never the continuation an answer starts. Such a job starts no container whatever it finds: the processor's question step
 * binds it or refuses it, and either way it ends there with nothing spent. A forge comment that may answer is not one: it runs
 * as the ordinary request it is where it binds nothing.
 */
export const answersOnly = (job) => job?.questionAnswer !== undefined && job.questionContinuation === undefined;

/**
 * Whether a job could be a forge answer: an ordinary comment-trigger job on an issue or pull request, not a console or
 * draft answer, not a continuation, not an approval reply, not a phrase-free reply to a resume-mode park. A reply that holds
 * the phrase while its comment automation is switched off (issue #1359) is one, as it was while the automation was on.
 */
export function isAnswerCandidate(job) {
	return job?.trigger?.matched?.type === "comment" && typeof job.trigger?.comment?.body === "string" && job.questionContinuation === undefined && job.questionAnswer === undefined && job.approvalRequestId === undefined && !job.answerDraft && job.purpose === undefined && (job.parkedReply !== true || phrasedReply(job)) && job.console === undefined && questionItemOf(job) !== null;
}

/**
 * The question an answer from the console to a saved conversation was given to (issue #1601), `{ id, generation }`, or null: for a job
 * that names none (an older console's, or a reply on the forge) the conversation's `parked` mark alone decides, as it always has.
 * Not asked of a recovery: its run took the answer before it was lost, and goes on whatever became of the question since.
 */
export function savedAnswerQuestion(job) {
	if (job?.parkedReply !== true || job.recoveryOf !== undefined || job.approvalRequestId !== undefined || job.questionAnswer !== undefined || job.questionContinuation !== undefined) return null;
	const named = consoleQuestionOf(job.console);
	return named === null || named.invalid === true ? null : named;
}

/**
 * The reply without its comment phrase, `approvalReply`'s rule, and the decision it makes, if any: `/approve` or
 * `/decline [reason]`, or the choice `/choose <key>` names (issue #1165), the command alone with its key as `/approve`
 * is alone, is the only reply with a `choice`, a key of a choice key's shape; whether a question lists it is the
 * caller's to judge.
 */
export function readReply(text, { phrase } = {}) {
	let value = typeof text === "string" ? text.trim() : "";
	if (typeof phrase === "string" && phrase.length > 0 && value.startsWith(phrase) && (value.length === phrase.length || /\s/.test(value[phrase.length]))) value = value.slice(phrase.length).trimStart();
	if (/^\/approve\s*$/.test(value)) return { text: value, decision: "approved" };
	if (/^\/decline(?:\s[\s\S]*)?$/.test(value)) return { text: value, decision: "declined" };
	const chose = /^\/choose[ \t]+([a-z][a-z0-9-]{0,23})\s*$/.exec(value);
	if (chose) return { text: value, decision: null, choice: chose[1] };
	return { text: value, decision: null };
}

/**
 * The question file a completed run handed over, read only when its signed `askDigest` is in hand: `{ ask?, withdraw }`
 * with the ask's question scrubbed by the job's own secret redactor (`scrubModelText`), or `{ refused }` naming why
 * nothing is handed over (no file, not a regular file, too large, a digest that does not match, a file outside the
 * contract). Opened `O_NOFOLLOW` and held to what was checked, so a link or a swapped file is never followed. Issue #1238:
 * an ask's request fields are judged again against the job's `forge` (an ask that carries them with no forge refuses the
 * whole file, as any ask outside the contract does) and scrubbed as the question is (`scrubRequest`). `secrets` are the job's own
 * values, which a host it asks to reach (issue #1416) is held against in every spelling a name can carry.
 */
export function readQuestionHandoff({ dir, digest, redact = (text) => text, secrets = [], forge = null, fs = nodeFs } = {}) {
	if (typeof dir !== "string" || !/^[a-f0-9]{64}$/.test(digest ?? "")) return { refused: "question-file-unsigned" };
	const path = join(dir, QUESTION_FILE);
	let fd;
	let bytes;
	try {
		const before = fs.lstatSync(path);
		if (!before.isFile() || before.isSymbolicLink() || before.size > QUESTION_FILE_MAX_BYTES) return { refused: "question-file-invalid" };
		fd = fs.openSync(path, nodeFs.constants.O_RDONLY | (nodeFs.constants.O_NOFOLLOW ?? 0));
		const at = fs.fstatSync(fd);
		if (!at.isFile() || at.dev !== before.dev || at.ino !== before.ino || at.size > QUESTION_FILE_MAX_BYTES) return { refused: "question-file-invalid" };
		const buffer = Buffer.alloc(at.size + 1);
		const n = fs.readSync(fd, buffer, 0, buffer.length, 0);
		if (n > at.size) return { refused: "question-file-invalid" };
		bytes = buffer.subarray(0, n);
	} catch (error) {
		return { refused: error?.code === "ENOENT" ? "question-file-missing" : "question-file-unreadable" };
	} finally {
		if (fd !== undefined) fs.closeSync(fd);
	}
	if (askDigestOf(bytes) !== digest) return { refused: "question-file-mismatch" };
	const parsed = parseQuestionFile(bytes.toString("utf8"), { forge });
	if (parsed === null) return { refused: "question-file-invalid" };
	if (!parsed.ask) return { withdraw: parsed.withdraw };
	const ask = { ...parsed.ask };
	if (typeof ask.question === "string") {
		const scrubbed = scrubModelText(ask.question, redact);
		if (scrubbed.trim() === "") delete ask.question;
		else ask.question = scrubbed;
	}
	// Issue #1165: each label is model text, cleaned as the question is. One the cleaning leaves outside the label rule (a
	// secret's mark made it too long) shows its key instead: the key is what binds, and it is never a secret's text.
	if (Array.isArray(ask.choices)) ask.choices = ask.choices.map((choice) => ({ key: choice.key, label: questionChoiceLabel(scrubModelText(choice.label, redact)) ?? choice.key }));
	if (ask.request !== undefined) ask.request = scrubRequest(ask.request, { redact, secrets, forge, kind: "question" });
	// Issue #1566: a set's own text is written from its cleaned questions, never taken as the file had it, so what a next run, the
	// forge and an older console read of it is what a person was shown.
	if (Array.isArray(ask.request?.questions)) ask.question = questionSetText(ask.request.questions);
	return { ask, withdraw: parsed.withdraw };
}

/** The live-file policy check's answer for one record: a throw or no answer is `{ unavailable: true }`, retried. */
async function policyOf(checkPolicy, record) {
	try {
		return (await checkPolicy(record)) ?? { unavailable: true };
	} catch {
		return { unavailable: true };
	}
}

/**
 * What the pickup does with a question job, READ ONLY (issue #1140): the reads of `before` (the store's `read`,
 * `answeredBy` and `openOnItem`, and `checkPolicy`) and the answer they lead to, with no write.
 * `makeQuestionRuntime().before` performs it; the trigger edit preview (`pickup-file-gates.mjs`) asks it with a store that
 * holds only those three reads, so a write there is a TypeError and never a change. One of:
 *
 *   - `{ pass: true, todo? }`: the job answers nothing and runs as it would have; `todo` where a To do is open on its item, for
 *     the one job that then does not run, a comment whose automation is switched off (issue #1359), so that its reply says so;
 *   - `{ bind: record, answer: { jobId, text, decision, actor }, found }`: the job answers `record`, the first answer by
 *     compare-and-set, which then queues the continuation under the trigger as it is now (`found`, `askerEntryOf`'s);
 *   - `{ rebind: record, found }`: a retry of the job that already answered `record`;
 *   - `{ withdraw: record, refused: "question-policy-changed" }`: an answer to a question whose asker the live file changed, or
 *     a continuation of one, which withdraws the record and is refused;
 *   - `{ pass: true }` or `{ refused, record }` for an answer to a saved conversation that names its question (issue #1601): the
 *     run it resumes closes the record itself (`resumed`), so an answer whose question still stands writes nothing here;
 *   - `{ claim: record, generation, jobId }`: a continuation that claims its record and then meets every later gate;
 *   - `{ refused, record? }`, `{ newer: true }` or `{ error }`, as `before` answers them.
 *
 * THE TRIGGER BEFORE THE ANSWER (issue #1470): an answer to a question its trigger no longer asks binds nothing. It was bound
 * first and its run then refused, so the item read that the answer was received and a new run starts, and then that it was not.
 */
export async function decideQuestionPickup(job, { queuedAt = null, store, checkPolicy, now = () => Date.now(), log = () => {} } = {}) {
	/** `then(found)` under the trigger that asked `record` as the file has it now, or what its policy leads to instead. */
	const underPolicy = async (record, then) => {
		const policy = await policyOf(checkPolicy, record);
		if (policy.newer) return { newer: true };
		if (policy.unavailable) return { error: "question-policy-unavailable" };
		return policy.ok ? then(policy.entry ? { entry: policy.entry, index: policy.index } : null) : { withdraw: record, refused: "question-policy-changed" };
	};
	if (job?.questionContinuation !== undefined) {
		const { id, generation } = job.questionContinuation ?? {};
		const got = await store.read(id);
		if (got.error) return { error: got.error };
		if (got.newer) return { newer: true };
		if (!got.ok || !got.record) return { refused: "question-state-unavailable" };
		const record = got.record;
		// The run the answer started, under its own id or, for one a crash cut short, under its recovery's, which names it.
		const runId = typeof job.recoveryOf === "string" && job.recoveryOf !== "" ? job.recoveryOf : job.id;
		// Issue #1241: a council's run that met a worker with no dollar cap for it and gave the question back, and is here again since the word of
		// that was lost: a person is asked, and nothing was replaced.
		if (record.state === "open" && typeof runId === "string" && record.returned?.continuation === runId && record.returned.reason === "council-uncapped") return { refused: "council-uncapped", record };
		const mine = typeof runId === "string" && record.answer?.continuation === runId;
		if (record.generation !== generation || !mine) return { refused: "question-superseded", record };
		if (record.state === "withdrawn" && record.closed?.cause === "policy") return { refused: "question-policy-changed", record };
		if (record.state !== "answered" && record.state !== "claimed") return { refused: "question-superseded", record };
		// The live trigger, again, before anything is spent: the answer cannot keep a question whose asker the operator
		// changed or removed. A changed policy withdraws the record (its one comment), an unreadable file retries.
		return underPolicy(record, () => ({ claim: record, generation, jobId: runId }));
	}
	if (job?.questionAnswer !== undefined) {
		const { id, generation } = job.questionAnswer ?? {};
		const got = await store.read(id);
		if (got.error) return { error: got.error };
		if (got.newer) return { newer: true };
		if (!got.ok || !got.record) return { refused: "question-state-unavailable" };
		const record = got.record;
		if ((record.state === "answered" || record.state === "claimed") && typeof job.id === "string" && record.answer?.decisionId === job.id) return record.state === "claimed" ? { rebind: record, found: null } : underPolicy(record, (found) => ({ rebind: record, found }));
		if (record.state === "answered" || record.state === "claimed") return { refused: "question-already-answered", record };
		// Issue #1470: the ask this answer was given to, or one since that asks exactly the same.
		// Issue #1470: a To do is answered on its record in either mode, by a report alone, and a report answers nothing else.
		if (record.state !== "open" || !askStands(record, generation) || (record.mode !== "fresh" && !isTodo(record)) || isTodo(record) !== (job.todoReport !== undefined)) return { refused: "question-superseded", record };
		if (isTodo(record)) {
			const [actor, by, report] = [approvalActor(job), consoleAnswerBy(job.console), normalizeTodoReport(job.todoReport)];
			if (actor?.kind !== "operator" || by === null || report === null) return { refused: "question-state-unavailable", record };
			return underPolicy(record, (found) => ({ bind: record, answer: { jobId: job.id, report, by, forPerson: consoleForOf(job.console)?.for ?? null, actor }, found }));
		}
		const reply = readReply(job.trigger?.comment?.body);
		const decision = record.options === "approve-decline" ? reply.decision : null;
		if (record.options === "approve-decline" && decision === null) return { refused: "question-superseded", record };
		// Issue #1165: a console answer to a choice question names a choice the question lists at the generation drawn, or
		// (issue #1566) is the person's own words, which name none.
		const choice = record.options === "choice" ? reply.choice ?? null : null;
		if (record.options === "choice" && !listedChoice(record, choice) && !ownWordsIn(reply.text)) return { refused: "question-superseded", record };
		const actor = approvalActor(job);
		if (!actor || reply.text.trim() === "" || Buffer.byteLength(scrubAnswerText(reply.text)) > ANSWER_TEXT_MAX_BYTES) return { refused: "question-state-unavailable", record };
		return underPolicy(record, (found) => ({ bind: record, answer: { jobId: job.id, text: reply.text, decision, choice, actor }, found }));
	}
	const saved = savedAnswerQuestion(job);
	if (saved !== null) {
		const got = await store.read(saved.id);
		if (got.error) return { error: got.error };
		if (got.newer) return { newer: true };
		// A record nobody can read stays unreadable however often it is asked: refused, with a comment that says so.
		if (!got.ok) return { refused: "question-state-unavailable" };
		// Closed for so long that it is forgotten.
		if (!got.record) return { refused: "question-superseded" };
		const record = got.record;
		if (record.state === "open") return askStands(record, saved.generation) ? { pass: true } : { refused: "question-superseded", record };
		// Closed by this very job: an earlier attempt of it resumed the conversation, and the queue tries it again.
		if (record.state === "claimed" && typeof job.id === "string" && record.answer?.continuation === job.id) return { pass: true };
		return { refused: record.state === "answered" || record.state === "claimed" ? "question-already-answered" : "question-superseded", record };
	}
	if (!isAnswerCandidate(job)) return { pass: true };
	if (typeof job.id === "string") {
		const mine = await store.answeredBy(job.id);
		if (mine.error) return { error: mine.error };
		if (mine.refused === "question-newer") return { newer: true };
		if (mine.ok && mine.record && mine.record.state === "claimed") return { rebind: mine.record, found: null };
		if (mine.ok && mine.record?.state === "answered") return underPolicy(mine.record, (found) => ({ rebind: mine.record, found }));
		// Issue #1436: the question it answered has ended since (a cancel of this very job, a withdraw): it answers nothing now,
		// and must not run as the ordinary comment it no longer is.
		if (mine.ok && mine.record) return { refused: "question-superseded", record: mine.record };
	}
	const open = await store.openOnItem(job);
	if (open.error) return { error: open.error };
	if (!open.ok) return { pass: true };
	const pass = open.records.some((record) => isTodo(record)) ? { pass: true, todo: true } : { pass: true };
	const before = Number.isSafeInteger(queuedAt) ? queuedAt : now();
	// Bound by when the question last OPENED, never its latest ask: a reply written while it was open still answers it
	// after a re-ask (a push that runs the review again) lands before the reply's pickup.
	// Issue #1470: never a To do. Whatever is written on the item, its comment runs as the ordinary request it is.
	const candidates = open.records.filter((record) => record.mode === "fresh" && !isTodo(record) && (Number.isSafeInteger(record.openedAt) ? record.openedAt : record.askedAt) < before);
	if (candidates.length === 0) return pass;
	const reply = readReply(job.trigger.comment.body, { phrase: job.trigger?.matched?.phrase });
	const actor = approvalActor(job);
	if (!actor) {
		log("question_answer_skipped", { reason: "no-actor" });
		return pass;
	}
	// Issue #1566: plain words answer the question that asks for words before one that offers choices, where an item has both open.
	const inOrder = ownWordsIn(reply.text) ? [...candidates.filter((record) => record.options !== "choice"), ...candidates.filter((record) => record.options === "choice")] : candidates;
	for (const record of inOrder) {
		if (!questionTakes(record, reply)) continue;
		if (Buffer.byteLength(scrubAnswerText(reply.text)) > ANSWER_TEXT_MAX_BYTES) {
			log("question_answer_skipped", { reason: "too-long" });
			return pass;
		}
		return underPolicy(record, (found) => ({ bind: record, answer: { jobId: job.id, text: reply.text, decision: record.options === "approve-decline" ? reply.decision : null, choice: record.options === "choice" ? reply.choice : null, actor }, found }));
	}
	return pass;
}

/**
 * `store` is makeQuestionStore's; `checkPolicy` is makeCheckQuestionPolicy's; `enqueueContinuation(record, fields)` queues
 * `fields` (`continuationFields`) on the record's queue (or throws: infrastructure), and answers `{ busy: true }`, with nothing
 * queued, where a To do's run has to wait for another job that holds its item's window; `readItem(record)`
 * answers the item as the forge has it now (`{ state }`) or throws with the forge's `status`; `comment(job, text)` posts a
 * fixed sentence on the record's item and never throws; `councilBack({ council, id, runId, reason, settled })` gives back what a project's
 * council answered (issue #1241, council-settle.mjs `giveBack`), answering as `store.giveBack` does. `comesFirst(record, job)` (issue #1571) says what has
 * to be over on the item before `job` can start (approval-first.mjs `before`).
 *
 * A TASK ON A FOLDER (issue #1474) has no forge: `comment` and `readItem` are never asked for one, and `enqueueContinuation` neither, since its
 * folder's host makes the next run from the answer (folder-task-taker.mjs). `onAsked({ job, record })` writes on the task which question it waits on,
 * and `onRead({ item, record })` that its paused run read the answer.
 */
export function makeQuestionRuntime({ store, onOpened = () => {}, checkPolicy, checkResidentPolicy = () => ({ unavailable: true }), now = () => Date.now(), host = null, enqueueContinuation, councilBack = null, pauses = null, comesFirst = null, readItem = null, comment: post = async () => {}, onAsked = async () => {}, onRead = async () => {}, keepLogins = async () => {}, log = () => {} } = {}) {
	/** A fixed sentence on the question's item; a folder's task has nowhere to post one. */
	const comment = async (job, text) => (job.kind === "local" ? undefined : post(job, text));
	if (!store || typeof checkPolicy !== "function" || typeof enqueueContinuation !== "function") throw new TypeError("question runtime needs store, checkPolicy and enqueueContinuation");
	/**
	 * The digest of the run `record` is being asked under (`askerRunDigest`), or undefined where the live file does not hold it: the
	 * trigger that started `job`, the asking one, and still as it was. One edited, replaced or gone while its run worked has none,
	 * and its question then goes by the job's own fields.
	 */
	const askedUnder = async (record, job) => {
		const policy = await policyOf(checkPolicy, { ...record, continueJob: job });
		return policy.ok && policy.entry && startedBy(job, policy.entry) ? askerRunDigest(policy.entry) : undefined;
	};
	const itemJob = (record) => ({ kind: record.kind, repo: record.repo, target: { ...record.target }, ...(record.projectId !== undefined ? { projectId: record.projectId } : {}), ...(record.azure !== undefined ? { azure: record.azure } : {}) });

	/** Bind an answer to one open fresh record. `{ answered }`, `{ refused }`, `{ newer }` or `{ error }`. */
	const bind = async (record, { jobId, text, decision, choice = null, report = null, by = null, forPerson = null, actor }, found) => {
		const continuation = questionContinuationJobId(record, "person");
		const answered = await store.answer({ id: record.id, generation: record.generation, decisionId: jobId, actor, continuation, ...(report !== null ? { report, by, forPerson } : { decision, choice, text }) });
		if (answered.error) return { error: answered.error };
		if (!answered.ok) {
			if (answered.refused === "question-newer") return { newer: true };
			if (answered.refused === "question-already-answered") return { refused: "question-already-answered", record };
			// A choice the record does not list at this generation is a question that changed since it was read (issue #1165).
			if (["question-stale", "question-closed", "question-choice-invalid"].includes(answered.refused)) return { refused: "question-superseded", record };
			return { refused: "question-state-unavailable", record };
		}
		return goOn(answered.record, found);
	};

	/**
	 * Queue the run of an answered `record` under its own id, which BullMQ keeps once. A throw here is infrastructure: the queue
	 * retries this job, and its retry finds its own answer (`rebind`) and queues the same id again. `busy` where the run has to
	 * wait for another of its item (a To do's takes the item's window, `enqueueContinuation`): this job waits and asks again.
	 */
	const goOn = async (record, found, over = {}) => {
		const queued = await enqueueContinuation(record, continuationFields(record, found));
		return queued?.busy === true ? { busy: true } : { answered: { record, continuation: record.answer.continuation, ...over } };
	};

	/**
	 * A retry of the job that answered `record` (its `answer.decisionId`): still answered, the continuation is queued again
	 * under the same id (BullMQ keeps one); claimed, the continuation already took it, so nothing is queued. Either way
	 * the job ends answered, as its first attempt meant to.
	 */
	const rebind = async (record, found) => (record.state === "answered" ? goOn(record, found, { retried: true }) : { answered: { record, continuation: record.answer.continuation, retried: true } });

	/** The give-back's one step, for the pickup, the final failure and the sweep (`settled`): `giveBack` says what it answers, with `why` where it kept the answer. */
	const putBack = async (args) => {
		let given = await store.giveBack(args);
		// Issue #1241: what a council answered goes back together with the council's own record, which only the council's runtime can judge.
		if (given.refused === "question-council") {
			const got = councilBack === null ? { ok: false } : await store.read(args.id);
			given = got.ok && got.record?.answer?.actor?.kind === "council" ? await Promise.resolve(councilBack({ council: got.record.answer.actor.id, id: args.id, runId: args.jobId, reason: args.reason, settled: args.settled === true })).catch(() => ({ error: "council-unavailable" })) : { error: got.error ?? "council-unavailable" };
		}
		if (given.error) return { error: given.error };
		if (!given.ok) return { kept: true, why: given.refused };
		const reason = given.record.returned.reason;
		if (given.already !== true) log("question_given_back", { reason });
		const closed = reason === ITEM_CLOSED_REASON ? await store.close({ id: args.id, cause: "closed" }) : null;
		return { ok: true, record: closed?.record ?? given.record, say: closed?.ok === true || given.already === true ? null : isTodo(given.record) ? TODO_GIVEN_BACK_COMMENT : given.record.returned.council === true ? COUNCIL_GIVEN_BACK_COMMENT : QUESTION_GIVEN_BACK_COMMENT };
	};

	/** Whether the run that asked `record`, and waited paused, has the answer to it now (issue #1567, `store.wake`). */
	const askerHas = (record) => record?.state === "claimed" && record.answer?.continuation === record.askedRunId && Number.isSafeInteger(record.answer.startedAt);

	/**
	 * Issue #1567: what a paused sandbox left of `record`'s answer, for the run queued for it and for the sweep, so that every answer ends in a run
	 * that read it or in a question that is open again. By `pauses.standing`: `{ woken }` where the run that asked read it; `{ busy }` while it may
	 * still; `{ error }`; `{ back, record }` where it took the answer and never got as far as going on, so the queued run has it again; `{ reopened }`
	 * where its job is over and nobody knows whether it read it: no run may have it then, so a person is asked again. `{}` for none of these.
	 */
	const settlePaused = async (record) => {
		const { id, generation } = record;
		const standing = await pauses.standing(id, generation);
		if (standing === "woken") return { woken: true };
		if (standing === "live") return { busy: true };
		if (standing === "unread") return { error: "question-state-unavailable" };
		const queued = questionContinuationJobId(record);
		if (standing === "lost") return reopenLost(record, queued);
		if (!askerHas(record)) return {};
		const back = await store.wake({ id, generation, runId: record.askedRunId, undo: record.answer.startedAt, continuation: queued, others: true });
		return back.ok === true ? { back: true, record: back.record } : back.error ? { error: back.error } : { busy: true };
	};
	/** The question of a run that was lost as it went on with the answer opens again, and its item hears it. Each step may have been done before. */
	const reopenLost = async (record, queued = questionContinuationJobId(record)) => {
		const { id, generation } = record;
		if (askerHas(record)) {
			const back = await store.wake({ id, generation, runId: record.askedRunId, undo: record.answer.startedAt, continuation: queued, keep: true });
			if (back.error) return { error: back.error };
			// It said that it read it after all, or somebody else moved the question on since it was read: looked at again.
			if (back.refused) return back.refused === "question-started" ? { woken: true } : { busy: true };
		}
		const given = await putBack({ id, jobId: queued, reason: "worker-abort" });
		if (given.error) return { error: given.error };
		// A council's answer whose council could not go back with it: asked again.
		if (["question-council", "question-moved"].includes(given.why)) return { busy: true };
		if (given.ok) {
			log("question_answer_lost", { id });
			if (given.say !== null) await Promise.resolve(comment(itemJob(given.record), given.record.returned?.council === true ? given.say : QUESTION_LOST_COMMENT)).catch(() => {});
		}
		return { reopened: true };
	};

	/** What the item of `record` is on its forge now: `{ state }`, `{ state: "gone" }`, or `{}` where nobody can say; `unread` what the log says of that. */
	const itemNow = async (record) => {
		if (typeof readItem !== "function" || record.kind === "local" || (record.kind === "azure" && record.target.type === "issue")) return { unasked: true };
		try {
			return { state: (await readItem(itemJob(record)))?.state ?? null };
		} catch (error) {
			if (ITEM_GONE_STATUSES.includes(error?.status)) return { state: "gone" };
			log("question_item_unread", { status: Number.isSafeInteger(error?.status) ? error.status : null });
			return { unread: true };
		}
	};
	const ITEM_ENDED = ["merged", "closed", "gone"];

	/**
	 * Issue #1857: the question that waits behind `record`, whose answer's run is over or which ended, is its person's now: its item and its person hear
	 * of it as of any that opens. One that is nobody's to answer any more, since its automation changed or its item ended meanwhile, ends here unsaid:
	 * nobody had seen it. What refused the opening is looked at again by the sweep. `ended` is a job that is known to be over.
	 */
	const openNext = async ({ id, generation }, ended = null) => {
		const opened = await store.openNext({ id, generation, ended });
		if (!opened.ok) {
			if (opened.error) log("question_next_failed", { code: opened.error });
			return;
		}
		const { record } = opened;
		const over = (await policyOf(checkPolicy, record)).refused === "question-policy-changed" ? await store.withdraw({ id, cause: "policy", generation: record.generation }) : await itemNow(record).then(({ state }) => (ITEM_ENDED.includes(state) ? store.close({ id, cause: state }) : null));
		if (over?.ok === true) return void log("question_next_ended", { id, cause: over.record.closed.cause });
		log("question_next_opened", { id });
		try { onOpened(record); } catch { /* telling a person decides nothing here */ }
		await Promise.resolve(comment(itemJob(record), questionOpenComment(record.options, { unsaved: questionAskerOf(record)?.unsaved === true, set: (record.request?.questions?.length ?? 0) > 1, where: todoPlaceOf(record)?.where }))).catch(() => {});
	};

	return {
		store,
		/**
		 * Issue #1857: the queue job `jobId`, whose data is `data`, is over in its queue: what was asked behind the answer it went on with opens, where no
		 * recovery goes on with it. `result` is what it returned: a run that waited paused and read its own answer names its question there. For every
		 * job that ends; it reads nothing for one that took no answer, and never throws.
		 */
		async over(data, jobId, result = null) {
			const { id, generation } = data?.questionContinuation ?? result?.question ?? {};
			if (typeof id !== "string" || !Number.isSafeInteger(generation)) return;
			try { await openNext({ id, generation }, jobId); } catch { /* the sweep looks again */ }
		},
		/** Issue #1567: `reopenLost` for the worker that finds a lost run's job (question-pause-ends.mjs). */
		reopenLost,
		/**
		 * Issue #1567: whether this reply answers a question whose sandbox waits paused. It then starts no run of its own, so it needs no slot
		 * and no memory, and must not ask for any: the sandbox it answers may hold the very memory it would wait for.
		 */
		async answersPaused(job, { queuedAt = null } = {}) {
			if (pauses === null || !isAnswerCandidate(job)) return false;
			const decided = await decideQuestionPickup(job, { queuedAt, store, checkPolicy, now, log });
			const record = decided.bind ?? decided.rebind ?? null;
			return record !== null && (await pauses.standing(record.id, record.generation)) === "live";
		},

		/**
		 * At pickup. `{ pass: true }` for a job that answers nothing (it runs as it would have), `{ answered }`, `{ continuation }`,
		 * `{ refused, record?, kept? }`, `{ busy: true }`, `{ woken: true }` (the paused run that asked took the answer itself, issue #1567), `{ reopened: true }` (it was lost as it did, so a person is asked again), `{ newer: true }` or `{ error }`. `queuedAt` is when the job was queued, the bound on which
		 * questions a forge comment can answer: one asked after it was written was not what it answered.
		 */
		async before(job, { queuedAt = null } = {}) {
			// The reads and the answer are `decideQuestionPickup`'s (issue #1140), shared with the trigger edit preview; the
			// writes they lead to are made here, and only here.
			const decided = await decideQuestionPickup(job, { queuedAt, store, checkPolicy, now, log });
			if (decided.bind) {
				// Issue #1571: an answer whose run would be refused over an approval on the item is not taken, so nobody reads that it was. A
				// report of a To do is: the record keeps it, and gives it back whole.
				if (comesFirst !== null && job.todoReport === undefined) {
					const waits = await comesFirst(decided.bind, continuationFields(decided.bind, decided.found));
					if (waits.error) return { error: waits.error };
					if (waits.first) return { refused: "approval-pending", record: decided.bind, first: waits.first };
				}
				return bind(decided.bind, decided.answer, decided.found);
			}
			if (decided.rebind) return rebind(decided.rebind, decided.found);
			// Issue #1567: the run that asked may still wait paused on this host or another, and then the answer is its own to take, or went to it.
			if (pauses !== null && job.questionContinuation !== undefined && (decided.claim || decided.refused || decided.withdraw)) {
				const record = decided.record ?? decided.claim ?? decided.withdraw ?? null;
				const { id, generation } = job.questionContinuation ?? {};
				// Of the ask this run was queued for alone: one asked again since is another's, and this run's own refusal says so.
				const older = { woken: { woken: true }, lost: { woken: true }, live: { busy: true }, unread: { error: "question-state-unavailable" } };
				const left = record?.id === id && record.generation === generation ? await settlePaused(record) : older[await pauses.standing(id, generation)] ?? {};
				if (left.woken === true) return { woken: true, record };
				if (left.reopened === true) return { reopened: true, record };
				if (left.error !== undefined) return { error: left.error };
				if (left.busy === true || left.back === true) return { busy: true };
			}
			if (decided.withdraw) {
				const withdrawn = await store.withdraw({ id: decided.withdraw.id, cause: "policy", generation: decided.withdraw.generation });
				if (withdrawn.error) return { error: withdrawn.error };
				// Issue #1470: a To do somebody holds stays (`question-held`), and so does a question asked again since: refused, not ended.
				return { refused: "question-policy-changed", record: withdrawn.record ?? decided.withdraw, ...(withdrawn.ok ? {} : { kept: true }) };
			}
			if (decided.claim) {
				const record = decided.claim;
				const claimed = await store.claim({ id: record.id, generation: decided.generation, jobId: decided.jobId });
				if (claimed.error) return { error: claimed.error };
				if (!claimed.ok) return claimed.refused === "question-newer" ? { newer: true } : { refused: "question-superseded", record };
				// Issue #1475: the photo the report names, for this run's own folder. One that lapsed is said as gone; a store that did not answer is asked again.
				const kept = claimed.record.answer?.report?.photo === undefined ? { ok: true, photo: null } : await store.photo(record.id);
				if (kept.ok !== true) return { error: kept.error ?? "question-state-unavailable" };
				const photo = kept.photo?.digest === claimed.record.answer?.report?.photo ? kept.photo : null;
				return { continuation: { record: claimed.record, jobId: decided.jobId, question: questionEventBlock(claimed.record, photo), commentBody: answerWords(claimed.record, photo), ...(photo !== null ? { photo: { type: photo.type, bytes: photo.bytes } } : {}) } };
			}
			return decided;
		},

		/**
		 * Issue #1470: the container of the continuation `jobId` starts now, the last thing before it: `{ ok: true, at }` once the
		 * record says so, `at` when, where this attempt wrote it (an earlier one's start is not this one's to take back), else null;
		 * `{ ok: false }` where it could not be written or the record is no longer this run's, and then nothing starts.
		 */
		async started({ record, jobId }) {
			const told = await store.claim({ id: record.id, generation: record.generation, jobId, started: true });
			return told.ok === true ? { ok: true, at: told.wrote === true ? told.record.answer.startedAt : null } : { ok: false };
		},

		/**
		 * No container came of the start this attempt wrote at `at` (`started`): the runtime refused it, or could not be reached. The
		 * record says so again, so that a run that never starts gives the answer back. One that could not be told is in the log,
		 * and keeps the answer, the side on which nothing is asked twice of a run that may have gone on.
		 */
		async notStarted({ record, jobId, at }) {
			const told = await store.claim({ id: record.id, generation: record.generation, jobId, unstarted: at });
			if (told.ok !== true) log("question_start_kept", { jobId });
		},

		/**
		 * Issue #1470: the queue job `jobId` of a continuation, whose data is `data`, ended for `reason`: where no container of it
		 * started, the question is open again as it was (`store.giveBack`): `{ ok, record, say }`, `say` what its item hears, null where
		 * it was given back before and where the item itself had ended, which ends the question too; `{ kept: true }` where a container did run or another move came
		 * first; or `{ error }`. Never a guess: the record knows whether a container started.
		 */
		async giveBack(data, jobId, reason) {
			const token = typeof reason === "string" && RECORD_REASON_RE.test(reason) ? reason : "runner-policy";
			return putBack({ id: data.questionContinuation?.id, jobId: typeof data.recoveryOf === "string" && data.recoveryOf !== "" ? data.recoveryOf : jobId, reason: token });
		},

		/** Issue #1470: the queue job `jobId` of a continuation failed for good: an answer none of its attempts used is given back, and its item hears it. */
		async failed(data, jobId) {
			const given = await this.giveBack(data, jobId, "container-never-started");
			if (given.error) log("question_give_back_failed", { jobId });
			if (given.ok && given.say !== null) await comment(itemJob(given.record), given.say);
			// Issue #1857: a container of it did start, so its answer is used: what was asked behind it opens once nobody can recover it any more.
			if (given.kept) await openNext(data.questionContinuation);
		},

		/**
		 * A completed run's ask and withdrawals. `handoff` is `readQuestionHandoff`'s answer (or null), `parked` whether the run
		 * ended on the tool, `verified` whether its exit line was signed. Returns `{ question, opened, superseded, withdrawn,
		 * failed }`: `question` the run record's field, `opened` the record when it opened (the caller posts the opening
		 * comment), `failed` a reason when an ask could not be saved. `saved` false (issue #1470): the conversation of a resume-mode
		 * run could not be kept, so its question is asked as one without a conversation, whose answer starts the trigger's next run
		 * with the question and the answer as its input, and the record says so (`asker.unsaved`). `sessionUntil` is when a kept one
		 * goes (the session store's), which a To do's hold may not pass. `waits` (issue #1567): the run waits paused in its sandbox, so its
		 * question is one an answer starts a run for, in either mode: that run is queued as ever, and takes the answer where the sandbox does not.
		 * `closedSites` (issue #1745) are the sites that were closed to a To do's task (`makeClosedSites`), left out for none.
		 */
		async afterRun({ job, rawJob = job, runId, startedAt, handoff = null, parked = false, verified = false, sessionKey = null, saved = true, waits = false, sessionUntil = null, queue = null, closedSites } = {}) {
			const out = { question: null, opened: null, superseded: [], withdrawn: [], failed: null };
			const asks = askModeOf(job);
			const unsaved = asks === "resume" && saved === false;
			const mode = unsaved || waits ? "fresh" : asks;
			const item = questionItemOf(job);
			if (!item || typeof job.flow !== "string") return out;
			let ask = handoff?.ask ?? null;
			// A resume-mode park from a runner that predates the question file still opens a record, with the contract's
			// defaults, when its line was signed: the console reads every park from the store, never from a later run.
			if (!ask && parked && mode === "resume" && verified) ask = { key: QUESTION_DEFAULT_KEY, cue: QUESTION_DEFAULT_CUE, options: QUESTION_DEFAULT_OPTIONS };
			// Issue #1470: a To do's record is its only trace in either mode, since no comment reports it, so one without words is
			// said as a fresh question's is.
			const todo = isTodo(ask);
			if (parked && (mode === "fresh" || todo) && (!ask || typeof ask.question !== "string")) {
				log("question_unpublished", { reason: handoff?.refused ?? (ask ? "no-question" : "no-handoff") });
				out.failed = "question-state-unavailable";
			} else if (parked && ask) {
				const matched = job.trigger?.matched;
				const continueJob = mode === "fresh" || todo ? (() => { const data = { ...rawJob }; delete data.id; delete data.maxCostMicros; delete data.logins; delete data.planOnly; return data; })() : undefined;
				// Issue #1359: the run the question is asked under, so that no look-alike of its trigger is ever taken for it.
				const run = Number.isSafeInteger(matched?.index) ? await askedUnder({ kind: job.kind, target: job.target, mode, triggerIndex: matched.index, askedRunId: runId, asker: { flow: laneFlowOf(job), matched, askedRunId: runId } }, rawJob) : undefined;
				const published = await store.publish({
					...item,
					...(job.projectId !== undefined ? { projectId: job.projectId } : {}),
					...(job.azure !== undefined ? { azure: job.azure } : {}),
					flow: job.flow, key: ask.key, cue: ask.cue, options: ask.options, mode, runId, at: now(),
					// Issue #1857: not for a run that would wait paused: behind another question nobody can answer it yet, so its sandbox closes (`kept`), and it asks as it ends. Nor for one that
					// keeps its conversation: its own comment asked its person already, and a reply goes to that conversation. A To do has no such comment.
					...(Number.isSafeInteger(startedAt) && !waits && item.kind !== "local" && (mode === "fresh" || todo) ? { startedAt } : {}),
					...(Array.isArray(ask.choices) ? { choices: ask.choices } : {}),
					...(typeof ask.question === "string" ? { text: ask.question } : {}),
					// Issue #1238: the ask's request fields, scrubbed by readQuestionHandoff; absent clears an earlier ask's.
					...(ask.request ? { request: ask.request } : {}),
					...(todo && closedSites !== undefined ? { closedSites } : {}),
					...(ask.questionCommentId !== undefined ? { commentId: ask.questionCommentId } : {}),
					...(Number.isSafeInteger(matched?.index) ? { triggerIndex: matched.index, configDigest: questionConfigDigest({ type: matchedEventType(job), kind: job.kind, flow: job.flow, mode: asks }) } : {}),
					...(Number.isSafeInteger(matched?.index) || unsaved ? { asker: { flow: laneFlowOf(job), ...(Number.isSafeInteger(matched?.index) ? { matched } : {}), ...(run !== undefined ? { run } : {}), ...(unsaved ? { unsaved } : {}) } } : {}),
					...(mode === "resume" ? { sessionKey, host } : {}),
					...(continueJob !== undefined ? { continueJob, ...(queue ? { queue } : {}) } : {}),
					...(todo && mode === "resume" && Number.isSafeInteger(sessionUntil) ? { sessionUntil } : {}),
				});
				if (!published.ok) {
					log("question_publish_failed", { code: published.error ?? published.refused ?? "unknown" });
					out.failed = "question-state-unavailable";
				} else {
					if (item.kind === "local") await Promise.resolve(onAsked({ job, record: published.record })).catch(() => log("question_task_untold", { id: published.record.id }));
					// One that waits behind an answer opens under the generation after it.
					const behind = published.role === "next";
					out.question = { id: published.record.id, generation: behind ? published.generation : published.record.generation, role: "ask", mode, cue: behind ? ask.cue : published.record.cue };
					if (published.role === "opened" || published.role === "reopened") out.opened = published.record;
					// The record is another run's still, whose sandbox may wait on it.
					if (behind || published.role === "kept") out.kept = true;
					out.superseded = published.superseded;
				}
			}
			// Withdrawals count only on a completed run (the caller's branch), only for this item and flow, and only for a
			// question asked before this run started (the store's rule): a run cannot withdraw a later ask.
			for (const key of handoff?.withdraw ?? []) {
				const id = questionId({ ...item, flow: job.flow, key });
				if (!id) continue;
				const done = await store.withdraw({ id, cause: "flow", by: runId, flow: job.flow, startedAt });
				if (done.ok) out.withdrawn.push(id);
				else if (done.error) log("question_withdraw_failed", { code: done.error });
			}
			return out;
		},

		/**
		 * The To do a review leaves for a test only a person can do (issue #1573, review-todo.mjs): `job` the automation's own job on the
		 * item, `runId` the run whose change was reviewed, `entry` its automation as the file has it, `ask` the To do. Whether it stands:
		 * opened now, or open still from a review before. With `main`, an After a merge automation's id (issue #1581), it is that one's question
		 * about how the default branch gets fixed (main-check-fix.mjs), whose comment holds its words, since no run posted them, and `mainSince` when the failure it is about began. The comment is the one it opens with, and none is posted while it stands.
		 */
		async askForReview({ job, runId, entry, ask, at = now(), main = null, mainSince }) {
			const { matched } = job.trigger;
			const published = await store.publish({
				...questionItemOf(job),
				...(job.projectId !== undefined ? { projectId: job.projectId } : {}),
				...(job.azure !== undefined ? { azure: job.azure } : {}),
				flow: job.flow, ...ask, mode: "fresh", runId, at, triggerIndex: matched.index, configDigest: questionConfigDigest({ type: matchedEventType(job), kind: job.kind, flow: job.flow, mode: askModeOf(job) }),
				asker: { flow: laneFlowOf(job), matched, run: askerRunDigest(entry), ...(main === null ? { review: true } : { main, mainSince }) }, continueJob: job,
			});
			if (!published.ok) {
				log("question_publish_failed", { code: published.error ?? published.refused ?? "unknown" });
				return false;
			}
			// Issue #1605: that run is over and asked nothing itself, so what it wrote down of its logins would be gone before a late report goes on from it.
			if (main === null) await keepLogins(runId);
			if (published.role === "opened" || published.role === "reopened") {
				try { onOpened(published.record); } catch { /* telling a person decides nothing here */ }
				const said = main === null ? comment(itemJob(published.record), REVIEW_TODO_COMMENT) : comment(itemJob(published.record), mainAskComment(published.record));
				await Promise.resolve(said).catch(() => {});
			}
			return true;
		},

		/**
		 * What the run being prepared for `job` settles (issue #1568): `{ own, entries }`, `own` the question it takes the answer to,
		 * `{ id, generation }` or null, and `entries` (`settledEntries`) what that answer decided. `taken` is a continuation's record,
		 * whose answer is on it. In resume mode the answer is the reply itself, to the question the saved conversation parked on
		 * (`session.parkedSource`), as `resumed` closes it once the run started; never a To do's, which no reply settles. Never throws: one that could not be read settles nothing.
		 */
		async settles({ job, taken = null, session = null, receivedAt = null } = {}) {
			const none = { own: null, entries: [] };
			const of = (record, answer) => ({ own: { id: record.id, generation: record.generation }, entries: settledEntries(record, answer) });
			try {
				if (taken !== null) return taken.answer ? of(taken, { words: taken.answer.text ?? "", decision: taken.answer.decision ?? null, choice: chosenOf(taken), report: taken.answer.report ?? null, at: taken.answer.at, by: taken.answer.actor?.kind }) : none;
				const source = session?.resume === true && session.parkedSource?.todo !== true ? session.parkedSource : undefined;
				const body = job?.trigger?.comment?.body;
				if (!source || typeof body !== "string") return none;
				const open = await store.openOnItem(job);
				const record = open.ok ? open.records.find((r) => r.mode === "resume" && !isTodo(r) && r.askedRunId === source.runId) : undefined;
				if (record === undefined) return none;
				const reply = readReply(body, { phrase: job.trigger?.matched?.phrase });
				const chosen = listedChoice(record, reply.choice) ? record.choices.find((c) => c.key === reply.choice) : null;
				return of(record, { words: reply.text, decision: record.options === "approve-decline" ? reply.decision : null, choice: chosen, at: Number.isSafeInteger(receivedAt) ? receivedAt : now(), by: approvalActor(job)?.kind });
			} catch {
				log("settled_unread", { reason: "question" });
				return none;
			}
		},

		/**
		 * Issue #1567: whether the run that asked `record`, and waits paused, may go on with its answer: `{ ok: true }` where the
		 * automation that asked is there, on and made of what it was when it asked (`asker.run`, issue #1542); `{ wait: true }` where the
		 * file cannot be read now; else `{ why: "changed" }`. Stricter than the queued run's own check, which runs under the
		 * automation as it is now: this one goes on under what it was started with.
		 */
		async mayWake(record) {
			const asked = record.asker?.run;
			const policy = await policyOf(checkPolicy, record);
			if (policy.newer || policy.unavailable) return { wait: true };
			// Issue #1474: a folder's task has no automation that could have changed: it goes on while it is open and still waits on this.
			if (record.kind === "local") return policy.ok ? { ok: true } : { why: "changed" };
			return policy.ok && policy.entry && asked !== undefined && askerRunDigest(policy.entry) === asked ? { ok: true } : { why: "changed" };
		},

		/**
		 * Issue #1567: the paused run `runId` takes the answer to its own question: null where the queued run has it, or nobody could say, else
		 * `{ goes, undo }`. `goes(job)` is the last word before anything runs with it, `job` the key of its queue job: false where it may not
		 * have been written, and then nothing may run. `undo()` gives the answer back once nothing can run with it any more: false where the store did not answer.
		 */
		async wake({ record, runId }) {
			const continuation = record.answer?.continuation;
			const at = { id: record.id, generation: record.generation, runId };
			const taken = await store.wake(at);
			if (taken.ok !== true) return null;
			const { startedAt } = taken.record.answer;
			return {
				// Issue #1474: the sandbox read it, which a folder's task is told. Told late or never, the question's own state still says it.
				async read() {
					if (record.kind === "local") await onRead({ item: localItemOfRecord(record), record: taken.record }).catch(() => log("question_task_untold", { id: record.id }));
				},
				goes: async (job) => (await store.wake({ ...at, goes: { at: startedAt, job } })).ok === true,
				async undo() {
					const back = await store.wake({ ...at, undo: startedAt, continuation });
					if (back.ok !== true) log("question_wake_kept", { code: back.error ?? back.refused ?? "unknown" });
					return back.error === undefined;
				},
			};
		},

		/** Issue #1567: what that run is told of its answer, for `answerToldText`: `{ question, words }`. */
		told: (record) => ({ question: questionEventBlock(record), words: answerWords(record) }),

		/** In resume mode: the run `runId` resumed the transcript `askedRunId` parked, so that run's question is closed. */
		async resumed({ job, askedRunId, runId } = {}) {
			const open = await store.openOnItem(job);
			if (!open.ok) return { ok: false, closed: [] };
			const closed = [];
			// Issue #1470: never a To do, which only a report settles: this run took a comment, and nobody reported anything.
			for (const record of open.records.filter((r) => r.mode === "resume" && !isTodo(r) && r.askedRunId === askedRunId)) {
				const done = await store.resumed({ id: record.id, askedRunId, runId });
				if (done.ok) closed.push(done.record.id);
			}
			return { ok: true, closed };
		},

		/**
		 * One sweep tick. Expiry posts no comment; an item that merged, closed or is gone closes its question with none; a
		 * trigger that changed withdraws it with the one fixed comment. Item reads: at most QUESTION_CHECKS_PER_TICK, each
		 * question at most once per QUESTION_CHECK_INTERVAL_MS across the fleet (`claimChecks`). An Azure work item is not
		 * read (its closed states are a process template's words); its question waits for expiry.
		 *
		 * AN ANSWERED RECORD (issue #917): its continuation is queued again on the same schedule, under the record's own job
		 * id, which BullMQ keeps once (a no-op while the job waits, runs, or is kept failed; a new job only where it was
		 * lost or never added, since a cancel ends the question before its job goes, issue #1436), so the continuation still
		 * runs at most once: it must claim the record, and only an answered record can be claimed. At `answer.claimBy`
		 * (QUESTION_EXPIRY_MS after the answer) `expire` ends it `unclaimed` with the finished TTL, and a later ask under its
		 * key opens a new question.
		 *
		 * A TO DO A PERSON HOLDS (issue #1470) is open and waits for its day: its expiry lies past that day, and a trigger that
		 * changed meanwhile does not withdraw it, since the thing was ordered all the same; that is judged again once the day
		 * came. Its item closing, merging or going away ends it as any question.
		 */
		async sweep() {
			const counts = { expired: 0, unclaimed: 0, closed: 0, withdrawn: 0, checked: 0, requeued: 0, returned: 0, failures: 0 };
			const due = await store.due(100);
			if (due.ok) {
				for (const id of due.ids) {
					const done = await store.expire(id);
					if (done.ok) {
						if (done.record?.closed?.cause === "unclaimed") counts.unclaimed++;
						else counts.expired++;
					} else if (done.error) counts.failures++;
					else if (done.refused === "question-missing") await store.forget(id);
				}
			} else counts.failures++;
			// Issue #1166: the residents' open index loses what an earlier release ended there, so no dead entry holds a place.
			if (typeof store.pruneResidentOpen === "function") await store.pruneResidentOpen();
			const claimed = await store.claimChecks(QUESTION_CHECKS_PER_TICK);
			if (!claimed.ok) return { ...counts, failures: counts.failures + 1 };
			for (const id of claimed.ids) {
				const got = await store.read(id);
				// Issue #1166: a resident's question, open or answered and not yet delivered, is judged by its entry alone: a
				// changed policy withdraws it (no comment: it is on no item), and nothing is queued or read from a forge.
				if (got.ok && got.record?.mode === QUESTION_PAGE_MODE) {
					const record = got.record;
					if (record.state !== "open" && record.state !== "answered") continue;
					let policy;
					try {
						policy = (await checkResidentPolicy(record)) ?? { unavailable: true };
					} catch {
						policy = { unavailable: true };
					}
					if (policy.refused === "question-policy-changed") {
						const withdrawn = await store.withdraw({ id, cause: "policy" });
						if (withdrawn.ok) counts.withdrawn++;
						else if (withdrawn.error) counts.failures++;
					} else if (policy.ok && record.state === "open") await store.checked(id);
					continue;
				}
				if (got.ok && !got.record && got.newer !== true) await store.forget(id);
				if (!got.ok || !got.record) continue;
				const record = got.record;
				// Issue #1567: an answer the paused run that asked has, or had: the run queued for it asks this itself every few seconds, so here it is for one that is gone.
				if (pauses !== null && askerHas(record)) {
					const left = await settlePaused(record);
					if (left.error !== undefined) counts.failures++;
					if (left.reopened === true || left.back === true) counts.returned++;
					// It read it, so there is nothing left to look at.
					if (left.woken === true) await (record.next === true ? openNext(record) : store.checked(id));
					continue;
				}
				// Issue #1474: a folder task's next run is its folder's host's to make and to give the answer back for; here only its task is asked after.
				if (record.kind === "local" && record.state !== "open") continue;
				// Issue #1857: one that a run which went on with the conversation closed is no answer to give back: that run read the reply itself, and wrote no start.
				if (record.state === "claimed" && record.answer.actor?.kind === "resume") {
					await (record.next === true ? openNext(record) : store.checked(id));
					continue;
				}
				// Issue #1470: an answer taken by a run that ended and never gave it back, since the store did not answer then, or nobody
				// was there to say it: judged by its job, in the store's own step, and never while that job waits or runs.
				if (record.state === "answered" || record.state === "claimed") {
					const given = await putBack({ id, jobId: record.answer.continuation, reason: "container-never-started", settled: true });
					if (given.error) counts.failures++;
					if (given.ok) {
						counts.returned++;
						if (given.say !== null) await Promise.resolve(comment(itemJob(given.record), given.say)).catch(() => {});
					}
					// A container of it did start, so there is nothing left to look at.
					if (given.why === "question-started") await (record.next === true ? openNext(record) : store.checked(id));
					if (given.ok || given.error || record.state === "claimed") continue;
				}
				if (record.state !== "open" && record.state !== "answered") {
					// Issue #1857: it ended with another one behind it, which is opened here whoever ended it: a console tells nobody.
					if (record.next === true) await openNext(record);
					continue;
				}
				const policy = await policyOf(checkPolicy, record);
				if (record.state === "answered") {
					// A file that cannot be read now, or one a newer release wrote, says nothing of the trigger: the next check asks again.
					// Under a trigger that changed the job is queued too: its own pickup withdraws the question and says so, once.
					if (policy.ok !== true && policy.refused !== "question-policy-changed") continue;
					try {
						const queued = await goOn(record, policy.ok && policy.entry ? { entry: policy.entry, index: policy.index } : null);
						if (queued.busy !== true) counts.requeued++;
					} catch {
						counts.failures++;
					}
					continue;
				}
				if (policy.refused === "question-policy-changed" && todoRecordHeld(record, now()) === null) {
					// Of the ask that was judged, and never of a To do a hold landed on meanwhile: the store's own step refuses either.
					const withdrawn = await store.withdraw({ id, cause: "policy", generation: record.generation });
					if (withdrawn.ok) {
						counts.withdrawn++;
						try {
							await comment(itemJob(record), QUESTION_COMMENTS["question-policy-changed"]);
						} catch {
							// the comment never decides anything: the record is already withdrawn
						}
					}
					continue;
				}
				const { state, unasked, unread } = await itemNow(record);
				if (unasked || unread) continue;
				counts.checked++;
				if (ITEM_ENDED.includes(state)) {
					const done = await store.close({ id, cause: state });
					if (done.ok) counts.closed++;
				} else await store.checked(id);
			}
			return counts;
		},
	};
}
