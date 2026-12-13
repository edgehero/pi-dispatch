/**
 * The Parked page's panel (issue #737: the ParkedPhone card, and on a wide screen the Parked frame the ApprovalRequest
 * card draws, with its Questions tab alone), split out of `../panels.mjs`, which re-exports what this module exports.
 * The rules every panel keeps (one pure, deterministic renderer per region, every value through `html`, the role and
 * run-text rule, the action controls and the PATHS rule) are stated once, in `../panels.mjs`'s header. Drawn in the
 * Pulse kit's markup: the screen left the legacy layer with this module.
 *
 * ONE PANEL, `p-questions` (`parkedQuestions`): questions and approval requests in one inbox with its count, then a
 * card per parked run nobody has answered, newest first, and beside them how answers work. Approval choices reuse
 * the same audited answer action; their model-written request remains on the forge and in the run transcript.
 *
 * NO QUESTION TEXT (REQ-CONSOLE-SECURITY clause l). The question is the run's last assistant message, which is
 * transcript text, and transcript text is shown only in the run page's transcript section. The parked fold reads run
 * records, and a record holds no free text by construction, so a card has no question to show: it says where the
 * question is read instead (`PARKED_QUESTION_WHERE`), for both roles.
 *
 * EACH CARD'S ANSWER, in this order:
 *   1. a run queued or running on its target takes the answer (`parkedVerdictOf`'s `answeringJobId`): that run, linked;
 *   2. the pending-answer scan could not tell (`parkedVerdictOf`'s sentence, the run page's Chat panel's own): said;
 *   3. a viewer, or a console that takes no changes: nothing more (cards without forms);
 *   4. the planner's own check (`data.parkedChecks[jobId]`, `parkedAnswerCheckOf`'s answer, which the page reads for
 *      the first `PARKED_CHECKS_MAX` rows `parkedCheckRows` names): ok draws the answer form (`ui.answerForm`); a
 *      refusal draws the attention banner (`PARKED_ELSEWHERE_TITLE`) with the planner's sentence; a check that could
 *      not be read, or none read, says so and leaves the answer to the run page, whose Chat panel checks again.
 * The form follows an ok alone: a pull request's park, expired job data or a comment trigger without `run.resume` is
 * refused by the planner whatever the page draws, and a box that refuses after the answer is typed wastes the typing.
 *
 * A RESIDENT'S QUESTION (issue #1166) is a card of its own: the resident asks (its name linked to its page), the cue's
 * fixed words, and where its answer goes. A resident asked it on its living page, so there is no run page to read it on:
 * an operator's card shows the question's own words, escaped, read on this load alone (`parkedResidentIds`, beside the
 * choices' labels), and its answer forms, which post `question-answer` and start nothing; a viewer sees the state, the
 * time and the cue's words, never the resident's. No withdraw form: it goes when the resident takes it off its page.
 *
 * THE BANNER'S SENTENCE IS THE PLANNER'S, whole. Each of `parkedAnswerRefusalOf`'s sentences already says what to do
 * where something can be done ("answer on the forge instead"), and for the trigger's refusals (no comment trigger, a
 * command, no `run.resume`) a reply on the forge would not resume the run either (the receiver's rule), so the banner
 * adds no "answer on the forge" of its own.
 */
import { answererParked } from "./answerer.mjs";
import { parkedVerdictOf } from "@edgehero/pi-dispatch/chat-mode";
import { DEFER_PROJECT_RE } from "@edgehero/pi-dispatch/defer-reasons";
import { forgeLinkOf } from "../../read-model.mjs";
import { capitalised } from "../../words.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { RESIDENT_WORDS_WHOLE, RUN_ID_RE, ageText, canAct, count, residentQuestionHref, residentWordsOf, residentWordsWhole, snapshotMissingText } from "./common.mjs";
import { OVERVIEW_LINKS, questionsNotShown, questionsNotShownText } from "./overview.mjs";
import { QUESTION_EXPIRY_MS } from "@edgehero/pi-dispatch/question-record";

/** A question's fixed life in whole days (issue #917), from the record store's own constant, for every sentence that says it. */
export const QUESTION_EXPIRY_DAYS = Math.round(QUESTION_EXPIRY_MS / 86_400_000);

// ---- the sentences -----------------------------------------------------------------------------------------------------

/** Where a parked run's question is read: never on this page (see the header). */
export const PARKED_QUESTION_WHERE = "The question is the run's last message: read it on its issue or pull request, or on its run page while its live transcript is kept (24 hours after the run).";

/**
 * Where a question a skill asked in fresh mode is read (issue #917): the skill posted it on the item, and the private copy
 * it handed the worker is shown, escaped, to an operator on the run page of the run that asked. Never on this page.
 */
export const PARKED_FRESH_QUESTION_WHERE = "The question is posted on its issue or pull request; an operator reads the copy the skill handed over on the run page of the run that asked.";

/** The line under a fresh question's answer box (issue #917): what the answer starts. */
export const QUESTION_ANSWER_HINT = "Nothing is sent until you confirm. The answer starts a new run of the flow that asked, with the question and your answer, and is posted on its item as a comment.";

/** The line under a choice question's buttons (issue #1165), in fresh mode and in resume mode. */
export const QUESTION_CHOICE_HINT = "Nothing is sent until you confirm. The choice starts a new run of the flow that asked, with the question and your choice, and is posted on its item as a comment.";
export const PARKED_CHOICE_HINT = "Nothing is sent until you confirm. The run continues its saved conversation with your choice, which is posted on its item as a comment.";
/**
 * Issue #1166: where a resident's question is from and where its answer goes, for both roles; and the line under its
 * answer forms, an operator's.
 */
export const RESIDENT_QUESTION_WHERE = "A resident asked this on its living page. Its answer reaches the resident as a file in its read-only /inbox: within seconds while it runs, or when it next starts.";
export const RESIDENT_ANSWER_HINT = "Nothing is sent until you confirm. The answer starts no run and spends nothing.";
/** Before a resident's question's own words, on an operator's card. */
export const RESIDENT_QUESTION_WORDS = "The question as the resident wrote it on its page (an operator's view only):";
/** The words of a resident's question that this load could not read: its forms are still drawn, by its cue's words. */
export const RESIDENT_QUESTION_UNREAD = "Its words could not be read here: reload the page to read them before you answer.";

/** A choice question whose choices this page could not read (issue #1165): its buttons are not drawn. */
export const QUESTION_CHOICES_UNREAD = "Its choices could not be read here: reload the page, or answer on its item with the comment phrase, /choose and a key.";

/** How many times a question was asked (issue #917): a re-ask updates the one question, never adds another. */
export function askedText(n) {
  if (!Number.isSafeInteger(n) || n < 1) return null;
  return n === 1 ? "asked once" : `asked ${count(n)} times`;
}

/** The banner's title over the planner's refusal, where the answer form would be. */
export const PARKED_ELSEWHERE_TITLE = "This question cannot be answered here";

/**
 * How answers work, the side column's card. One sentence true on every console, so it names the console that can take
 * an answer rather than saying "here": a read-only console draws the same card, and no answer can be given from it.
 */
export const PARKED_HOW = `A parked run asked a question and ended; a reply on its issue or merge request resumes it, and an operator can answer it on the Parked page of a console that takes changes. A question a skill asked without a saved conversation starts a new run of its flow once it is answered, and shows here until it is answered, withdrawn, its item closes or merges, or it expires after ${QUESTION_EXPIRY_DAYS} days.`;

/** The empty state: no parked run waits for an answer. */
export const PARKED_EMPTY = "Nothing is parked.";

/** The line under the answer box: what happens after the preview. */
export const PARKED_ANSWER_HINT = "Nothing is sent until you confirm. The answer resumes the run as a reply on its issue would, and is posted there as a comment.";

/** Before the link to the run that takes the answer now. */
export const PARKED_ANSWERING = "Being answered by the run queued or running on its target now:";

/** The planner's check of this question could not be read this time. */
export const PARKED_CHECK_UNREAD = "Whether this question can be answered here could not be read; the next refresh checks again.";

/** No planner check was read for this question (past the page's first `PARKED_CHECKS_MAX`, or no reader for it). */
export const PARKED_CHECK_SKIPPED = "Whether an answer can be built here was not checked on this page; its run page checks, and takes the answer there.";

/** The parked fold that could not be read, with the reader's reason: never an empty inbox. */
export const parkedUnreadText = (reason) => `The parked runs could not be read (${reason}); this is not an empty inbox.`;

// ---- the planner checks the page reads -----------------------------------------------------------------------------------

/**
 * The most rows a Parked page asks the planner's check for (`pages.mjs`, through `parkedAnswerCheckOf`, cached per run
 * for its `PARK_CHECK_CACHE_MS`): each is a read of one job's data and the triggers file, so a page of a hundred parks
 * does not read a hundred jobs a tick. A row past it gets `PARKED_CHECK_SKIPPED` and its run page.
 */
export const PARKED_CHECKS_MAX = 20;

/** A parked row's verdict, from its pending-answer scan (`parkedVerdictOf`, the Chat panel's rule). */
const verdictOf = (p) => parkedVerdictOf(p?.pendingScan);

/** Whether a row's job id is one `/run?id=` and the answer action take. */
const idOk = (p) => typeof p?.jobId === "string" && RUN_ID_RE.test(p.jobId);

/**
 * Issue #1165: the open choice questions among the snapshot's parked rows, by record id, whose choices and labels an
 * operator's load reads (`data.questionChoices`) for the buttons. ONE rule, so the page reads labels for exactly the
 * rows whose card draws buttons.
 */
export function parkedChoiceIds(snapshot) {
  const rows = Array.isArray(snapshot?.parked) ? snapshot.parked : [];
  return [...new Set(rows.filter((p) => p?.question?.options === "choice" && p.question.state === "open" && /^[a-f0-9]{64}$/.test(p.question.id ?? "")).map((p) => p.question.id))];
}

/**
 * Issue #1238: the parked approvals among the snapshot's rows, by request id, whose named choices an operator's load
 * reads (`data.approvalChoices`) for the approval form's buttons. ONE rule, so the page reads choices for exactly the
 * rows whose card draws an approval form.
 */
export function parkedApprovalIds(snapshot) {
  const rows = Array.isArray(snapshot?.parked) ? snapshot.parked : [];
  return [...new Set(rows.filter((p) => p?.reason === "awaiting-approval" && /^[a-f0-9]{64}$/.test(p.approval?.requestId ?? "")).map((p) => p.approval.requestId))];
}

/**
 * Issue #1238: an approval's named choices beside Approve and Decline, `[{ key, label, effect? }]`, as the operator's
 * load read them for `requestId`, or `[]` where it read none (a request without choices, a viewer's load, a failed read).
 * Shared with the run page's approval form.
 */
export function approvalChoicesFor(requestId, view) {
  const read = view.data?.approvalChoices?.choices;
  return typeof requestId === "string" && read !== null && typeof read === "object" && Object.hasOwn(read, requestId) && Array.isArray(read[requestId]) ? read[requestId] : [];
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
 * Issue #1166: the open resident's questions among the snapshot's parked rows, by record id, whose own words an
 * operator's load reads (`data.questionChoices.words`, the same read as the choices' labels). ONE rule, so the page reads
 * the words for exactly the cards that show them.
 */
export function parkedResidentIds(snapshot) {
  const rows = Array.isArray(snapshot?.parked) ? snapshot.parked : [];
  return [...new Set(rows.filter((p) => typeof p?.resident === "string" && p.question?.state === "open" && /^[a-f0-9]{64}$/.test(p.question.id ?? "")).map((p) => p.question.id))];
}

/**
 * The rows whose planner check the page reads (`data.parkedChecks`): the snapshot's parked rows that could take an
 * answer now (a run id, and `parkedVerdictOf` says reply), in its order, at most `PARKED_CHECKS_MAX`. ONE rule, so the
 * page reads a check for exactly the rows whose card asks for one. `only` (issue #1357), a set of run ids, names the rows
 * instead, every one that could take an answer: the board's, which are the cards it draws and not the newest parks.
 */
export function parkedCheckRows(snapshot, only = null) {
  const rows = Array.isArray(snapshot?.parked) ? snapshot.parked : [];
  // Issue #917: a fresh-mode question is answered on its record, so the planner's check of a parked run is not asked.
  const could = rows.filter((p) => idOk(p) && p?.question?.mode !== "fresh" && verdictOf(p).mode === "reply" && (only === null || only.has(p.jobId)));
  return only === null ? could.slice(0, PARKED_CHECKS_MAX) : could;
}

// ---- the panel ---------------------------------------------------------------------------------------------------------

/** A page's link from the caller's page table (`view.pages`, `pages.mjs`' `PAGES`), else the overview's copy of it. */
function hrefTo(view, name, query = null) {
  const pages = view?.pages !== null && typeof view?.pages === "object" ? view.pages : OVERVIEW_LINKS;
  return ui.pageHref(pages, name, query) ?? ui.pageHref(OVERVIEW_LINKS, name, query);
}

/** A project id as the projects file spells one, or null. */
const projectOf = (p) => (typeof p?.project === "string" && DEFER_PROJECT_RE.test(p.project) ? p.project : null);

/**
 * A row's target, linked to its issue on the forge where `forgeLinkOf` builds a link from the deployment's own env
 * (`ui.outLink`, the one shape of a link out of the console), else in the code face; null for a row with none.
 */
function targetOf(p, env) {
  if (typeof p?.target !== "string" || p.target === "") return null;
  const href = forgeLinkOf(p, env ?? {});
  if (typeof href === "string") {
    try {
      return ui.outLink({ href, label: p.target, code: true });
    } catch {
      // A link the kit would not write as a browser reads it back: the target as text instead.
    }
  }
  return html`<span class="code">${p.target}</span>`;
}

/** How many times the row's session was resumed (the session store's count), or nothing where it is not known here. */
function chainText(n) {
  if (!Number.isSafeInteger(n) || n < 0) return null;
  if (n === 0) return "not resumed yet";
  return n === 1 ? "resumed once" : `resumed ${count(n)} times`;
}

/** The meta line's last part: the forge and how often the session was resumed. */
function whereOf(p) {
  const parts = [typeof p?.kind === "string" && p.kind !== "" ? p.kind : null, chainText(p?.chainCount)].filter((x) => x !== null);
  return parts.length > 0 ? parts.join(", ") : null;
}

/**
 * Issue #917: the answer slot of a row that stands for a question record. A fresh one is answered on its record (the
 * question id and the generation drawn); either mode may be withdrawn by an operator while it is open. Nothing for a
 * viewer or a console that takes no changes, and nothing while its record could not be read.
 */
function questionAnswerOf(p, i, view) {
  const q = p.question;
  if (!canAct(view) || q?.state !== "open" || !/^[a-f0-9]{64}$/.test(q.id ?? "") || !Number.isSafeInteger(q.generation)) return null;
  const withdraw = ui.questionWithdrawForm({ questionId: q.id, generation: q.generation });
  if (q.mode !== "fresh") return withdraw;
  if (q.options === "choice") {
    const choices = choicesOf(q, view);
    if (choices.length === 0) return html`<p class="muted">${QUESTION_CHOICES_UNREAD}</p>${withdraw}`;
    return html`${ui.questionAnswerForms({ questionId: q.id, generation: q.generation, options: q.options, choices, id: `question-${i + 1}`, hint: QUESTION_CHOICE_HINT })}${withdraw}`;
  }
  return html`${ui.questionAnswerForms({ questionId: q.id, generation: q.generation, options: q.options, id: `question-${i + 1}`, hint: QUESTION_ANSWER_HINT })}${withdraw}`;
}

/** Issue #1166: the words this load read of a resident's question, an operator's, or null. */
function wordsOf(p, view) {
  const id = p?.question?.id ?? "";
  const read = view.data?.questionChoices?.words;
  return typeof p?.resident === "string" && canAct(view) && read !== null && typeof read === "object" && Object.hasOwn(read, id) ? read[id] : null;
}

/**
 * Issue #1166: a resident's question's card body: its cue's words, where it is from, and for an operator its own words,
 * escaped, where this load read them: whole while the panel's budget lasts (`wholeWords`, the ids `parkedQuestions`
 * drew whole), else cut at `RESIDENT_WORDS_SHOWN` with a link to read them whole on its page.
 */
function residentBodyOf(p, view) {
  const q = p.question;
  const words = wordsOf(p, view);
  const shown = residentWordsOf(words?.text, { whole: view.wholeWords?.has(q?.id) === true });
  const whole = shown.cut ? html` <a class="link" href="${residentQuestionHref(p.resident, q.id)}">${RESIDENT_WORDS_WHOLE}</a>` : null;
  // Quoted inside the card's own tinted body, which already sets it apart: no style of its own.
  const text = typeof words?.text === "string" ? html`<p class="card__sub">${RESIDENT_QUESTION_WORDS}</p><blockquote><p>${shown.text}${whole}</p></blockquote>` : canAct(view) && q?.state === "open" ? html`<p class="muted">${RESIDENT_QUESTION_UNREAD}</p>` : null;
  return html`${questionLineOf(p)}${text}<p>${RESIDENT_QUESTION_WHERE}</p>`;
}

/**
 * Issue #1166: a resident's question's answer slot: its forms (approve or decline, a choice, or text), posting
 * `question-answer`, which starts nothing; no withdraw. Nothing for a viewer, a console that takes no changes, or a
 * record that could not be read.
 */
function residentAnswerOf(p, i, view) {
  const q = p.question;
  if (!canAct(view) || q?.state !== "open" || !/^[a-f0-9]{64}$/.test(q.id ?? "") || !Number.isSafeInteger(q.generation)) return null;
  if (q.options === "choice") {
    const choices = choicesOf(q, view);
    if (choices.length === 0) return html`<p class="muted">${QUESTION_CHOICES_UNREAD}</p>`;
    return ui.questionAnswerForms({ questionId: q.id, generation: q.generation, options: q.options, choices, id: `question-${i + 1}`, hint: RESIDENT_ANSWER_HINT });
  }
  return ui.questionAnswerForms({ questionId: q.id, generation: q.generation, options: q.options, id: `question-${i + 1}`, hint: RESIDENT_ANSWER_HINT });
}

/** Issue #1166: a resident's question as its card: the resident asks, linked to its page. */
function residentCardOf(p, i, view) {
  return ui.questionCard({
    jobId: p.resident,
    runHref: hrefTo(view, "resident", { name: p.resident }),
    waited: Number.isFinite(p?.ageMs) && p.ageMs >= 0 ? ageText(p.ageMs) : null,
    where: "resident",
    body: residentBodyOf(p, view),
    answer: residentAnswerOf(p, i, view),
  });
}

/** A row's question line (issue #917): its cue's fixed words, how often it was asked, or the state its record is in. */
function questionLineOf(p) {
  const q = p.question;
  if (!q) return null;
  const said = q.state === "unreachable" ? "its question's state could not be read" : q.state === "unknown" ? "its question's state is not known" : q.state === "newer" ? "its question was written by a newer release" : askedText(q.askCount);
  return html`<p><b>${q.cueWords ?? "Awaiting input"}</b>${said ? html`, ${said}` : null}.</p>`;
}

/** A card's answer slot (see the header's order), or null. */
function answerOf(p, i, view) {
  if (p?.question?.mode === "fresh") return questionAnswerOf(p, i, view);
  const v = verdictOf(p);
  if (v.answeringJobId !== null) {
    const href = hrefTo(view, "run", { id: v.answeringJobId });
    return html`<p class="muted">${PARKED_ANSWERING} ${href === null ? html`<span class="code">${v.answeringJobId}</span>` : html`<a class="link code" href="${href}">${v.answeringJobId}</a>`}.</p>`;
  }
  if (v.mode !== "reply") return html`<p class="muted">${v.says}</p>`;
  if (!canAct(view) || !idOk(p)) return null;
  // Its own key only: a run id may be `__proto__`, which a plain object's lookup would answer with its prototype.
  const checks = view.data?.parkedChecks;
  const check = checks !== null && typeof checks === "object" && Object.hasOwn(checks, p.jobId) ? checks[p.jobId] : null;
  // Issue #1165: a parked run whose question is a choice question is answered with one of its choices.
  if (check?.ok === true && p.reason !== "awaiting-approval" && p.question?.options === "choice" && p.question.state === "open") {
    const choices = choicesOf(p.question, view);
    return choices.length === 0 ? html`<p class="muted">${QUESTION_CHOICES_UNREAD}</p>` : ui.parkedChoiceForms({ jobId: p.jobId, choices, id: `choice-${i + 1}`, hint: PARKED_CHOICE_HINT });
  }
  if (check?.ok === true) return p.reason === "awaiting-approval" ? ui.approvalForms({ jobId: p.jobId, id: `approval-${i + 1}`, choices: approvalChoicesFor(p.approval?.requestId, view) }) : ui.answerForm({ jobId: p.jobId, id: `answer-${i + 1}`, hint: PARKED_ANSWER_HINT, guarded: Boolean(view.data?.answerer?.rules?.length), runHref: hrefTo(view, "run", { id: p.jobId }) });
  if (typeof check?.refusal === "string") {
    const said = check.refusal.trim();
    return ui.banner({ status: "attention", title: PARKED_ELSEWHERE_TITLE, body: `${capitalised(said)}${/[.!?]$/.test(said) ? "" : "."}` });
  }
  return html`<p class="muted">${check?.unreachable ? PARKED_CHECK_UNREAD : PARKED_CHECK_SKIPPED}</p>`;
}

/** One parked row as its card (`ui.questionCard`). */
function cardOf(p, i, view) {
  if (typeof p?.resident === "string") return residentCardOf(p, i, view);
  const jobId = typeof p?.jobId === "string" && p.jobId !== "" ? p.jobId : "-";
  return ui.questionCard({
    jobId,
    runHref: idOk(p) ? hrefTo(view, "run", { id: p.jobId }) : null,
    waited: Number.isFinite(p?.ageMs) && p.ageMs >= 0 ? ageText(p.ageMs) : null,
    project: projectOf(p),
    target: targetOf(p, view.env),
    where: whereOf(p),
    body: p.reason === "awaiting-approval" ? html`<p>Awaiting approval for <span class="code">${p.approval?.action ?? "unknown action"}</span>.</p><p>${p.approval?.action === "budget-raise" ? "Worker-enforced: approval permits the declared run cap, subject to deployment and scoped budgets." : "Advisory: the worker does not enforce this external action."}</p><p>${PARKED_QUESTION_WHERE}</p>` : p.question ? html`${questionLineOf(p)}<p>${p.question.mode === "fresh" ? PARKED_FRESH_QUESTION_WHERE : PARKED_QUESTION_WHERE}</p>` : PARKED_QUESTION_WHERE,
    answer: p?.question && p.question.mode !== "fresh" ? html`${answerOf(p, i, view) ?? ""}${questionAnswerOf(p, i, view) ?? ""}` : answerOf(p, i, view),
  });
}

/**
 * `p-questions`: the Questions tab, the cards (or the fold's unread sentence, the snapshot's, or the empty state) in the
 * main column, and how answers work in the side one. A count is drawn on the tab only where the list was read whole.
 */
export function parkedQuestions(view) {
  const prepared = answererParked(view, { manualAnswer: (row, i) => answerOf(row, i, view) });
  if (prepared !== null) return prepared;
  const s = view?.data?.snapshot ?? null;
  const unread = s === null ? snapshotMissingText(view) : typeof s.parkedUnreachable === "string" && s.parkedUnreachable !== "" ? parkedUnreadText(s.parkedUnreachable) : null;
  const rows = s !== null && unread === null && Array.isArray(s.parked) ? s.parked : [];
  const approvals = rows.filter((p) => p.reason === "awaiting-approval").length;
  // Issue #917: the open questions the read did not reach are counted aloud, never cut silently.
  const more = unread === null ? questionsNotShown(s) : 0;
  // Issue #1166: which residents' questions' words this panel draws whole, in its own order, within its budget.
  const picked = residentWordsWhole(rows.map((p) => wordsOf(p, view)?.text ?? null));
  view = { ...view, wholeWords: new Set(rows.filter((_, i) => picked.has(i)).map((p) => p.question?.id)) };
  const tabs = ui.tabs([{ label: approvals > 0 ? "Questions and approvals" : "Questions", count: unread === null ? rows.length + more : null, href: hrefTo(view, "parked"), current: true }], { label: "Parked" });
  const main = unread !== null
    ? ui.banner({ status: "attention", title: unread })
    : rows.length === 0 && more === 0
      ? ui.card({ body: ui.empty({ status: "ok", icon: "done", title: PARKED_EMPTY }) })
      : html`${rows.map((p, i) => cardOf(p, i, view))}${more > 0 ? ui.banner({ status: "attention", sm: true, title: questionsNotShownText(more) }) : null}`;
  const how = ui.card({ title: "How answers work", body: html`<p class="muted">${PARKED_HOW}</p>` });
  return html`${tabs}<div class="cols"><div class="stack">${main}</div><div class="stack">${how}</div></div>`;
}
