/**
 * One request, answered (issue #1357): everything a person can do about one question or approval that waits, as the open
 * task draws it under the request itself (`tasks.mjs` `taskPanel`), and the rules that say which of a page's requests are
 * checked and read for it. It was the Parked page's own card until Tasks' Needs you (`needs.mjs`) took its address; each
 * answer is still the same action through the same preview and Confirm. The rules every panel keeps are in `../panels.mjs`.
 *
 * WHAT IS DRAWN, in this order (`requestWays`):
 *   1. a run queued or running on its item takes the answer now (`parkedVerdictOf`'s `answeringJobId`): that run, linked;
 *   2. the pending-answer scan could not tell: its sentence, the run page's Chat panel's own;
 *   3. a viewer, or a console that takes no changes: nothing more;
 *   4. a question asked without a saved conversation (#917) is answered on its record, while that was read and is open;
 *   5. any other by the planner's own check (`data.parkedChecks[jobId]`): ok draws the answer in words, or for an approval a
 *      reason for declining and a question back (its Approve, Decline and choices are the item's own buttons); a refusal
 *      draws why, whole, and where it can be answered; a check that could not be read says so and names the run's page.
 *   6. Withdraw, for any question with an open record.
 * A form follows an ok alone: a pull request's question, expired job data or a comment trigger without `run.resume` is
 * refused by the planner whatever the page draws, and a box that refuses after the answer is typed wastes the typing.
 *
 * THE REFUSAL'S SENTENCE IS THE PLANNER'S, whole. Each of `parkedAnswerRefusalOf`'s sentences already says what to do where
 * something can be done ("answer on the forge instead"), so the banner adds no advice of its own beside the forge's link.
 */
import { parkedVerdictOf } from "@edgehero/pi-dispatch/chat-mode";
import { questionSetOf } from "@edgehero/pi-dispatch/question-set";
import { answerFirstText } from "@edgehero/pi-dispatch/approval-first";
import { isTodo } from "@edgehero/pi-dispatch/question-todo";
import { QUESTION_EXPIRY_MS } from "@edgehero/pi-dispatch/question-record";
import { forgeLinkOf } from "../../read-model.mjs";
import { comesFirst } from "../pause-part.mjs";
import { SET_WORDS, setWord } from "../question-set-part.mjs";
import { TODO_WORDS, todoWays, todoWordsOf } from "../todo-part.mjs";
import { FORGE_LABELS, capitalised } from "../../words.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { RUN_ID_RE, canAct, count } from "./common.mjs";
import { approvalEndForm, endWords, endsOf } from "../needs-you.mjs";
import { askHref, hrefTo } from "./overview.mjs";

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

/** The line under a fresh question's answer box (issue #917): what the answer starts. */
export const QUESTION_ANSWER_HINT = "Nothing is sent until you confirm. The answer starts a new run of the flow that asked, with the question and your answer, and is posted on its item as a comment.";
/** The line under a choice question's buttons (issue #1165), in fresh mode and in resume mode. */
export const QUESTION_CHOICE_HINT = "Nothing is sent until you confirm. The choice starts a new run of the flow that asked, with the question and your choice, and is posted on its item as a comment.";
export const PARKED_CHOICE_HINT = "Nothing is sent until you confirm. The run continues its saved conversation with your choice, which is posted on its item as a comment.";
/** The line under the answer box: what happens after the preview. */
export const PARKED_ANSWER_HINT = "Nothing is sent until you confirm. The answer resumes the run as a reply on its issue would, and is posted there as a comment.";
/** Under an approval's buttons: which of them grants something; and the line under its two boxes. */
export const APPROVAL_GRANTS = "Only Approve grants anything: a named choice, a decline or a question back resumes the run and approves nothing.";
export const APPROVAL_WORDS_HINT = "Nothing is sent until you confirm. The run goes on with your reason or your question.";
/** Who holds an approval to what it grants (#649): the worker, for a raise; nobody, for an action outside it. */
export const APPROVAL_ENFORCED = "Worker-enforced: approval permits the declared run cap, subject to deployment and scoped budgets.";
export const APPROVAL_ADVISORY = "Advisory: the worker does not enforce this external action.";

/** A choice question whose choices this page could not read (issue #1165): its buttons are not drawn. */
export const QUESTION_OWN_WORDS = "Answer in your own words";
export const QUESTION_CHOICES_UNREAD = "Its choices could not be read here: reload the page, answer in your own words, or answer on its item with the comment phrase, /choose and a key.";

/** How many times a question was asked (issue #917): a re-ask updates the one question, never adds another. */
export function askedText(n) {
  if (!Number.isSafeInteger(n) || n < 1) return null;
  return n === 1 ? "asked once" : `asked ${count(n)} times`;
}

/** The title over the planner's refusal, where the answer form would be. */
export const PARKED_ELSEWHERE_TITLE = "This question cannot be answered here";

/** Before the link to the run that takes the answer now. */
export const PARKED_ANSWERING = "Being answered by the run queued or running on its target now:";

/** The planner's check of this question could not be read this time. */
export const PARKED_CHECK_UNREAD = "Whether this question can be answered here could not be read; the next refresh checks again.";
/** No planner check was read for this question. */
export const PARKED_CHECK_SKIPPED = "Whether an answer can be built here was not checked on this page; its run page checks, and takes the answer there.";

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
 * A choice question's choices for its buttons (issue #1165): with their labels where the operator's load read them,
 * else by key alone (`choiceKeys`, which the snapshot carries); `[]` where neither is known.
 */
function choicesOf(q, view) {
  const read = view.data?.questionChoices?.choices;
  const labelled = read !== null && typeof read === "object" && Object.hasOwn(read, q.id) && Array.isArray(read[q.id]) ? read[q.id] : null;
  if (labelled !== null && labelled.length > 0) return labelled;
  return Array.isArray(q.choiceKeys) ? q.choiceKeys.filter((key) => typeof key === "string").map((key) => ({ key })) : [];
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

/** How many times the row's session was resumed (the session store's count), or nothing where it is not known here. */
export function chainText(n) {
  if (!Number.isSafeInteger(n) || n < 0) return null;
  if (n === 0) return "not resumed yet";
  return n === 1 ? "resumed once" : `resumed ${count(n)} times`;
}

/**
 * One answer in words: a box, what Preview does, and the line under it. The action takes the names every answer posted.
 * `data-slot-here`: its preview opens right under it, not under the whole request with its details.
 */
function wordsForm({ action, hidden, id, label, placeholder, required = false, rows = 3, submit, kind, icon = null, hint = null, guarded = false }) {
  const control = guarded ? html` data-answerer-control disabled` : null;
  const glyph = icon === null ? null : ui.icon(icon, { size: "sm" });
  return html`<form class="act field" data-action="${action}" autocomplete="off" data-slot-here>${hidden}<label for="${id}">${label}</label>${ui.textarea({ id, name: "text", rows, maxlength: ui.ANSWER_MAX, placeholder, required, describedBy: hint === null ? null : `${id}-hint` })}<div class="ny__acts"><button class="btn btn--sm${kind === null ? "" : ` btn--${kind}`}" type="submit"${control}>${glyph}${submit}</button></div>${hint === null ? null : html`<p class="field__hint" id="${id}-hint">${hint}</p>`}</form>`;
}

/** A question's own words beside its choices (issue #1566), folded: the choices are what pi asked for, and this is always there. */
const ownWordsFold = ({ action, hidden, id, hint, guarded = false }) => html`<details class="wf-fold"><summary>${ui.icon("chev-r", { size: "sm" })}<b>${QUESTION_OWN_WORDS}</b></summary><div class="wf-fold__b">${wordsForm({ action, hidden, id: `${id}-words`, label: "Your answer", placeholder: "Write your answer", required: true, submit: "Preview the answer", kind: null, icon: "comment", hint, guarded })}</div></details>`;

const jobField = (jobId) => html`<input type="hidden" name="jobId" value="${jobId}">`;
const decisionField = (decision) => html`<input type="hidden" name="decision" value="${decision}">`;
const questionFields = (q) => html`<input type="hidden" name="questionId" value="${q.id}"><input type="hidden" name="generation" value="${String(q.generation)}" data-type="int">`;

/** Whether an operator can act on a question's own record now. */
const recordOpen = (q) => q?.state === "open" && ID_RE.test(q.id ?? "") && Number.isSafeInteger(q.generation);

/** Withdraw (issue #917), for any question with an open record: a person says its item no longer needs it. */
const withdrawForm = (q) => ui.actForm({ action: "question-withdraw", hidden: [["questionId", q.id], ["generation", q.generation, "int"]], label: isTodo(q) ? TODO_WORDS.withdraw : "Withdraw the question", kind: ["sm", "ghost"] });

/** A fresh question's answer (issue #917), on its record: approve and decline, a choice each, or words. */
function freshAnswer(q, view, id, solid) {
  const hidden = questionFields(q);
  const answer = solid ? "answer" : null;
  if (q.options === "choice") {
    const choices = choicesOf(q, view);
    const words = ownWordsFold({ action: "question-answer", hidden, id, hint: QUESTION_ANSWER_HINT });
    if (choices.length === 0) return html`<p class="ny__s">${QUESTION_CHOICES_UNREAD}</p>${words}`;
    const kinds = (i) => (solid && i === 0 ? ["sm", "answer"] : ["sm"]);
    return html`<div class="ny__acts" data-slot-here>${choices.map((c, i) => html`<form class="act" data-action="question-answer" autocomplete="off">${hidden}${decisionField("choice")}<input type="hidden" name="choice" value="${c.key}">${ui.btn({ type: "submit", kind: kinds(i), label: typeof c.label === "string" && c.label !== "" ? c.label : c.key })}</form>`)}</div><p class="field__hint">${QUESTION_CHOICE_HINT}</p>${words}`;
  }
  if (q.options === "approve-decline") {
    return html`<div class="ny__acts" data-slot-here><form class="act" data-action="question-answer" autocomplete="off">${hidden}${decisionField("approve")}${ui.btn({ type: "submit", kind: solid ? ["sm", "answer"] : ["sm"], icon: "done", label: "Approve" })}</form></div>${wordsForm({ action: "question-answer", hidden: html`${hidden}${decisionField("decline")}`, id, label: "Reason for declining, if you want to say", placeholder: "Why not?", rows: 2, submit: "Decline", kind: null, hint: QUESTION_ANSWER_HINT })}`;
  }
  return wordsForm({ action: "question-answer", hidden, id, label: "Your answer", placeholder: "Write your answer", required: true, submit: "Preview the answer", kind: answer, icon: "comment", hint: QUESTION_ANSWER_HINT });
}

/**
 * A set of questions beside the board (issue #1566): its form needs a page's width, so this names how many wait and opens the task,
 * whose page has it. Null for any other question, and where its words were not read: those take words here as they did.
 */
function setElsewhere(p, view, solid) {
  const texts = view.data?.requestTexts?.texts;
  const questions = questionSetOf(texts !== null && typeof texts === "object" && Object.hasOwn(texts, p.question?.id ?? "") ? texts[p.question.id]?.request : null);
  const href = questions === null ? null : askHref(view, p);
  return href === null ? null : html`<div class="ny__acts">${ui.btn({ href, kind: solid ? ["sm", "answer"] : ["sm"], icon: "comment", label: questions.length === 1 ? "Answer the question" : `Answer ${setWord(questions)}` })}<span class="ny__after">${SET_WORDS.elsewhere}</span></div>`;
}

/** Why a request cannot be answered here, the planner's sentence whole, and its item on its forge where that has a page. */
function elsewhereHtml(p, refusal, view) {
  const said = refusal.trim();
  const href = typeof p?.target === "string" ? forgeLinkOf(p, view.env ?? {}) : null;
  let link = null;
  try {
    link = typeof href === "string" ? ui.outLink({ href, label: `Answer on ${FORGE_LABELS[p.kind] ?? "its forge"}`, btn: ["sm"] }) : null;
  } catch {
    // A link the kit would not write as a browser reads it back: the sentence alone.
  }
  const mark = ui.mark("fix");
  return html`<h3 class="wf-h4">${PARKED_ELSEWHERE_TITLE}</h3><p class="wf-say">${mark} <span>${capitalised(said)}${/[.!?]$/.test(said) ? "" : "."}</span></p>${link === null ? null : html`<div class="ny__acts">${link}</div>`}`;
}

/** The planner's check of row `p` this load read, or null; by its own key only: a run id may be `__proto__`, which a plain object's lookup would answer with its prototype. */
function checkOfRow(p, view) {
  const checks = view.data?.parkedChecks;
  return checks !== null && typeof checks === "object" && Object.hasOwn(checks, p.jobId) ? checks[p.jobId] : null;
}

/**
 * Every way to answer the request `p` beside its own buttons (see the header), or null where there is none to draw. `id` is
 * the fields' id, unique on the page; `solid` whether its answer may be the solid button; `address` the page's own address with what is put over its query
 * (issue #1470, a To do's form and its day have one).
 */
export function requestWays(p, view, { id, solid = true, address = null } = {}) {
  const q = p?.question ?? null;
  const withdraw = canAct(view) && recordOpen(q) ? html`<div class="ny__acts" data-slot-here>${withdrawForm(q)}</div>` : null;
  // Issue #1470: a To do takes no answer: it is reported, or waits for its day, which an operator reads on a console that takes no change too.
  if (isTodo(q)) return view.role !== "operator" || address === null ? null : html`${todoWays(p, view, todoWordsOf(view, q.id), { id, address, limits: checkOfRow(p, view), solid })}${withdraw}`;
  // Issue #1571: an answer that would start a run beside an approval that comes first is not asked for.
  if (canAct(view) && comesFirst(p, view) !== null) return html`<p class="ny__s">${answerFirstText(comesFirst(p, view))}</p>${withdraw}`;
  if (q?.mode === "fresh") return canAct(view) && recordOpen(q) ? html`${setElsewhere(p, view, solid) ?? freshAnswer(q, view, id, solid)}${withdraw}` : null;
  const v = verdictOf(p);
  if (v.answeringJobId !== null) return html`<p class="ny__s">${PARKED_ANSWERING} <a class="link code" href="${hrefTo(view, "run", { id: v.answeringJobId })}">${v.answeringJobId}</a>.</p>`;
  if (v.mode !== "reply") return html`<p class="ny__s">${v.says}</p>${withdraw}`;
  if (!canAct(view) || !idOk(p)) return null;
  const check = checkOfRow(p, view);
  if (endsOf(check) !== null) return html`<h3 class="wf-h4">${endWords(check).title}</h3><p class="ny__s">${endWords(check).says}</p><div class="ny__acts" data-slot-here>${approvalEndForm(endsOf(check))}</div>`;
  if (typeof check?.refusal === "string") return html`${elsewhereHtml(p, check.refusal, view)}${withdraw}`;
  if (check?.ok !== true) return html`<p class="ny__s">${check?.unreachable ? PARKED_CHECK_UNREAD : PARKED_CHECK_SKIPPED} <a class="link" href="${hrefTo(view, "run", { id: p.jobId })}">Open its run</a></p>${withdraw}`;
  const job = jobField(p.jobId);
  const guarded = Boolean(view.data?.answerer?.rules?.length);
  if (p.reason === "awaiting-approval") {
    const boxes = html`${wordsForm({ action: "parked-answer", hidden: html`${job}${decisionField("decline")}`, id: `${id}-why`, label: "Reason for declining, if you want to say", placeholder: "Why should pi change course?", rows: 2, submit: "Decline with this reason", kind: null })}${wordsForm({ action: "parked-answer", hidden: job, id: `${id}-back`, label: "Your question, if you ask one back", placeholder: "What do you want to know?", required: true, rows: 2, submit: "Ask it", kind: null, icon: "comment", hint: APPROVAL_WORDS_HINT })}`;
    return html`<p class="field__hint">${APPROVAL_GRANTS}</p><details class="wf-fold"><summary>${ui.icon("chev-r", { size: "sm" })}<b>Decline with a reason, or ask a question back</b></summary><div class="wf-fold__b">${boxes}</div></details>`;
  }
  // Issue #1165: a choice question is answered with one of its choices, the item's own buttons, or in the person's own words (issue #1566).
  if (q?.options === "choice" && q.state === "open") return html`${choicesOf(q, view).length === 0 ? html`<p class="ny__s">${QUESTION_CHOICES_UNREAD}</p>` : html`<p class="field__hint">${PARKED_CHOICE_HINT}</p>`}${ownWordsFold({ action: "parked-answer", hidden: job, id, hint: PARKED_ANSWER_HINT, guarded })}${withdraw}`;
  const set = setElsewhere(p, view, solid);
  if (set !== null) return html`${set}${withdraw}`;
  return html`${wordsForm({ action: "parked-answer", hidden: job, id, label: "Your answer, as the reply on the issue", placeholder: "Write your answer", required: true, submit: "Preview the answer", kind: solid ? "answer" : null, icon: "comment", hint: PARKED_ANSWER_HINT, guarded })}${guarded ? html`<noscript><p>Reading and navigation work without JavaScript; sending an answer requires it.</p></noscript>` : null}${withdraw}`;
}

/**
 * Who enforces an approval, where a request's words are read, and how often it was asked and resumed: a small line for every
 * role, of what the item itself does not hold (`held` says it has the words; `moved`, that nothing can decide it any more).
 */
export function requestFacts(p, { held = false, moved = false } = {}) {
  const asked = Number.isSafeInteger(p?.question?.askCount) && p.question.askCount > 1 ? askedText(p.question.askCount) : null;
  const resumed = Number.isSafeInteger(p?.chainCount) && p.chainCount > 0 ? chainText(p.chainCount) : null;
  const said = [asked, resumed].filter((x) => x !== null);
  const gate = p?.reason !== "awaiting-approval" || moved ? null : p.approval?.action === "budget-raise" ? APPROVAL_ENFORCED : APPROVAL_ADVISORY;
  const where = held ? null : p?.question?.mode === "fresh" ? PARKED_FRESH_QUESTION_WHERE : PARKED_QUESTION_WHERE;
  const lines = [gate, questionStateText(p), said.length === 0 ? null : `${capitalised(said.join(", "))}.`, where].filter((x) => x !== null);
  return lines.length === 0 ? null : html`<p class="ny__s">${lines.join(" ")}</p>`;
}
