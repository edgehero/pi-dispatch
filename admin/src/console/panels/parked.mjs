/**
 * What a page reads for the requests it draws, and the sentences said of one whose record or words it could not have: which
 * rows are checked by the planner, whose choices and words are read, and where a question is read whose words no page holds.
 * How a request is drawn and answered is `request.mjs`'s and `needs-calm.mjs`'s (issue #1706).
 */
import { parkedVerdictOf } from "@edgehero/pi-dispatch/chat-mode";
import { isTodo } from "@edgehero/pi-dispatch/question-todo";
import { QUESTION_EXPIRY_MS } from "@edgehero/pi-dispatch/question-record";
import { RUN_ID_RE } from "./common.mjs";

/** A question's fixed life in whole days (issue #917), from the record store's own constant, for every sentence that says it. */
export const QUESTION_EXPIRY_DAYS = Math.round(QUESTION_EXPIRY_MS / 86_400_000);

/**
 * What a question's expiry was counted from, for a sentence that says when it ends: `, 30 days after it was last asked`, or after the
 * day a person holds a To do until. "" where it was counted from neither (issue #1470: a hold taken off, or an answer whose run did
 * not start), so that the day it ends stands alone and nothing false is beside it.
 */
export function expiryFromText(question, asked = "it was last asked") {
  if (question?.todo?.hold) return `, ${QUESTION_EXPIRY_DAYS} days after the day a person gave`;
  const moved = Boolean(question?.returned) || (isTodo(question) && question.expiresAt !== question.askedAt + QUESTION_EXPIRY_MS);
  return moved ? "" : `, ${QUESTION_EXPIRY_DAYS} days after ${asked}`;
}

const ID_RE = /^[a-f0-9]{64}$/;

// ---- the sentences -----------------------------------------------------------------------------------------------------

/** Where a question whose words this page does not hold is read: a request of an older runner, or a read that failed. */
export const PARKED_QUESTION_WHERE = "The question is the run's last message: read it on its issue or pull request, or on its run page while its live transcript is kept (24 hours after the run).";
/** The same for a question a skill asked without a saved conversation (issue #917), whose private copy is on that run's page. */
export const PARKED_FRESH_QUESTION_WHERE = "The question is posted on its issue or pull request; an operator reads the copy the skill handed over on the run page of the run that asked.";

/** What is said of a question whose record this page could not read, or a newer release wrote, for every role. */
export const QUESTION_STATE_UNREAD = Object.freeze({ unreachable: "Its question's state could not be read, so it may be answered already. The next refresh tries again.", unknown: "Its question's state is not known, so it may be answered already.", newer: "Its question was written by a newer release: it is answered from a console of that release." });
/** That sentence for one request, or null where its record was read, or it has none. */
export const questionStateText = (p) => (typeof p?.question?.state === "string" && Object.hasOwn(QUESTION_STATE_UNREAD, p.question.state) ? QUESTION_STATE_UNREAD[p.question.state] : null);

// ---- what a page reads for its requests ------------------------------------------------------------------------------------

/**
 * The most rows the fleet chat's read of every request asks the planner's check for (`parkedAnswerCheckOf`, cached per run
 * for its `PARK_CHECK_CACHE_MS`): each is a read of one job's data and the triggers file. Tasks' Needs you asks for the
 * requests on the page it draws, the same number at most (`needs.mjs` `NEEDS_ROWS`).
 */
export const PARKED_CHECKS_MAX = 20;

/** A parked row's verdict, from its pending-answer scan (`parkedVerdictOf`, the Chat panel's rule). */
export const verdictOf = (p) => parkedVerdictOf(p?.pendingScan);

/** Whether a row's job id is one `/run?id=` and the answer action take. */
const idOk = (p) => typeof p?.jobId === "string" && RUN_ID_RE.test(p.jobId);
const rowsOf = (snapshot, only) => (Array.isArray(snapshot?.parked) ? snapshot.parked : []).filter((p) => only === null || only(p));

/**
 * Issue #1165: the open choice questions among the snapshot's parked rows, by record id, whose choices and labels an
 * operator's load reads (`data.questionChoices`) for the buttons. `only(p)`, where given, names the rows a page draws.
 */
export function parkedChoiceIds(snapshot, only = null) {
  return [...new Set(rowsOf(snapshot, only).filter((p) => p?.question?.options === "choice" && p.question.state === "open" && ID_RE.test(p.question.id ?? "")).map((p) => p.question.id))];
}

/** Issue #1238: the parked approvals among the snapshot's rows, by request id, whose named choices an operator's load reads. */
export function parkedApprovalIds(snapshot, only = null) {
  return [...new Set(rowsOf(snapshot, only).filter((p) => p?.reason === "awaiting-approval" && ID_RE.test(p.approval?.requestId ?? "")).map((p) => p.approval.requestId))];
}

/**
 * Issue #1166: the open always-on automations' questions among the snapshot's parked rows, by record id, whose own words an
 * operator's load reads (`data.questionChoices.words`, the same read as the choices' labels). ONE rule, so the page reads
 * the words for exactly the rows that show them.
 */
export function parkedResidentIds(snapshot, only = null) {
  return [...new Set(rowsOf(snapshot, only).filter((p) => typeof p?.resident === "string" && p.question?.state === "open" && ID_RE.test(p.question.id ?? "")).map((p) => p.question.id))];
}

/**
 * The rows whose planner check a load reads (`data.parkedChecks`): the snapshot's parked rows that could take an answer now
 * (a run id, and `parkedVerdictOf` says reply), in its order. `only` (issue #1357), a set of run ids, names the rows, every
 * one that could take an answer: the ones the page draws, and not the newest parks. Without it, the fleet chat's, the first
 * `PARKED_CHECKS_MAX`.
 */
export function parkedCheckRows(snapshot, only = null) {
  // Issue #917: a fresh-mode question is answered on its record, so the planner's check of a parked run is not asked; nor is a
  // To do's, in either mode (issue #1470).
  const could = rowsOf(snapshot, null).filter((p) => idOk(p) && p?.question?.mode !== "fresh" && !isTodo(p?.question) && verdictOf(p).mode === "reply" && (only === null || only.has(p.jobId)));
  return only === null ? could.slice(0, PARKED_CHECKS_MAX) : could;
}

// ---- one request's answer ------------------------------------------------------------------------------------------------

