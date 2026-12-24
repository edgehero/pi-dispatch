import { localShort } from "@edgehero/pi-dispatch/local-item";
import { answererRun, offeredAnswerDraft } from "./answerer.mjs";
import { questionStateForRun } from "@edgehero/pi-dispatch/question-record";
import { isTodo, todoHeld } from "@edgehero/pi-dispatch/question-todo";
import { QUESTION_TODO_CUE } from "@edgehero/pi-dispatch/question-contract";
import { recordAnswered } from "../needs-you.mjs";
import { returnedHtml, todoDayText, todoReportedHtml, todoStandsText } from "../todo-part.mjs";
import { FORGE_JOB_RETENTION_DAYS } from "@edgehero/pi-dispatch/retention";
import { stateLine } from "./loaded-parts.mjs";
/**
 * The run page's parts that a person acts through (chat, inbox, question, re-run and fork) and its task's work and review, for a
 * run in any state. What only a run that has not ended draws is `run-live.mjs`'s, what only an ended one does `run-ended.mjs`'s
 * (issue #1360). Split out of `../panels.mjs` (issue #737), which re-exports what this module exports. The rules every panel keeps (one pure,
 * deterministic renderer per region, every value through `html`, the role and run-text rule, the action controls and
 * the PATHS rule) are stated once, in `../panels.mjs`'s header.
 */

import { FORK_THINKING_LEVELS } from "../../run-fork.mjs";
import { forkArchiveFact } from "@edgehero/pi-dispatch/fork-job";
import { WORK_LOOK_WORDS, WORK_NEWER, WORK_RUNS_HEADING, WORK_SUB, WORK_TITLE, WORK_UNREAD, workChecksText, workLookState, workMergeText, workPullRequestText, workReviewText, workItemOfRun, workRunText, workSpentTail } from "../../work-view.mjs";
import { QUESTION_EXPIRY_DAYS } from "./parked.mjs";
import { hrefTo } from "./overview.mjs";
import { requestFull, requestOfRun } from "./request.mjs";
import { capitalised } from "../../words.mjs";
import { rerunRefusalOf } from "../../job-actions.mjs";
import { isForgeKind } from "@edgehero/pi-dispatch/forges";
import { cronRunOf, isSchedulerJobId } from "@edgehero/pi-dispatch/bullmq-internals";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { REVIEW_WORDS, findingsCount, foundBody, rejectionWent, reviewOfAutomation, verdictMark, verdictOf, verdictWord } from "../review-part.mjs";
import { VERDICT_REASON_WORDS } from "../../work-view.mjs";
import { STEER_MAX_MESSAGES, STEER_TOTAL_MAX_BYTES } from "@edgehero/pi-dispatch/steer-inbox";
import { lineUnread, cell, clockHtml, timeHtml, moneyHtml, count, RUN_ID_RE, runLink, targetLink, canAct, actForm, area } from "./common.mjs";
import { hrefOf } from "../addresses.mjs";
import { END_WORDS } from "../task-end-part.mjs";
import { followUpAsksEnd } from "../../follow-up-words.mjs";
import { titled, facts, recordOf, command, refusedBeforeStart, TRANSCRIPT_UNREAD_TEXT, startedNowHtml, runEnded, workPull } from "./run-parts.mjs";
import { terminalChat } from "./run-ended.mjs";
import { forkRefusalWords, ownTaskLink, ownTaskOf } from "./run-live.mjs";
export { refusedBeforeStart, runEnded, TRANSCRIPT_UNREAD_TEXT, startedNowHtml, REASON_FIXES, queuedText } from "./run-parts.mjs";
export { roleChoiceText, capChargeMicros, notionalRows, floorCountText, settlementText, runCostPanel, runResources, runSession, roadmapUpdateText, childSearchText, runChain, skillsUsedRow, runSecrets, mainCredentialText, runModels, ARTIFACT_STATES, artifactHref, runArtifacts, runNoLimit, runLoaded, runCould, runDid, runEndedActs, runEndedCrumbs, runEndedOutcome, runEndedProps, runEndedTitle } from "./run-ended.mjs";

// ---- run inbox (issue #646) ------------------------------------------------------------------------------------------

/** Why an active, steer-armed job's run takes no message: the open key cannot tell these apart, so all are named. */
export const INBOX_NOT_OPEN = "The run is not accepting messages: it has not started its loop yet, it has finished, or its venue cannot deliver (bind mounts, an exit key and an image with the steer capability).";

const MODE_WORD = Object.freeze({ steer: "steer", followUp: "follow-up" });
/** A message id as the inbox mints it (INT-STEER-INBOX-CONTRACT): only such an id gets a withdraw button. */
const MESSAGE_ID_RE = /^[0-9a-f]{32}$/;

/**
 * The run page's "Inbox" panel (issue #646, REQ-STEER-RUNNING-JOB): the messages sent into a steer-armed job, as
 * `readJobInbox` reads them, WITHOUT TEXT for every role (id, mode, source, state, time, size): the text is the
 * sender's words for one run, and a list is no place for them (the audit row keeps only their sha256 too). A job that
 * is not steer-armed, or not found, draws nothing at all (its empty section is hidden by the stylesheet's
 * `section[data-panel]:empty`), so every other run page reads as it did.
 *
 * The controls (`canAct`: an operator on a console that is not read-only): one form to steer and one to send a
 * follow-up, drawn only while the job is ACTIVE and its run takes messages (`open`), and a Withdraw button on each
 * message still `queued` (withdrawn for certain) or `written` (best effort; the preview says which). A viewer sees the
 * list and the run's status, never a control, which is the parked answer form's and the cancel button's rule. The page
 * is live, so a message's state moves from queued to written to delivered without a reload; a form being typed into is
 * not swapped (the script's `inUse`).
 */
export function runInbox(view) {
  const box = view.data?.inbox ?? null;
  if (box === null || typeof box !== "object" || box.invalid || box.found === false || (box.found === true && box.steer !== true)) return html``;
  const title = "Inbox";
  if (box.unreachable) return titled(title, html`<p class="warn">The run's inbox could not be read (is Valkey reachable?).</p>`);
  const jobId = view.query?.id;
  // Review F4: a job that is not active whose run goes on as a recovery job (`continuesAs`, same run, same inbox): the
  // forms stay, since the planner sends through the active job, and the panel names that job with a link.
  const next = typeof box.continuesAs === "string" && RUN_ID_RE.test(box.continuesAs) ? box.continuesAs : null;
  const running = box.state === "active" || next !== null;
  const takes = running && box.open === true;
  const status = takes
    ? "The run takes messages. A steer reaches the agent after its current tool calls, before its next model call; a follow-up once the agent would otherwise stop. Either one spends from the run's existing reservation."
    : running
      ? box.open === null
        ? "Whether the run takes messages could not be read."
        : INBOX_NOT_OPEN
      : `The job is ${cell(box.state)}, not running, so it takes no message; its inbox is kept for an hour after its run.`;
  const act = canAct(view) && typeof jobId === "string" && RUN_ID_RE.test(jobId);
  const withdraw = (e) => {
    if (!act) return null;
    if ((e.state !== "queued" && e.state !== "written") || typeof e.id !== "string" || !MESSAGE_ID_RE.test(e.id)) return null;
    return actForm("steer-withdraw", { hidden: [["jobId", jobId], ["id", e.id]], label: "Withdraw" });
  };
  const entries = Array.isArray(box.entries) ? box.entries : null;
  const list =
    entries === null
      ? html`<p class="warn">The messages could not be read this time; the next refresh tries again.</p>`
      : entries.length === 0
        ? html`<p class="note">No message has been sent to this run.</p>`
        : html`<ul class="rows">${entries.map((e) => ui.rowPill({
            icon: e.state === "delivered" ? "done" : "clock",
            items: [html`<span class="run-inbox"><strong>${cell(MODE_WORD[e.mode])}</strong> <span class="muted">${cell(e.source)}, ${e.bytes === 1 ? "1 byte" : `${count(e.bytes)} bytes`}</span><br><span class="run-at">${Number.isSafeInteger(e.at) ? timeHtml(e.at) : "-"}</span> <span class="code">${cell(e.id)}</span></span>`],
            end: ui.chip(e.state, { icon: e.state === "delivered" ? "done" : e.state === "withdrawn" ? "cancel" : "clock" }),
            action: withdraw(e),
          }))}</ul>`;
  // Issue #647: when the Chat panel draws the message forms (a live run an operator can steer), they are drawn THERE and
  // not here, so the page holds one steer form per mode, never two copies of the same action.
  const forms = act && takes && !chatDrawsSteer(view) ? steerForms(jobId) : null;
  const cont = next !== null ? html`<p class="note">This job is ${cell(box.state)}; its run continues as ${runLink(next)}, and a message sent here goes to that job.</p>` : null;
  return titled(title, html`${cont}<p class="note">${status}</p>${entries ? ui.meter({ value: entries.length, max: STEER_MAX_MESSAGES, label: "Messages" }) : null}${entries ? ui.meter({ value: entries.reduce((n, e) => n + (e.bytes ?? 0), 0), max: STEER_TOTAL_MAX_BYTES, label: "Bytes" }) : null}${entries?.some((e) => e.state === "late") ? html`<p>Late: the run ended before the message arrived, so the agent never saw it.</p>` : null}${list}${forms}<p class="note">A message's text is never listed: the run reads it, and the audit log keeps its sha256.</p>`);
}

// ---- run chat (issue #647) -------------------------------------------------------------------------------------------

/** What each run state is called in the Chat panel's status line (`RUN_STATES`, chat-mode.mjs). */
const CHAT_STATE_WORD = Object.freeze({ active: "running", queued: "queued", parked: "parked, waiting for an answer", answered: "answered by a later run", finished: "finished", unknown: "unknown" });
/** The parked word of a run that asked for a To do (issue #1470), which no answer settles. */
const CHAT_TODO_WORD = "parked, waiting for a person to do something";

/**
 * Issue #1292 (the owner's decision, 2026-12-07): the line that says an answer was the person's, given through the fleet
 * chat (`chat:answered:*`, which the console keeps when an answer card is confirmed), or null. An operator's page alone
 * reads it (`chatAnsweredRead`), as only an operator answers.
 */
export const CHAT_ANSWERED_WORDS = "through the fleet chat";
/**
 * Whether `given` (`chat:answered:*`) is this run's answer now: a parked run's, where the run that takes or took its answer
 * (`chat.answeringJobId`, else `chat.newer.jobId`) is the job the confirm queued; a question's, where its record is answered
 * at the generation the card answered, by that answer's decision id. Anything else (asked again since, answered in Needs you
 * or the forge after, a read that could not say) draws no line.
 */
export function chatAnsweredNow(given, { chat = null, question = null } = {}) {
  if (given === null || typeof given !== "object" || !Array.isArray(given.decisions)) return false;
  if (question !== null) return Boolean(question.answer) && ["answered", "claimed"].includes(question.state) && Number.isSafeInteger(given.generation) && question.generation === given.generation && typeof question.answer.decisionId === "string" && given.decisions.includes(question.answer.decisionId);
  const took = typeof chat?.answeringJobId === "string" ? chat.answeringJobId : typeof chat?.newer?.jobId === "string" ? chat.newer.jobId : null;
  return took !== null && given.decisions.includes(took);
}
function chatAnsweredLine(view, given, which) {
  // An operator's alone (issue #1292, the review): a live page's shared load reads it for its operator, and a viewer
  // drawn from that load reads no person's name.
  if (view?.role !== "operator") return null;
  if (given === null || typeof given !== "object" || typeof given.by !== "string" || !Number.isFinite(given.at)) return null;
  if (!chatAnsweredNow(given, which === "question" ? { question: view.data?.question?.question ?? null } : { chat: view.data?.chat ?? null })) return null;
  return html`<p class="note">Answered by <b>${given.by}</b> ${CHAT_ANSWERED_WORDS}, ${clockHtml(given.at)}: the fleet chat drafted it, and ${given.by} confirmed it on its card.</p>`;
}

/** The Chat panel's line for a run that cannot chat because another job holds it: a link to that job, or null. */
function chatHeldBy(chat) {
  if (typeof chat.answeringJobId === "string" && RUN_ID_RE.test(chat.answeringJobId)) return html`<p class="note">The run taking the answer is ${runLink(chat.answeringJobId)}.</p>`;
  if (typeof chat.queuedJobId === "string" && RUN_ID_RE.test(chat.queuedJobId)) return html`<p class="note">The queued recovery job is ${runLink(chat.queuedJobId)}.</p>`;
  return null;
}

/**
 * The run page's "Chat" panel (issue #647, REQ-TERMINAL-CHAT): the chat this run can have now (`data.chat`, from
 * `chatModeOf` through `run-api.mjs`'s `chatFactsOf`, the rule `/api/run` and `pi-dispatch chat` share), composed of what
 * the console already has, never a second copy of an action:
 *
 *   - live: the live transcript section below (issue #643, an operator's) and the steer and follow-up forms, which move
 *     here from the Inbox panel while this panel shows them (`chatDrawsSteer`);
 *   - reply: the whole request this run waits on with every way to answer it (`runRequestHtml`, issue #1239), the very part
 *     its task's own page draws;
 *   - fork: the exact `pi-dispatch chat <id>` command to fork the run's session on a host that holds the session store
 *     (shown to copy, never run, like the sandbox command), or why its session cannot be found from the record.
 *
 * A VIEWER SEES STATUS ONLY (REQ-CONSOLE-SECURITY clause l): the state, the mode and a refusal's sentence, never a form
 * or a command; a read-only console draws no form for anyone. Nothing here is free text: the state words are this
 * module's, `says` is one of `chatModeOf`'s fixed sentences, and the id is charset-checked. A page whose fleet has no
 * job-state reader draws nothing (the empty section is hidden), so an older reader's page reads as it did.
 */
export function runChat(view) {
  const chat = view.data?.chat ?? null;
  if (chat === null || typeof chat !== "object") return html``;
  // Issue #710: nothing to chat with in a run refused before it started; and a job with no record that is itself queued,
  // or that nothing knows, is the outcome banner's to say, once. Every other state keeps its sentence.
  const record = view.data?.run?.record ?? null;
  if (refusedBeforeStart(record)) return html``;

  const title = "Chat";
  if (record?.purpose === "answer-draft") return titled(title, html`<p>This draft helper takes no replies. Review and send the answer from the parked source run ${runLink(record.answerDraft?.sourceRunId)}.</p>`);
  if (chat.unreachable) return titled(title, html`<p class="warn">The queue could not be read (is Valkey reachable?), so whether this run can chat is unknown. The next refresh tries again.</p>`);
  const jobId = typeof view.query?.id === "string" && RUN_ID_RE.test(view.query.id) ? view.query.id : null;
  const answering = chat.state === "answered" && typeof chat.answeringJobId === "string";
  const status = html`<p>This run is ${answering ? "being answered" : chat.state === "parked" && record?.question?.cue === QUESTION_TODO_CUE ? CHAT_TODO_WORD : Object.hasOwn(CHAT_STATE_WORD, chat.state) ? CHAT_STATE_WORD[chat.state] : "unknown"}.</p>${chatAnsweredLine(view, view.data?.chatAnswered?.run, "run")}`;
  if (!record && view.data?.run?.missing !== true && chat.state === "unknown") return titled(title, html`<p>The run's chat state is unknown while its record could not be read.</p>`);
  // Issue #1239: what it waits for is on its page for every role, a viewer's without a word of it.
  // Issue #1470: a To do of either mode is drawn whole where its question is (`runQuestion`), which says it where its record
  // could not be read too, and no chat answers it.
  if (chat.mode === "reply" && record?.question?.cue === QUESTION_TODO_CUE) return html``;
  if (view.role !== "operator" && chat.mode === "reply" && requestOfRun(view.data) !== null) return runRequestHtml(view, requestOfRun(view.data));
  if (view.role !== "operator") return titled(title, html`${status}<p class="note">Chat is for operators; a viewer sees the run's status only.</p>`);
  if (chat.mode !== "live" && chat.mode !== "reply" && chat.mode !== "fork") return titled(title, html`${status}<p class="note">${typeof chat.says === "string" ? chat.says : "This run has no chat."}</p>${chatHeldBy(chat)}`);
  if (jobId === null) return titled(title, html`${status}<p class="note">Chat is for operators; a viewer sees the run's status only.</p>`);
  const terminal = (id) => command(id, record?.host);
  const readOnly = view.readOnly ? html`<p class="note">This console is read-only, so it sends nothing.</p>` : null;
  if (chat.mode === "live") {
    const active = typeof chat.activeJobId === "string" && RUN_ID_RE.test(chat.activeJobId) ? chat.activeJobId : jobId;
    const via = active !== jobId ? html`<p class="note">The run goes on as ${runLink(active)}; its transcript is on that job's page, and a message sent here reaches it.</p>` : html`<p class="note">Its live transcript is <a href="#transcript">below</a>.</p>`;
    const box = view.data?.inbox ?? null;
    // An inbox that could not be read says so: "not steer-armed" about a run whose inbox was never read would be a guess.
    const boxRead = box !== null && typeof box === "object" && !box.unreachable && !box.invalid;
    const armed = boxRead && box.found === true && box.steer === true;
    const send = chatDrawsSteer(view)
      ? steerForms(jobId)
      : canAct(view)
        ? !boxRead
          ? html`<p class="warn">The run's inbox could not be read (is Valkey reachable?), so whether it takes a message is unknown. The next refresh tries again.</p>`
          : html`<p class="note">${!armed ? "This run is not steer-armed (its trigger sets no run.steer), so it takes no message; watch it instead." : "The run takes no message right now; the Inbox panel says why."}</p>`
        : null;
    return titled(title, html`${status}${via}${send}${readOnly}`);
  }
  if (chat.mode === "reply") {
    const request = requestOfRun(view.data);
    return request === null ? titled(title, html`${status}<p class="note">What it waits for could not be read here. Reload the page, or answer on its issue.</p>`) : runRequestHtml(view, request);
  }
  const fork = terminalChat(view, chat, record, jobId);
  return titled(title, html`${status}${fork.why !== null ? html`<p class="note">${fork.why}</p>` : fork.body}`);
}

/**
 * The request a run waits on, whole on its own page (issue #1239), as its task's page draws it and in the same order; its
 * task is a press away, and so is each thing only that page holds (a draft opened in the answer). Where its words were not
 * kept, the last assistant entry of its transcript stands in (`data-run-question`, `script.mjs`).
 */
function runRequestHtml(view, p) {
  const item = workItemOfRun(p);
  const task = item === null ? null : hrefTo(view, "task", { item });
  const run = (view.data?.work?.record?.runs ?? []).find((r) => r.runId === p.jobId) ?? null;
  const record = view.data?.run?.record ?? {};
  const asked = [typeof record.flow === "string" ? `flow ${record.flow}` : null, typeof record.host === "string" && record.host !== "" ? `on ${record.host}` : null].filter((x) => x !== null).join(" ");
  const id = p.approval?.requestId ?? p.question?.id ?? null;
  // Its words and choices are the request's read, and where that has none the ones this page reads of the question or the
  // approval itself: an operator's either way.
  const read = view.data?.requestTexts ?? null;
  const own = read?.texts?.[id] ?? (typeof p.question?.text === "string" ? { text: p.question.text, ...(p.question.todoWords ? { todo: p.question.todoWords } : {}) } : Array.isArray(view.data?.approvalChoices?.choices?.[id]) ? { request: { choices: view.data.approvalChoices.choices[id] } } : null);
  const labels = view.data?.questionChoices ?? (Array.isArray(p.question?.choices) ? { choices: { [id]: p.question.choices } } : null);
  const data = { ...view.data, parkedChecks: { [p.jobId]: (isTodo(p.question) ? view.data?.todoCheck : view.data?.chatAnswer) ?? null }, requestTexts: id === null || own === null ? read : { ...read, texts: { ...read?.texts, [id]: own } }, questionChoices: labels };
  const worded = view.role !== "operator" || typeof own?.[p.approval ? "summary" : "text"] === "string";
  const where = worded ? null : view.data?.transcript?.exists === true ? html`<div data-run-question></div><p class="ny__s">Its words are the last assistant entry of the transcript <a href="#transcript">below</a>.</p>` : html`<p class="ny__s">Read the question on the forge: ${targetLink(record, view.env)}. ${view.data?.transcript?.unreachable ? TRANSCRIPT_UNREAD_TEXT : "The live transcript is no longer kept."}</p>`;
  // The other jobs in line on its item, as its task's page names them: an operator's load reads them while the run asks.
  const line = view.data?.waiting ?? null;
  const behind = item === null || view.role !== "operator" || view.data?.waiting === undefined ? undefined : lineUnread(line) ? null : line.rows.filter((row) => row?.item === item && typeof row.jobId === "string").map((row) => row.jobId);
  const body = requestFull(p, { ...view, data }, { id: "run-answer", stays: true, at: (over) => (item === null ? `/run?${new URLSearchParams({ id: p.jobId })}` : hrefTo(view, "task", { item, ...over })), facts: { refHref: task, who: asked === "" ? null : `, ${asked}`, spentMicros: run?.settledMicros ?? null, ...(behind === undefined ? {} : { behind }) } });
  return html`<div class="wf-card"><div class="wf-card__h"><h2>${recordAnswered(p) ? (isTodo(p.question) ? "Its report" : "Its answer") : todoHeld(p.question, view.now) === null ? "Needs you" : "In line"}</h2>${p.question?.cueWords ? html`<span class="wf-card__sub">${p.question.cueWords}: ${isTodo(p.question) ? (recordAnswered(p) ? "reported; its run is in line" : todoOpenWords(p.question, view.now)) : recordAnswered(p) ? "answered; its run is in line" : QUESTION_STATE_WORDS.open}</span>` : null}${task === null ? null : html`<span class="wf-card__end"><a class="btn btn--sm btn--ghost" href="${task}">Open its task${ui.icon("chev-r", { size: "sm" })}</a></span>`}</div>${where}${body}</div>`;
}

/** What a question's record says it is now (issue #917), in fixed words: never model text, never a run's outcome. */
export const QUESTION_STATE_WORDS = Object.freeze({
  open: "open, waiting for an answer",
  "asked-again": "asked again by a later run since; the question is open under that newer ask",
  answered: "answered; the new run of its flow is queued",
  claimed: "answered, and its flow continued with the answer",
  lost: "answered, but the run that took the answer is gone",
  superseded: "superseded by a newer question on the same item",
  withdrawn: "withdrawn",
  closed: "closed",
  expired: `expired, unanswered after ${QUESTION_EXPIRY_DAYS} days`,
  unclaimed: `ended: answered, but no new run of its flow took the answer within ${QUESTION_EXPIRY_DAYS} days`,
  unreachable: "not known: the question store could not be read",
  unknown: `not known: its record is gone (a question's record is kept a day past a job's ${FORGE_JOB_RETENTION_DAYS} days once it ends)`,
  newer: "not known here: a newer release wrote its record",
});

/** The same of a To do (issue #1470), by what a person reported (`done` or `cannot`), where its words differ. */
const TODO_STATE_WORDS = Object.freeze({
  open: () => "open, for a person to do and report",
  answered: (outcome) => `reported ${outcome === "cannot" ? "as something that cannot be done" : "done"}; the new run of its flow is queued`,
  claimed: (outcome) => `reported ${outcome === "cannot" ? "as something that cannot be done" : "done"}, and its flow continued with the report`,
  expired: () => `expired: nobody reported it within ${QUESTION_EXPIRY_DAYS} days`,
});

/** An open one's words: while a person holds it, the day it waits for, since nobody is asked to do it before that. */
const todoOpenWords = (question, now) => { const hold = todoHeld(question, now); return hold === null ? TODO_STATE_WORDS.open() : `waits until ${todoDayText(hold.until)}`; };

/** Beside Withdraw on an answered question: what stops its queued run, and that nobody is asked again after either act. */
export const QUESTION_ANSWERED_STOP = "To stop the new run this answer queued, withdraw the question, or cancel that run: either ends the question, and nobody is asked again.";

/** Beside Withdraw on an answered question whose new run never went on (issue #1357). */
export const QUESTION_LOST_STOP = "The run that took the answer is on no queue and left no record, so pi does not go on. Withdraw the question, and its flow can ask it again.";

/** The two of a To do (issue #1470), which was reported. */
export const TODO_REPORTED_STOP = "To stop the new run this report queued, withdraw the To do, or cancel that run: either ends it, and nobody is asked again.";
export const TODO_LOST_STOP = "The run that took the report is on no queue and left no record, so pi does not go on. Withdraw the To do, and its flow can ask for it again.";

/** Who ended a question, by its record's `closed.cause` (issue #917). */
const QUESTION_CAUSE_WORDS = Object.freeze({ flow: "by the flow, on a later run", operator: "by an operator", cancel: "by an operator, who cancelled the run that carried its answer", policy: "because the trigger that asked changed", merged: "because its item was merged", closed: "because its item was closed", gone: "because its item is gone", cap: "", expiry: "", unclaimed: "" });

/** The same where an agent cancelled that run (`closed.agent`). */
const QUESTION_AGENT_CANCEL = "by an agent, which cancelled the run that carried its answer";

/** This run's part in its question (the record's `question.role`). */
const QUESTION_ROLE_WORDS = Object.freeze({ ask: "This run asked it.", answer: "This run took the answer; it started no container and spent nothing.", continue: "This run continued the flow with the answer." });

/**
 * The run page's Question card (issue #917): the outcome above stays this run's own (an asking run is a green
 * completed), and this says what its question's RECORD says now: the cue's fixed words, its state (open; answered and
 * continued as a run; superseded; withdrawn and by whom; closed because merged; expired), how often it was asked, its
 * item, and for an operator the private copy of the question the skill handed over, escaped. Nothing for a run that
 * touched no question.
 */
export function runQuestion(view) {
  const record = view.data?.run?.record ?? null;
  const request = requestOfRun(view.data);
  // A question asked without a conversation is answered on its record: its request stands here whole while it is open, where
  // a saved conversation's stands in the Chat's place.
  if (request?.question?.mode === "fresh" || isTodo(request?.question)) return runRequestHtml(view, request);
  if (request !== null && view.data?.chat?.mode === "reply" && request.question) return html``;
  const asked = record?.question;
  const got = view.data?.question ?? null;
  const q = got?.question ?? null;
  if (!asked || typeof asked !== "object" || !/^[a-f0-9]{64}$/.test(asked.id ?? "")) {
    // An agent's copy of a record names no question, and its copy of a To do says where that stands and no more (`agentTodo`).
    const stood = isTodo(q) ? (q.state === "open" ? todoOpenWords(q, view.now) : Object.hasOwn(TODO_STATE_WORDS, q.state) ? TODO_STATE_WORDS[q.state](q.answer?.outcome) : QUESTION_STATE_WORDS[q.state]) : undefined;
    return stood === undefined ? html`` : titled("Question", html`<p><b>${q.cueWords}</b>: ${stood}.</p>${[todoStandsText(q, view.now), returnedHtml(q, view.now)].filter((s) => s !== null).map((s) => html`<p class="card__sub">${s}</p>`)}`);
  }
  // The state THIS run reads (`questionStateForRun`): asked again by a later run, its ask is no longer the one waiting.
  const read = got?.unreachable ? "unreachable" : got?.newer ? "newer" : q === null ? "unknown" : questionStateForRun(q, asked);
  const state = read === "expired" && q?.closed?.cause === "unclaimed" ? "unclaimed" : read === "claimed" && q?.lost === true ? "lost" : read;
  // Issue #1470: a To do is reported, so its states say that and what came of it, a closed word.
  const todo = isTodo(q);
  const words = todo && state === "open" ? todoOpenWords(q, view.now) : todo && Object.hasOwn(TODO_STATE_WORDS, state) ? TODO_STATE_WORDS[state](q.answer?.outcome) : Object.hasOwn(QUESTION_STATE_WORDS, state) ? QUESTION_STATE_WORDS[state] : "not known";
  const cue = q?.cueWords ?? null;
  const cause = q?.closed?.agent === true ? QUESTION_AGENT_CANCEL : q?.closed?.cause && Object.hasOwn(QUESTION_CAUSE_WORDS, q.closed.cause) ? QUESTION_CAUSE_WORDS[q.closed.cause] : "";
  const next = typeof q?.answer?.continuation === "string" && RUN_ID_RE.test(q.answer.continuation) ? q.answer.continuation : null;
  const stateLine = html`<p><b>${cue ?? "A question"}</b>: ${words}${cause ? html` ${cause}` : null}${state === "claimed" && next !== null ? html`, as ${runLink(next)}` : null}.</p>`;
  const asks = Number.isSafeInteger(q?.askCount) ? html`<p class="card__sub">Asked ${q.askCount === 1 ? "once" : `${count(q.askCount)} times`}${todo ? ": its report starts a new run of the flow that asked" : q.mode === "fresh" ? ", without a saved conversation: an answer starts a new run of its flow" : ", in a saved conversation the reply resumes"}.</p>` : null;
  const role = Object.hasOwn(QUESTION_ROLE_WORDS, asked.role) ? html`<p class="card__sub">${QUESTION_ROLE_WORDS[asked.role]}</p>` : null;
  const item = typeof q?.target === "string" ? targetLink({ kind: q.kind, target: q.target }, view.env) : null;
  const where = item ? html`<p class="card__sub">On ${item}.</p>` : null;
  const text = view.role === "operator" && typeof q?.text === "string" && q.text !== "" ? html`<p class="card__sub">${todo ? "What pi asked for, as it was handed over" : "The question as the skill handed it over"} (an operator's view only):</p><blockquote class="qcard__body"><p>${q.text}</p></blockquote>` : null;
  // Issue #1165: a choice question's choices, each key with its label (model text, escaped), and the one taken: an
  // operator's view only, as the question's copy is. A viewer reads the cue's words above and nothing of the choices.
  const choices = view.role === "operator" && Array.isArray(q?.choices) && q.choices.length > 0 ? html`<p class="card__sub">The choices it offered (an operator's view only):</p><ul class="plain">${q.choices.map((c) => html`<li><span class="mono">${c.key}</span> ${c.label}${q.answer?.choice === c.key ? html`, <b>chosen</b>` : null}</li>`)}</ul>` : null;
  // Issue #1470: what was asked and what a person reported of it, an operator's: the reference and the note are in no other place.
  const told = view.role === "operator" && todo && q?.todoWords ? todoReportedHtml(q.todoWords, view.now) : null;
  // Answered and not yet claimed: Withdraw stops the new run its answer queued, as a cancel of that run does (issue #1436).
  // One whose new run's job is gone (issue #1357) is withdrawn too: nothing else ends it.
  const stop = (state === "answered" || state === "lost") && canAct(view) && typeof q?.id === "string" && Number.isSafeInteger(q?.generation) ? html`<p class="card__sub">${state === "lost" ? (todo ? TODO_LOST_STOP : QUESTION_LOST_STOP) : todo ? TODO_REPORTED_STOP : QUESTION_ANSWERED_STOP}</p>${ui.questionWithdrawForm({ questionId: q.id, generation: q.generation, ...(todo ? { label: "Withdraw the To do" } : {}) })}` : null;
  const returned = state === "open" ? returnedHtml(q, view.now) : null;
  return titled("Question", html`${stateLine}${chatAnsweredLine(view, view.data?.chatAnswered?.question, "question")}${returned === null ? null : html`<p class="card__sub">${returned}</p>`}${asks}${role}${where}${text}${choices}${told}${stop}`);
}

/**
 * The two message forms of a steer-armed run that takes messages (issue #646): a steer and a follow-up, both the `steer`
 * action with a `mode`. Drawn by the Inbox panel, or by the Chat panel when it shows a live run (issue #647), never by
 * both (`chatDrawsSteer`).
 */
function steerForms(jobId) {
  const text = (label) => area("text", label, { rows: 3, required: true, max: 8192 });
  return html`<h3>Send a message</h3>${actForm("steer", { hidden: [["jobId", jobId], ["mode", "steer"]], fields: text("Steer: read after the agent's current tool calls"), label: "Preview the steer" })}${actForm("steer", { hidden: [["jobId", jobId], ["mode", "followUp"]], fields: text("Follow-up: read once the agent would otherwise stop"), label: "Preview the follow-up" })}`;
}

/**
 * Whether the run's inbox takes a message now and this view may send one: the Inbox panel's own rule (an operator on a
 * writable console, a steer-armed job that is active or continues as an active recovery, and an open inbox).
 */
function inboxTakes(view) {
  const box = view.data?.inbox ?? null;
  if (box === null || typeof box !== "object" || box.found !== true || box.steer !== true || box.unreachable) return false;
  const next = typeof box.continuesAs === "string" && RUN_ID_RE.test(box.continuesAs) ? box.continuesAs : null;
  return (box.state === "active" || next !== null) && box.open === true;
}

/** Whether the Chat panel draws the message forms (so the Inbox panel does not): a live run an operator can steer now. */
function chatDrawsSteer(view) {
  const jobId = view.query?.id;
  return view.data?.chat?.mode === "live" && canAct(view) && typeof jobId === "string" && RUN_ID_RE.test(jobId) && inboxTakes(view);
}

/**
 * The re-run line: the form, or, where the planner would refuse on the record and the job's retained data alone, its
 * sentence instead. The refusal is `rerunRefusalOf`'s, the function `planRerun` asks first, so the page cannot offer
 * what the planner refuses on those, nor hide what it would plan: from the fleet's check (`data.rerunCheck`, which read
 * the retained data, cached 15 s), else from the record alone. The click still runs the whole planner (the triggers
 * file, git, a replica). Drawn only where actions can be taken (`canAct`).
 */
function rerunLine(r, view, { dated = false } = {}) {
  // A council looks at a request once (issue #1240), so nothing is offered, the greyed button and its sentence included.
  if (!canAct(view) || r.purpose === "council") return null;
  if (ownTaskOf(r) !== null) return dated ? html`${ownTaskLink(view, ownTaskOf(r))}<p class="card__sub">It is run again there, with what you say to pi, from the folder or from what it changed.</p>` : ownTaskLink(view, ownTaskOf(r));
  const check = view.data?.rerunCheck ?? null;
  const refusal = typeof check?.refusal === "string" ? check.refusal : check?.ok === true ? null : rerunRefusalOf(r, view.now);
  if (refusal !== null) return html`${ui.btn({ label: "Preview a re-run", kind: ["sm", "paid"], disabled: true })}<p class="card__sub">Not offered for a re-run: ${refusal}.</p>`;
  // Issue #1126: "Run after" on a forge or cron run's re-run, which reads the item or the trigger again at its date. Left
  // empty, it re-runs now.
  // Drawn in the Actions card only (`dated`), so the page holds one such field and one id.
  // A forge run reads its item again at the date; a cron run (`repeat:` from the scheduler, `manual:` by hand, as
  // planRerun tells them) reads its trigger.
  const cron = cronRunOf(r.jobId) !== null;
  const after = dated && (isForgeKind(r.kind) || cron) ? ui.field({ label: "Run after (optional)", id: "rerun-after", hint: `Holds the re-run until then (a bare date is 00:00 UTC), and reads ${cron ? "the trigger" : "the item"} again at that moment. Empty re-runs now.`, control: ui.input({ id: "rerun-after", name: "after", placeholder: "2026-12-01 or 2026-12-01T08:00Z", autocomplete: "off", spellcheck: false, describedBy: "rerun-after-hint" }) }) : null;
  return ui.actForm({ action: "rerun", hidden: [["jobId", r.jobId]], label: "Preview a re-run", kind: ["sm", "paid"], icon: "rerun", fields: after });
}

export function runActionsPanel(view) {
  const r = recordOf(view);
  if (!r || view.role !== "operator" || !RUN_ID_RE.test(r.jobId ?? "")) return html``;
  const continuing = r.reason === "recovery-enqueued" && [view.data?.chat?.activeJobId, view.data?.chat?.queuedJobId].some((id) => typeof id === "string" && id !== r.jobId);
  if (continuing || r.purpose === "council") return html``;
  return titled("Actions", html`${rerunLine(r, view, { dated: true })}${forkLine(r, view)}${isSchedulerJobId(r.jobId) ? html`<p>A cron run is fired again with Fire now on its trigger's page, as the trigger reads now.</p>` : null}`);
}

// ---- this work (issue #1309) -----------------------------------------------------------------------------------------

/**
 * This work (the WorkRun card's `p-wr-work`): the run's task across every run on it, from the item's work record. The
 * task's pull request and whether it is the job's own, its head's checks, its review and whether it merges cleanly, what
 * every run on the task cost, each run with its cause and how it ended, and when the task was last looked at. Every role
 * reads the same: the record the console reads holds no check name and no text (work-view.mjs `workShown`). A run on no
 * item (a cron run, a local run) and an item with no record draw nothing; a failed read says so.
 */
export function runWork(view) {
  const got = view.data?.work;
  if (got === null || got === undefined || got.none) return html``;
  if (got.unread) return ui.card({ title: WORK_TITLE, sub: WORK_SUB, body: html`<p>${WORK_UNREAD}</p>` });
  if (got.newer) return ui.card({ title: WORK_TITLE, sub: WORK_SUB, body: html`<p>${WORK_NEWER}</p>` });
  const r = got.record;
  // The run the page is about, as the work record names it: a recovery's own record (`<runId>.rN`) is listed under the run
  // it continues.
  const record = view.data?.run?.record ?? null;
  const runId = got.runId ?? record?.recoveryOf ?? record?.jobId ?? view.query?.id ?? null;
  // Issue #1357: the task's own page, which says what it needs now and answers it.
  const task = typeof r.item === "string" ? hrefTo(view, "task", { item: r.item }) : null;
  return ui.card({ title: WORK_TITLE, sub: WORK_SUB, end: task === null ? null : html`<a class="btn btn--sm btn--ghost" href="${task}">Open its task${ui.icon("chev-r", { size: "sm" })}</a>`, body: workBody(r, view, { runId, heading: WORK_RUNS_HEADING }) });
}

/**
 * What This work says of a task's record: its facts, every run on it, and when it was last looked at. The run page's card
 * and the task's own page (issue #1357) draw the same; `heading` stands over the runs where the caller gives one, `now`
 * is the page's clock, and `asked` says that a task with no pull request yet is one whose run asked first.
 */
export function workBody(r, view, { runId = null, heading = null, now = null, asked = false } = {}) {
  const when = (ms) => timeHtml(ms, now);
  const pull = workPull(r, view);
  const pr = pull?.pr ?? null;
  const label = pull?.label ?? null;
  const prHref = pull?.href ?? null;
  const checks = pr !== null && pr.state === "open" ? workChecksText(r.checks) : null;
  const merges = pr !== null && pr.state !== null ? workMergeText(r) : null;
  // A task pi-dispatch keeps itself has no pull request and no look (issue #1358): its change is on its own page.
  const own = localShort(r.item) !== null;
  const look = own ? null : workLookState(r);
  // Oldest first, as the card lists them: the first run, then what followed it.
  const runs = (Array.isArray(r.runs) ? [...r.runs] : []).sort((a, b) => (a.endedAt ?? 0) - (b.endedAt ?? 0));
  const rows = [
    // Its own page on its forge opens apart (`outLink`): the forge gets no handle on this window and no Referer.
    ["Pull request", own ? null : pr === null ? (asked ? "none yet: pi asked before it pushed" : "none yet") : html`${prHref ? ui.outLink({ href: prHref, label }) : label} ${pr.state === null ? WORK_LOOK_WORDS.never.replace(/\.$/, "").toLowerCase() : workPullRequestText(pr)}`],
    ["Checks", checks === null ? null : html`${checks.mark ? ui.mark(checks.mark) : null} ${checks.text}`],
    ["Review", pr === null || pr.state === null ? null : workReviewText(r)],
    ["Merges", merges],
    ["Spent on it", html`<span>${moneyHtml(r.spentMicros)}${workSpentTail(r)}</span>`],
  ].filter(([, value]) => value !== null);
  return html`<dl class="wf-props">${rows.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>
      ${heading === null ? null : html`<h3 class="wf-h3">${heading}</h3>`}
      <ul class="wf-att">${runs.map((run) => html`<li><span class="code">${run.runId}</span><span>${workRunText(run, runId, runs)}</span><span class="muted">${moneyHtml(run.settledMicros)}${run.final === true && Number.isSafeInteger(run.endedAt) ? html` · ${when(run.endedAt)}` : null}</span></li>`)}</ul>
      ${own ? null : html`<p class="wf-sys__l">${look ?? html`Looked at ${when(r.lookedAt)}.`}</p>`}`;
}

// ---- the review (issue #1310) ------------------------------------------------------------------------------------------

/**
 * The review (the WorkRun card's `p-wr-review`): a second agent's verdict on the head this run pushed, once its checks had passed,
 * with when, its own run and what it cost against its cap, and what it found, a key and one line each, for an operator alone. A
 * rejection says where its findings went: back to the job as a follow-up with the cause review, or, the same keys twice, to a
 * person. An older job image's verdict names none; one that never came back is no rejection. Before a verdict, on an automation that
 * has a review, it says what it waits for. On an automation with none and no verdict, it is not drawn.
 */
export function runReview(view) {
  const got = view.data?.work;
  const r = got?.record;
  if (r === null || r === undefined || typeof r !== "object") return html``;
  const record = view.data?.run?.record ?? null;
  const runId = got.runId ?? record?.recoveryOf ?? record?.jobId ?? view.query?.id ?? null;
  const t = view.data?.trigger ?? null;
  const set = reviewOfAutomation(t);
  const v = verdictOf(r, { runId });
  const operator = view.role === "operator";
  const when = (ms) => timeHtml(ms, view.now);
  const card = (body) => ui.card({ title: REVIEW_WORDS.title, sub: REVIEW_WORDS.sub, body });
  if (v === null) {
    if (set === null || r.pr === null || r.pr?.state !== "open" || r.pr?.ours !== true) return html``;
    const state = r.checks?.state ?? null;
    const said = state === "none" ? REVIEW_WORDS.noChecks : state === "passed" ? REVIEW_WORDS.next : REVIEW_WORDS.checksFirst;
    return card(html`<dl class="wf-props"><div><dt>Verdict</dt><dd>${ui.mark()} not yet</dd></div><div><dt>Set</dt><dd>the skill ${set.flow}${set.maxCostUsd ? `, $${set.maxCostUsd} at most` : ""}${set.grant ? ", its merge grant's" : ""}</dd></div></dl><p class="wf-sys__l">${said}</p>`);
  }
  const head = typeof v.head === "string" ? v.head.slice(0, 7) : null;
  const run = (Array.isArray(r.runs) ? r.runs : []).find((x) => x.runId === v.runId) ?? null;
  const cap = typeof set?.maxCostUsd === "string" ? `$${set.maxCostUsd}` : null;
  const checks = r.checks?.state === "passed" && Number.isSafeInteger(r.checks?.passed) ? `the ${count(r.checks.passed)} checks` : "its checks";
  // Each value one span, as the card's, so no part of it stands apart from the rest.
  const rows = [
    ["Verdict", html`${verdictMark(v)} <span>${verdictWord(v)}${head === null ? "" : `, at the head ${head}`}</span>`],
    ["When", Number.isSafeInteger(v.at) ? html`<span>${when(v.at)}, once ${checks} had passed</span>` : null],
    ["By", v.runId === null ? (set === null ? null : `the skill ${set.flow}`) : html`<span>${set === null ? "its review" : set.flow}, in ${runLink(v.runId)}</span>`],
    ["Cost", run === null ? null : html`<span>${moneyHtml(run.settledMicros)}${cap === null ? "" : ` of its ${cap}`}</span>`],
  ].filter(([, value]) => value !== null);
  const went = v.verdict === "reject" ? rejectionWent(r.followUps) : null;
  const n = Number.isSafeInteger(v.count) ? v.count : null;
  // What stands besides the facts, each as the card draws a state: its mark, a title and a line (`stt`).
  const states = [];
  const state = (mark, title, text, acts = null) => states.push(html`<article class="stt">${mark}<div><b>${title}</b><p>${text}</p>${acts}</div></article>`);
  if (v.verdict === null) state(ui.mark("fix"), REVIEW_WORDS.notReviewedTitle, `${capitalised(VERDICT_REASON_WORDS[v.reason] ?? "no verdict came back")}. ${REVIEW_WORDS.notReviewed}`);
  else if (n === null) state(ui.mark(), REVIEW_WORDS.olderTitle, `${capitalised(verdictWord(v))}, and it named no finding: the job image that ran it is from before them.${v.verdict === "reject" ? " Nothing says what to fix, so nothing is sent back and the pull request waits for a person." : ""}`);
  else if (n === 0 && v.verdict === "reject") state(ui.mark(), REVIEW_WORDS.noneTitle, REVIEW_WORDS.none);
  if (went?.word === "back") state(ui.mark("fix"), REVIEW_WORDS.backTitle, operator ? `Its ${findingsCount(n)} ${REVIEW_WORDS.backToPi}: round ${went.try} of ${went.of}.` : `Rejected, ${findingsCount(n)}, round ${went.try} of ${went.of}.`);
  else if (went?.word === "twice") {
    // Issue #1568: how the task ends is asked on its own page, once, with everything that is left.
    const acts = operator && canAct(view) && followUpAsksEnd(r.followUps) ? html`<div class="tk__acts">${ui.btn({ href: `${hrefOf("task", { item: r.item })}#p-wt-ask`, kind: ["sm"], icon: "chev-r", label: END_WORDS.choose })}</div>` : null;
    state(ui.mark("fix"), operator ? REVIEW_WORDS.twiceTitle : REVIEW_WORDS.twiceTitleViewer, operator ? REVIEW_WORDS.twice : REVIEW_WORDS.twiceViewer, acts);
  }
  // Each a state of its own across the card, not the card's grid of other tasks' states.
  const lines = states.length === 0 ? null : states;
  // A viewer reads the word and how many, never a key or a line (the card's As a viewer).
  const found = n === null || n === 0 ? null : operator ? html`<h3 class="wf-h3">${REVIEW_WORDS.found} · ${count(n)}</h3>${foundBody(view.data?.workFindings, v, operator)}` : went?.word === "back" ? null : html`<p class="wf-say"><span>${verdictWord(v).charAt(0).toUpperCase()}${verdictWord(v).slice(1)}, ${findingsCount(n)}. ${REVIEW_WORDS.viewerFound}</span></p>`;
  // Under a grant the review is the grant's too, which its Merging tab draws.
  const merging = Number.isSafeInteger(t?.index) ? hrefOf("trigger-merging", { index: t.index }) : null;
  const foot = html`<p class="wf-sys__l">${operator ? REVIEW_WORDS.foot : REVIEW_WORDS.footViewer}${v.by === "grant" ? html` ${REVIEW_WORDS.grant} ${merging === null ? "merge grant" : html`<a class="link" href="${merging}">merge grant</a>`}.` : null}</p>`;
  return card(html`<dl class="wf-props">${rows.map(([k, value]) => html`<div><dt>${k}</dt><dd>${value}</dd></div>`)}</dl>${lines}${found}${foot}`);
}

/** Only exact retained points are selectable; ids carry no transcript text into the page. */
function forkLine(r, view) {
  if (!canAct(view)) return null;
  const points = view.data?.forkPoints;
  if (!points?.ok) return html`<p>Fork unavailable: ${(r.forkSource?.saved === false ? forkRefusalWords(forkArchiveFact(r.forkSource).reason) : forkRefusalWords(points?.refusal)) ?? forkRefusalWords("fork-source-unavailable")}.</p>`;
  const entries = points.entries.filter((e) => e.positions?.length);
  if (!entries.length) return html`<p>Fork unavailable: no exact workspace point is retained.</p>`;
  return html`<form class="act" id="run-fork" data-action="run-fork" autocomplete="off"><input type="hidden" name="jobId" value="${r.jobId}">
    <p><b>Fork this run.</b> Continue from a retained point on a separate branch and pull request.</p>
    ${ui.field({ label: "Fork point", id: "fork-point", control: ui.select({ id: "fork-point", name: "point", options: entries.flatMap((e) => e.positions.map((position) => ({ value: `${e.id}:${position}`, label: `${position} ${e.id} (${e.role ?? e.type})` }))) }) })}
    ${ui.field({ label: "Provider (optional)", id: "fork-provider", control: ui.input({ id: "fork-provider", name: "provider" }) })}
    ${ui.field({ label: "Model (optional)", id: "fork-model", control: ui.input({ id: "fork-model", name: "model" }) })}
    ${ui.field({ label: "Thinking level (optional)", id: "fork-thinking", control: ui.select({ id: "fork-thinking", name: "thinking", options: ["", ...FORK_THINKING_LEVELS] }) })}
    ${ui.field({ label: "Message (optional)", id: "fork-message", control: ui.input({ id: "fork-message", name: "message" }) })}
    ${ui.btn({ type: "submit", label: "Preview a fork", kind: ["sm", "paid"], icon: "rerun" })}</form>`;
}

/** Private answer-rule text is mounted only on operator run pages. */
/** The draft on the page of the run that wrote it; on the asking run's, the request itself draws it, with every way to answer. */
export const runAnswerDraft = (view) => (offeredAnswerDraft(view)?.meta.runId === view.query?.id && requestOfRun(view.data) !== null ? html`` : answererRun(view));

