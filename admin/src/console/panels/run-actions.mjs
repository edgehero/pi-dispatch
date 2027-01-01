import { anyAnswerer } from "./looks-along.mjs";
import { localShort } from "@edgehero/pi-dispatch/local-item";
import { otherAgentOf, piMayGoOn } from "../../run-agent.mjs";
import { questionStateForRun } from "@edgehero/pi-dispatch/question-record";
import { isTodo, todoCameBack, todoHeld } from "@edgehero/pi-dispatch/question-todo";
import { onClock } from "../when.mjs";
import { QUESTION_TODO_CUE } from "@edgehero/pi-dispatch/question-contract";
import { recordAnswered } from "../needs-you.mjs";
import { returnedHtml, todoClock, todoReportedHtml, todoStandsText, todoUntilText } from "../todo-part.mjs";
import { FORGE_JOB_RETENTION_DAYS } from "@edgehero/pi-dispatch/retention";
import { FORK_THINKING_LEVELS } from "../../run-fork.mjs";
import { forkArchiveFact } from "@edgehero/pi-dispatch/fork-job";
import { workItemOfRun } from "../../work-view.mjs";
import { QUESTION_EXPIRY_DAYS } from "./parked.mjs";
import { hrefOf } from "../addresses.mjs";
import { hrefTo } from "./overview.mjs";
import { handledHere, handledLine } from "../handled-part.mjs";
import { pauseAt, pauseHtml, runPauseOf } from "../pause-part.mjs";
import { answeredHtml, pausedRequestOf, requestFull, requestOfRun } from "./request.mjs";
import { STEER_FULL_TEXT, questionWithdrawRefusalOf, rerunRefusalOf, steerInboxFull, steerNotTaken, steerWithdrawable } from "../../job-actions.mjs";
import { neverInContainer } from "../../loaded-words.mjs";
import { poolTitleOf } from "../../pool-names.mjs";
import { capitalised, recordReason } from "../../words.mjs";
import { artifactSizeText as sizeText } from "@edgehero/pi-dispatch/artifacts-record";
import { setWord } from "../question-set-part.mjs";
import { FORK_SOURCE_LIMITS } from "@edgehero/pi-dispatch/fork-store";
import { isForgeKind } from "@edgehero/pi-dispatch/forges";
import { cronRunOf, isSchedulerJobId } from "@edgehero/pi-dispatch/bullmq-internals";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { leftText } from "../../dollars-left.mjs";
import { reserveText } from "../reserve-words.mjs";
import { STEER_MAX_MESSAGES, STEER_TOTAL_MAX_BYTES } from "@edgehero/pi-dispatch/steer-inbox";
import { lineUnread, cell, clockHtml, timeHtml, count, RUN_ID_RE, runLink, targetLink, canAct, noNextRun, plural, runActionsUnread } from "./common.mjs";
import { ASKING, recordOf, refusedBeforeStart, runEnded, TRANSCRIPT_UNREAD_TEXT } from "./run-parts.mjs";
import { terminalChat } from "./run-ended.mjs";

/**
 * What a person does to a run, on its page (issue #1360, the WorkRunCalm card): message pi and its inbox, the question it
 * asked, Run again and Fork, and why each is not offered. Each is an action the console had, with its own preview and Confirm;
 * nothing here is a second way to one. The rules every panel keeps are stated once, in `../panels.mjs`'s header.
 *
 * WHAT IS OFFERED IS WHAT THE ACTION TAKES. Each part asks the judgement its planner makes (`steerNotTaken`,
 * `steerWithdrawable`, `questionWithdrawRefusalOf`, and `judgeRerun` with `judgeFork` through the fleet's check), so a button
 * never leads to a refusal that was known, and nothing that would work is kept from view. A read that failed hides nothing:
 * the part says so, and the planner judges again at the preview.
 */

/** One of the card's parts: a card of its own, by the name the card gives it, inside the panel that holds it. */
const part = (id, title, body, { sub = null, end = null } = {}) => html`<div class="wf-card" id="${id}"><div class="wf-card__h"><h2>${title}</h2>${sub === null ? null : html`<span class="wf-card__sub">${sub}</span>`}${end === null ? null : html`<span class="wf-card__end">${end}</span>`}</div>${body}</div>`;
const props = (rows) => html`<dl class="wf-props">${rows.map(([name, value]) => html`<div><dt>${name}</dt><dd>${value}</dd></div>`)}</dl>`;
/** A form of the card, spaced as every form with its button under it. */
const formHtml = (form) => html`<div class="wf-set">${form}</div>`;
const tile = (title, text) => html`<article class="stt">${ui.mark()}<div><b>${title}</b><p>${text}</p></div></article>`;
const note = (text) => html`<p class="wf-sys__l">${text}</p>`;
/** A read that failed, as every card says one. */
const unread = (text) => html`<p class="wf-say">${ui.mark("fix")} <span>${text}</span></p>`;
/** The planner's sentence as the page says it: without that nothing was queued, which nothing was asked to be. */
const refusalText = (said) => { const text = said.replace(/[.;]\s*nothing was (?:queued|sent|changed)(?:, try again)?\.?$/iu, "").trim(); return `${/^[a-z]+(?:'s)? /.test(text) ? capitalised(text) : text}${/[.!?]$/.test(text) ? "" : "."}`; };

// ---- run inbox (issue #646) ------------------------------------------------------------------------------------------

/** Why an active, steer-armed job's run takes no message: the open key cannot tell these apart, so all are named. */
export const INBOX_NOT_OPEN = "The run is not accepting messages: it has not started its loop yet, it has finished, or its venue cannot deliver (bind mounts, an exit key and an image with the steer capability).";

const MODE_WORD = Object.freeze({ steer: "Steer", followUp: "Follow up" });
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
  const kept = keptMessages(view);
  if (kept !== null) return kept;
  if (box === null || typeof box !== "object" || box.invalid || box.found === false || (box.found === true && box.steer !== true)) return html``;
  if (box.unreachable) return part("p-wra-inbox", "Inbox", unread("The run's inbox could not be read (is Valkey reachable?). The next refresh tries again."));
  const jobId = view.query?.id;
  // Review F4: a job that is not active whose run goes on as a recovery job (`continuesAs`, same run, same inbox): the
  // forms stay, since the planner sends through the active job, and the panel names that job with a link.
  const next = continuesAs(box);
  const why = messageNotTaken(view);
  const status = why === null ? null : why === "paused" || why === "waking" ? MESSAGE_WHY[why][1] : why === "unread" ? "Whether the run takes messages could not be read." : why === "not-open" ? INBOX_NOT_OPEN : why === "full" ? `It takes no more messages: ${STEER_FULL_TEXT}.` : `The job is ${cell(box.state)}, not running, so it takes no message; its inbox is kept for an hour after its run.`;
  const act = canAct(view) && typeof jobId === "string" && RUN_ID_RE.test(jobId);
  const withdraw = (e) => (act && steerWithdrawable(e.state) && typeof e.id === "string" && MESSAGE_ID_RE.test(e.id) ? ui.actForm({ action: "steer-withdraw", hidden: [["jobId", jobId], ["id", e.id]], label: "Withdraw", kind: ["sm", "ghost"] }) : null);
  const entries = Array.isArray(box.entries) ? box.entries : null;
  // Who sent it and its size stand under its kind: this card is as narrow as the page's side column.
  const row = (e) => html`<tr><td><b>${Object.hasOwn(MODE_WORD, e.mode) ? MODE_WORD[e.mode] : cell(e.mode)}</b><br><small>${cell(e.source)}, ${sizeText(e.bytes)}, ${Number.isSafeInteger(e.at) ? html`sent ${timeHtml(e.at)}` : "sent at a time not kept"}${sentBy(view, e)}<br>${typeof e.id === "string" ? html`<span class="code" title="${e.id}">${e.id.slice(0, 8)}</span>` : null}</small></td><td>${cell(e.state)}${readAtHtml(view, e)}</td><td class="num">${withdraw(e)}</td></tr>`;
  const list = entries === null
    ? (view.role === "agent" ? note("Its messages are not listed for an agent.") : unread("The messages could not be read this time; the next refresh tries again."))
    : entries.length === 0
      ? note("No message has been sent to this run.")
      : html`<div class="wt-wrap"><table class="wt"><thead><tr><th>Message</th><th>State</th><th><span class="sr">Actions</span></th></tr></thead><tbody>${entries.map(row)}</tbody></table></div>`;
  const used = entries === null ? 0 : entries.reduce((n, e) => n + (e.bytes ?? 0), 0);
  const meters = entries === null ? null : html`${meterRow("Messages", `of ${STEER_MAX_MESSAGES}`, entries.length, STEER_MAX_MESSAGES, count(entries.length), count(STEER_MAX_MESSAGES))}${meterRow("Size", `of ${sizeText(STEER_TOTAL_MAX_BYTES)}`, used, STEER_TOTAL_MAX_BYTES, sizeText(used), sizeText(STEER_TOTAL_MAX_BYTES))}`;
  // Issue #647: where the Chat panel draws the message form (a live run an operator can steer) it is drawn THERE and not
  // here, so the page holds one, never two copies of the same action.
  const form = act && why === null && !chatDrawsSteer(view) ? messageForm(jobId) : null;
  const cont = next !== null ? note(html`This job is ${cell(box.state)}; its run continues as ${runLink(next)}, and a message sent here goes to that job.`) : null;
  return part("p-wra-inbox", "Inbox", html`${cont}${status === null ? null : note(status)}${list}${meters}${entries?.some((e) => e.state === "late") ? note("Late: the run ended before the message arrived, so the agent never saw it.") : null}${form}${act ? note("Withdraw is sure while a message is queued, and best effort once written: pi may already have read it. What a message costs comes out of what this run holds.") : null}${note(`A message over ${sizeText(STEER_MESSAGE_MAX)} is refused with its size. Its text is never listed: the run reads it, and the audit log keeps its sha256.`)}`);
}

/** How many messages an ended run's record counts, however each ended. */
export const steeredCount = (r) => ["delivered", "late", "withdrawn"].reduce((n, k) => n + (Number.isSafeInteger(r?.steered?.[k]) ? r.steered[k] : 0), 0);

/** Who sent a message (issue #1603), an operator's: a console's by its sign-in's name, a forge comment by the number its forge knows its writer by. */
function sentBy(view, e) {
  if (view.role !== "operator" || !Object.hasOwn(e, "author")) return "";
  if (e.author === null) return ", by whom was not recorded";
  return e.author.kind === "operator" ? html` by <b>${e.author.by}</b>` : ` by user ${e.author.id} of its forge (${e.author.association})`;
}
/** When pi read a message, an operator's, under the state that says that it did. */
const readAtHtml = (view, e) => (view.role !== "operator" || e.state !== "delivered" || !(Object.hasOwn(e, "author") || Object.hasOwn(e, "readAt")) ? null : html`<br><small>${Number.isSafeInteger(e.readAt) ? html`pi read it ${timeHtml(e.readAt)}` : "when pi read it was not recorded"}</small>`);

/**
 * The messages an ended run got (issue #1603), for an operator, kept beside its record for as long as that is listed: its inbox is gone
 * an hour after it. Null where the run is not ended, got none, or its worker kept none, and the inbox itself is then drawn
 * while it is there. A run whose record counts messages nobody kept says so.
 */
function keptMessages(view) {
  const r = recordOf(view), got = view.data?.runMessages ?? null;
  if (view.role !== "operator" || r === null || got === null || got.continues || !runEnded(view)) return null;
  const counted = steeredCount(r);
  if (Array.isArray(got.messages) && got.messages.length > 0) {
    const rows = got.messages.map((e) => html`<tr><td><b>${Object.hasOwn(MODE_WORD, e.mode) ? MODE_WORD[e.mode] : cell(e.mode)}</b><br><small>${cell(e.source)}${e.bytes === null ? "" : `, ${sizeText(e.bytes)}`}, ${e.at === null ? "sent at a time not kept" : html`sent ${timeHtml(e.at)}`}${sentBy(view, e)}<br><span class="code" title="${e.id}">${e.id.slice(0, 8)}</span></small></td><td>${cell(e.state)}${readAtHtml(view, e)}</td></tr>`);
    return part("p-wra-inbox", "Messages it got", html`<div class="wt-wrap"><table class="wt"><thead><tr><th>Message</th><th>State</th></tr></thead><tbody>${rows}</tbody></table></div>${got.messages.some((e) => e.state === "late") ? note("Late: the run ended before the message arrived, so the agent never saw it.") : null}${note("Kept as long as this run is listed. A message's words are not kept: the audit log has their sha256.")}`);
  }
  if (Array.isArray(view.data?.inbox?.entries)) return null;
  return part("p-wra-inbox", "Messages it got", got.unreachable ? unread("Who sent them could not be read this time; the next refresh tries again.") : note(`${plural(counted, "message")}. Who sent ${counted === 1 ? "it" : "each"} and when pi read ${counted === 1 ? "it" : "them"} was not recorded.`));
}

/** The run's active recovery job, which takes its messages, or null. */
const continuesAs = (box) => (typeof box?.continuesAs === "string" && RUN_ID_RE.test(box.continuesAs) ? box.continuesAs : null);
/** The most bytes one message holds: the field's own bound, and the inbox's (`boundSteerText`). */
const STEER_MESSAGE_MAX = 8192;
const meterRow = (label, small, value, max, shown, cap) => html`<div class="meterrow"><span class="meterrow__l">${label}<small>${small}</small></span>${ui.meter({ value, max, label: `${label}: ${shown} of ${cap}` })}<span class="meterrow__v">${shown} <span>/ ${cap}</span></span></div>`;

/**
 * Why this run takes no message now, or null where it takes one: `planSteer`'s own judgement over what the inbox's read
 * says (`steerNotTaken`), then the inbox's own room, which the push judges. A key of `MESSAGE_WHY`, or `full`.
 */
export function messageNotTaken(view) {
  const box = view.data?.inbox ?? null;
  const waits = runPauseOf(view.data);
  if (waits !== null) return waits.pause.state === "waking" ? "waking" : "paused";
  if (box === null || typeof box !== "object" || box.unreachable || box.invalid) return "unread";
  if (box.found !== true) return "not-running";
  return steerNotTaken({ state: box.state ?? (view.data?.chat?.mode === "live" ? "active" : null), continues: continuesAs(box) !== null, armed: box.steer, open: box.open }) ?? (steerInboxFull(box.entries) ? "full" : null);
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
export const CHAT_ANSWERED_WORDS = "through the Assistant";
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
  return html`<p class="note">Answered by <b>${given.by}</b> ${CHAT_ANSWERED_WORDS}, ${clockHtml(given.at)}: the Assistant drafted it, and ${given.by} confirmed it on its card.</p>`;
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
 *   - live: the live transcript on the page (issue #643, an operator's) and the steer and follow-up forms, which move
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
  // Issue #1360: nor in one that ended before its container started.
  if (refusedBeforeStart(record) || neverInContainer(record)) return html``;
  const titled = (title, body) => part("p-wra-chat", title, body);

  const title = "Chat";
  if (record?.purpose === "answer-draft") return titled(title, html`<p>This draft helper takes no replies. Review and send the answer from the parked source run ${runLink(record.answerDraft?.sourceRunId)}.</p>`);
  if (chat.unreachable) return titled(title, unread("The queue could not be read (is Valkey reachable?), so whether this run can chat is unknown. The next refresh tries again."));
  const jobId = typeof view.query?.id === "string" && RUN_ID_RE.test(view.query.id) ? view.query.id : null;
  const answering = chat.state === "answered" && typeof chat.answeringJobId === "string";
  const status = html`<p>This run is ${answering ? "being answered" : chat.state === "parked" && record?.question?.cue === QUESTION_TODO_CUE ? CHAT_TODO_WORD : Object.hasOwn(CHAT_STATE_WORD, chat.state) ? CHAT_STATE_WORD[chat.state] : "unknown"}.</p>${chatAnsweredLine(view, view.data?.chatAnswered?.run, "run")}`;
  if (!record && view.data?.run?.missing !== true && chat.state === "unknown") return titled(title, html`<p>The run's chat state is unknown while its record could not be read.</p>`);
  // Issue #1239: what it waits for is on its page for every role, a viewer's without a word of it.
  // Issue #1470: a To do of either mode is drawn whole where its question is (`runQuestion`), which says it where its record
  // could not be read too, and no chat answers it.
  if (chat.mode === "reply" && record?.question?.cue === QUESTION_TODO_CUE) return html``;
  // Nor is a question that waits on its record drawn here too: one card, one box to answer in (`runQuestion`, an operator's alone, so a
  // viewer has it here).
  const request = chat.mode === "reply" ? requestOfRun(view.data) : null;
  if (view.role === "operator" && waitsOnRecord(request)) return html``;
  if (view.role !== "operator" && request !== null) return runRequestHtml(view, request);
  if (view.role !== "operator") return titled(title, html`${status}<p class="note">Chat is for operators; a viewer sees the run's status only.</p>`);
  if (chat.mode !== "live" && chat.mode !== "reply" && chat.mode !== "fork") return titled(title, html`${status}<p class="note">${typeof chat.says === "string" ? chat.says : "This run has no chat."}</p>${chatHeldBy(chat)}`);
  if (jobId === null) return titled(title, html`${status}<p class="note">Chat is for operators; a viewer sees the run's status only.</p>`);
  const readOnly = view.readOnly ? tile(...READ_ONLY) : null;
  if (chat.mode === "live") {
    const active = typeof chat.activeJobId === "string" && RUN_ID_RE.test(chat.activeJobId) ? chat.activeJobId : jobId;
    const via = active !== jobId ? note(html`The run goes on as ${runLink(active)}; its transcript is on that job's page, and a message sent here reaches it.`) : null;
    const why = messageNotTaken(view);
    const send = !canAct(view) ? null : why === null ? messageForm(jobId) : why === "unread" ? unread("The run's inbox could not be read (is Valkey reachable?), so whether it takes a message is unknown. The next refresh tries again.") : tile(...MESSAGE_WHY[why]);
    return titled("Message pi", html`${chatAnsweredLine(view, view.data?.chatAnswered?.run, "run")}${send}${readOnly}${via}`);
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
  // Issue #1567: a run whose sandbox waits has no record yet; its live facts say the same of it.
  const record = (pausedRequestOf(view.data) === null ? view.data?.run?.record : view.data?.activeRun) ?? {};
  const asked = [typeof record.flow === "string" ? `flow ${record.flow}` : null, typeof record.host === "string" && record.host !== "" ? `on ${record.host}` : null].filter((x) => x !== null).join(" ");
  const id = p.approval?.requestId ?? p.question?.id ?? null;
  // Its words and choices are the request's read, and where that has none the ones this page reads of the question or the
  // approval itself: an operator's either way.
  const read = view.data?.requestTexts ?? null;
  const own = read?.texts?.[id] ?? (typeof p.question?.text === "string" ? { text: p.question.text, ...(p.question.todoWords ? { todo: p.question.todoWords } : {}) } : Array.isArray(view.data?.approvalChoices?.choices?.[id]) ? { request: { choices: view.data.approvalChoices.choices[id] } } : null);
  const labels = view.data?.questionChoices ?? (Array.isArray(p.question?.choices) ? { choices: { [id]: p.question.choices } } : null);
  const data = { ...view.data, parkedChecks: { [p.jobId]: (isTodo(p.question) ? view.data?.todoCheck : view.data?.chatAnswer) ?? null }, requestTexts: id === null || own === null ? read : { ...read, texts: { ...read?.texts, [id]: own } }, questionChoices: labels };
  const worded = view.role !== "operator" || typeof own?.[p.approval ? "summary" : "text"] === "string";
  const where = worded ? null : view.data?.transcript?.exists === true ? html`<div data-run-question></div><p class="ny__s">Its words are the last assistant entry of <a href="#transcript">the transcript</a>.</p>` : html`<p class="ny__s">Read the question on the forge: ${targetLink(typeof record.target === "string" ? record : p, view.env)}. ${view.data?.transcript?.unreachable ? TRANSCRIPT_UNREAD_TEXT : "The live transcript is no longer kept."}</p>`;
  // The other jobs in line on its item, as its task's page names them: an operator's load reads them while the run asks.
  const line = view.data?.waiting ?? null;
  const behind = item === null || view.role !== "operator" || view.data?.waiting === undefined ? undefined : lineUnread(line) ? null : line.rows.filter((row) => row?.item === item && typeof row.jobId === "string").map((row) => row.jobId);
  // Issue #1571: an approval on its task that goes before its answer.
  const first = view.data?.answerFirst?.first ?? view.data?.chatAnswer?.first;
  const body = requestFull(first === undefined ? p : { ...p, first }, { ...view, data }, { id: "run-answer", stays: true, at: (over) => (item === null ? `/run?${new URLSearchParams({ id: p.jobId })}` : hrefTo(view, "task", { item, ...over, ...(over.do && p.question?.id ? { question: p.question.id } : {}) })), facts: { refHref: task, who: asked === "" ? null : `, ${asked}`, spentMicros: run?.settledMicros ?? null, creditMicros: run?.creditMicros ?? null, ...(behind === undefined ? {} : { behind }) } });
  return html`<div class="wf-card" id="p-wra-question"><div class="wf-card__h"><h2>${recordAnswered(p) ? "Its answer" : todoHeld(p.question, view.now) === null ? (view.role === "viewer" ? `Waits for ${anyAnswerer(view)}` : "Needs you") : "In line"}</h2>${p.question?.cueWords ? html`<span class="wf-card__sub">${recordAnswered(p) ? `${isTodo(p.question) ? "reported" : "answered"}; its run is in line` : html`${p.question.cueWords}: ${isTodo(p.question) ? todoOpenWords(p.question, view.now) : QUESTION_STATE_WORDS.open}`}</span>` : null}${task === null ? null : html`<span class="wf-card__end"><a class="btn btn--sm btn--ghost" href="${task}">Open its task${ui.icon("chev-r", { size: "sm" })}</a></span>`}</div>${where}${body}${pauseEnded(p, { ...view, data })}</div>`;
}

/** Under the request of a run that ended asking (issue #1567): why its sandbox closed or never waited. While one waits, the state card over it says so. */
function pauseEnded(p, view) {
  const pause = pauseAt(p, view);
  return pause === null || pause.live ? null : pauseHtml(pause, view, { id: p.question.id, several: (p.request?.questions ?? 0) > 1, answered: recordAnswered(p) });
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

/** What came of a To do, for every role: `way` where a person sent pi another way (issue #1745), which only an operator reads more of. */
const todoCame = (outcome) => (outcome === "way" ? "answered: a person chose another way for it" : `reported ${outcome === "cannot" ? "as something that cannot be done" : "done"}`);
/** The same of a To do (issue #1470), by what a person reported, where its words differ. */
const TODO_STATE_WORDS = Object.freeze({
  open: () => "open, for a person to do and report",
  answered: (outcome, photo) => `${todoCame(outcome)}${photo ? ", with a photo" : ""}; the new run of its flow is queued`,
  claimed: (outcome, photo) => `${todoCame(outcome)}${photo ? ", with a photo" : ""}, and its flow continued with ${outcome === "way" ? "that" : "the report"}`,
  expired: () => `expired: nobody reported it within ${QUESTION_EXPIRY_DAYS} days`,
});

/** An open one's words: while a person holds it, the day it waits for, since nobody is asked to do it before that. */
const todoOpenWords = (question, now) => { const hold = todoHeld(question, now); return hold === null ? TODO_STATE_WORDS.open() : onClock(`waits until ${todoUntilText(hold.until)}`, todoClock(hold.until)); };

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

/** A request answered on its question's record and by no chat: asked without a conversation, or a To do of either mode (issue #1470). */
export const waitsOnRecord = (request) => request?.question?.mode === "fresh" || isTodo(request?.question);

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
  if (waitsOnRecord(request)) return runRequestHtml(view, request);
  if (request !== null && view.data?.chat?.mode === "reply" && request.question) return html``;
  // Issue #1360: an answer that waits in line, with who sent it and the Withdraw its planner takes (`answeredHtml`, as its task).
  const line = answerInLine(view);
  const inLine = line === null ? null : answeredHtml(line, view);
  const asked = record?.question;
  const got = view.data?.question ?? null;
  const q = got?.question ?? null;
  if (!asked || typeof asked !== "object" || !/^[a-f0-9]{64}$/.test(asked.id ?? "")) {
    // An agent's copy of a record names no question, and its copy of a To do says where that stands and no more (`agentTodo`).
    const stood = isTodo(q) ? (q.state === "open" ? todoOpenWords(q, view.now) : Object.hasOwn(TODO_STATE_WORDS, q.state) ? TODO_STATE_WORDS[q.state](q.answer?.outcome, q.answer?.photo === true) : QUESTION_STATE_WORDS[q.state]) : undefined;
    if (stood === undefined) return inLine === null ? html`` : part("p-wra-question", line.reason === "awaiting-approval" ? "Its approval" : "Its question", inLine, { end: taskButton(view, workItemOfRun(record)) });
    return part("p-wra-question", "Its question", html`<p><b>${q.cueWords}</b>: ${stood}.</p>${[onClock(todoStandsText(q, view.now), todoClock((todoHeld(q, view.now) ?? todoCameBack(q, view.now))?.until)), returnedHtml(q, view.now)].filter((s) => s !== null).map(note)}`);
  }
  // The state THIS run reads (`questionStateForRun`): asked again by a later run, its ask is no longer the one waiting.
  const read = got?.unreachable ? "unreachable" : got?.newer ? "newer" : q === null ? "unknown" : questionStateForRun(q, asked);
  const state = read === "expired" && q?.closed?.cause === "unclaimed" ? "unclaimed" : read === "claimed" && q?.lost === true ? "lost" : read;
  // Issue #1470: a To do is reported, so its states say that and what came of it, a closed word.
  const todo = isTodo(q);
  const words = todo && state === "open" ? todoOpenWords(q, view.now) : todo && Object.hasOwn(TODO_STATE_WORDS, state) ? TODO_STATE_WORDS[state](q.answer?.outcome, q.answer?.photo === true) : Object.hasOwn(QUESTION_STATE_WORDS, state) ? QUESTION_STATE_WORDS[state] : "not known";
  const cue = q?.cueWords ?? null;
  const cause = q?.closed?.agent === true ? QUESTION_AGENT_CANCEL : q?.closed?.cause && Object.hasOwn(QUESTION_CAUSE_WORDS, q.closed.cause) ? QUESTION_CAUSE_WORDS[q.closed.cause] : "";
  const next = typeof q?.answer?.continuation === "string" && RUN_ID_RE.test(q.answer.continuation) ? q.answer.continuation : null;
  // A set (issue #1566) is asked and answered as one: each of its questions, and whether it stands in the answer that was sent.
  const set = view.role === "operator" && Array.isArray(q?.set) && q.set.length > 0 ? q.set : null;
  const asks = Number.isSafeInteger(q?.askCount) ? html`${set === null ? null : html`${setWord(set)}, `}${q.askCount === 1 ? "once" : `${count(q.askCount)} times`}${todo ? ": its report starts a new run of the flow that asked" : q.mode === "fresh" ? ", without a saved conversation: an answer starts a new run of its flow" : ", in a saved conversation the reply resumes"}` : null;
  const item = typeof q?.target === "string" ? targetLink({ kind: q.kind, target: q.target }, view.env) : null;
  // Issue #1566: of a set, which one it was of all this task asked under that name: each is another round for a person.
  const sets = asked.role === "ask" && record?.request?.questions !== undefined && Number.isSafeInteger(asked.generation) && Number.isSafeInteger(q?.generation) && q.generation >= asked.generation
    ? note(`${plural(record.request.questions, "question")} at once: set ${count(asked.generation)} of ${count(q.generation)} this task has asked so far.`) : null;
  const facts = [["Asked", asks], ["State", html`<span>${inLine !== null && state === "open" ? "answered; its run is in line" : words}${cause ? html` ${cause}` : null}${state === "claimed" && next !== null ? html`, as ${runLink(next)}` : null}</span>`], ["This run", Object.hasOwn(QUESTION_ROLE_WORDS, asked.role) ? QUESTION_ROLE_WORDS[asked.role] : null], ["On", item]].filter(([, value]) => value !== null);
  // Its words, an operator's only: a set's stand in its questions.
  const text = view.role === "operator" && set === null && typeof q?.text === "string" && q.text !== "" ? html`<blockquote class="ny__q"><p>${q.text}</p></blockquote>` : null;
  const setState = ["answered", "claimed", "lost"].includes(state) || inLine !== null ? "in the answer" : state === "open" ? "not answered yet" : "not answered";
  const questions = set === null ? null : html`<div class="wt-wrap"><table class="wt"><thead><tr><th>Question</th><th>State</th></tr></thead><tbody>${set.map((one) => html`<tr><td><b>${one.name}</b><br>${one.question}</td><td>${setState}</td></tr>`)}</tbody></table></div>`;
  // Issue #1165: a choice question's choices, each key with its label (model text, escaped), and the one taken: an
  // operator's view only, as the question's copy is. A viewer reads the cue's words above and nothing of the choices.
  const choices = view.role === "operator" && Array.isArray(q?.choices) && q.choices.length > 0 ? html`<p class="wf-hint">The choices it offered</p><ul class="ny__list">${q.choices.map((c) => html`<li><span class="code">${c.key}</span> ${c.label}${q.answer?.choice === c.key ? html`, <b>chosen</b>` : null}</li>`)}</ul>` : null;
  // Issue #1470: what was asked and what a person reported of it, an operator's: the reference and the note are in no other place.
  const told = view.role === "operator" && todo && q?.todoWords ? todoReportedHtml(q.todoWords, view.now, typeof q.id === "string" ? q : null) : null;
  // Answered and not yet claimed: Withdraw stops the new run its answer queued, as a cancel of that run does (issue #1436).
  // One whose new run's job is gone (issue #1357) is withdrawn too: nothing else ends it. Where the planner takes it, alone.
  const stop = inLine === null && state !== "open" && canAct(view) && q !== null && typeof q.id === "string" && Number.isSafeInteger(q.generation) && questionWithdrawRefusalOf(q, asked.generation ?? q.generation, q.lost === true) === null ? html`${note(state === "lost" ? (todo ? TODO_LOST_STOP : QUESTION_LOST_STOP) : todo ? TODO_REPORTED_STOP : QUESTION_ANSWERED_STOP)}${formHtml(ui.questionWithdrawForm({ questionId: q.id, generation: q.generation, ...(todo ? { label: "Withdraw the To do" } : {}) }))}` : null;
  const returned = state === "open" ? returnedHtml(q, view.now) : null;
  const handled = view.role === "operator" ? handledHere(view.data?.requestHandled, asked) : null;
  const body = html`${chatAnsweredLine(view, view.data?.chatAnswered?.question, "question")}${handled === null ? null : handledLine(handled)}${inLine}${returned === null ? null : note(returned)}${text}${props(facts)}${sets}${questions}${choices}${told}${stop}`;
  return part("p-wra-question", todo ? "Its To do" : "Its question", body, { sub: state === "open" && inLine === null ? cue : null, end: taskButton(view, workItemOfRun(typeof q?.target === "string" ? q : record)) });
}

/** The way to the task a question stands on, where it is answered; nothing where its item is none. */
function taskButton(view, item) {
  const href = item === null ? null : hrefTo(view, "task", { item });
  return typeof href === "string" ? html`<a class="btn btn--sm btn--ghost" href="${href}">Open its task${ui.icon("chev-r", { size: "sm" })}</a>` : null;
}

/** The request of this run whose answer waits in line, as its task draws one, or null. */
function answerInLine(view) {
  const chat = view.data?.chat ?? null;
  if (chat?.state !== "answered" || typeof chat.answeringJobId !== "string" || !RUN_ID_RE.test(chat.answeringJobId)) return null;
  const p = requestOfRun({ ...view.data, chat: { ...chat, mode: "reply" } });
  return p === null ? null : { ...p, answering: chat.answeringJobId };
}

/** Why the message form is not there, its title and its sentence, by the planner's own reason (`steerNotTaken`) and the inbox's room. */
export const MESSAGE_WHY = Object.freeze({
  "not-armed": Object.freeze(["Not steer-armed", "Its automation takes no messages: watch it instead."]),
  "not-running": Object.freeze(["It takes no message", "Only a running job reads one."]),
  "not-open": Object.freeze(["It takes no message now", "It has not started its loop yet, it has finished, or its venue cannot deliver one."]),
  // Issue #1567: nothing in a paused container runs, so a message would lie there until the question is answered.
  paused: Object.freeze(["It takes no message now", "Its sandbox waits, and nothing in it reads a message. The answer to its question wakes it."]),
  waking: Object.freeze(["It takes no message now", "pi just took the answer. It takes messages again once it is back at work."]),
  full: Object.freeze(["Its inbox is full", `It takes no more messages: ${STEER_FULL_TEXT}.`]),
});
export const READ_ONLY = Object.freeze(["Read-only", "This console is read-only, so it sends nothing."]);

/**
 * The message form of a run that takes one (issue #646): a steer or a follow-up, one `steer` action whose `mode` a person picks.
 * Drawn by the Inbox panel, or by the Chat panel when it shows a live run (issue #647), never by both (`chatDrawsSteer`).
 */
function messageForm(jobId) {
  const kind = (value, label, on) => html`<label><input type="radio" name="steer-kind" value="${value}" data-key="mode"${on ? html` checked` : null}>${label}</label>`;
  return formHtml(html`<form class="act" data-action="steer" autocomplete="off">${ui.hiddenFields([["jobId", jobId]])}<div class="mg-b"><textarea class="textarea" id="steer-text" name="text" rows="1" required maxlength="${STEER_MESSAGE_MAX}" aria-label="A message to pi" placeholder="Message pi"></textarea>${ui.btn({ type: "submit", kind: "answer", icon: "comment", label: "Send" })}</div>
    <div class="mg-k"><span class="wf-hint">pi reads it</span><div class="seg" role="radiogroup" aria-label="When pi reads it">${kind("steer", "after its tool calls now", true)}${kind("followUp", "when it would stop", false)}</div></div></form>`);
}

/** Whether the Chat panel draws the message form (so the Inbox panel does not): a live run an operator can steer now. */
function chatDrawsSteer(view) {
  const jobId = view.query?.id;
  return view.data?.chat?.mode === "live" && canAct(view) && typeof jobId === "string" && RUN_ID_RE.test(jobId) && messageNotTaken(view) === null;
}

// ---- after it ends (issues #642 and #648) ----------------------------------------------------------------------------

/** The task pi-dispatch keeps itself that a run was for (issue #1358), or null: its words and what it changed are on that task's page, and so is its next run. */
export const ownTaskOf = (r) => (r?.kind === "local" && localShort(r.target) !== null ? r.target : null);
export const ownTaskLink = (view, item, kind = ["sm", "primary"]) => ui.btn({ href: hrefTo(view, "task", { item }) ?? `/tasks/${encodeURIComponent(item)}`, label: "Open its task", kind, icon: "chev-r" });

/**
 * Why this run cannot be run again, the planner's own sentence, or null: that it still goes on (`noNextRun`, over this load's own
 * read of the queue), then the fleet's check (`data.rerunCheck`, `judgeRerun`), and where that was not read what the record alone
 * says (`rerunRefusalOf`), the planner's first question.
 */
export function rerunRefusal(r, view) {
  const goesOn = noNextRun(view.data);
  if (goesOn !== null) return goesOn;
  const check = view.data?.rerunCheck ?? null;
  return typeof check?.refusal === "string" ? check.refusal : check?.ok === true ? null : rerunRefusalOf(r, view.now);
}

/** What one start holds and what today has left for it, as its preview says them (`reserveText`, and `leftText` since issue #1603). */
const reservesText = (reserve, left) => [reserveText(reserve ?? null) ?? "The preview says what it holds.", leftText(left)].filter((t) => t !== null).join(" ");
const refOf = (r) => (typeof r.model === "string" && r.model !== "" ? `${typeof r.provider === "string" ? `${r.provider}/` : ""}${r.model}` : null);

/** Run again (the card's `p-wra-rerun`): what it starts, when, with which model and what it may hold, then the one button. Solid on an ended run's page alone: what puts a refusal right, or an answer, comes first on the others. */
function rerunCard(r, view) {
  const own = ownTaskOf(r);
  if (own !== null) return part("p-wra-rerun", "Run again", html`${note("It is run again on its task, with what you say to pi, from the folder or from what it changed.")}<div class="tk__acts">${ownTaskLink(view, own)}</div>`);
  const check = view.data?.rerunCheck?.ok === true ? view.data.rerunCheck : null;
  // Issue #1126: "Run after" on a forge or cron run's re-run, which reads the item or the trigger again at its date. Left
  // empty, it re-runs now. A forge run reads its item again at the date; a cron run (`repeat:` from the scheduler, `manual:`
  // by hand, as the planner tells them) its trigger.
  const cron = cronRunOf(r.jobId) !== null;
  const forge = isForgeKind(r.kind);
  const starts = cron ? "its trigger once, as the triggers file reads now" : forge ? html`a new run on ${targetLink(r, view.env)}, with its automation as it reads now` : "the same skill and task again, in its folder";
  const ran = refOf(r);
  const model = check === null ? null : html`<span>${typeof check.poolName === "string" ? `drawn again from ${poolTitleOf(check.poolName)} when it starts` : check.pool !== null && check.pool !== undefined ? `drawn again from its pool of ${check.pool} when it starts` : typeof check.model === "string" ? html`<span class="code">${check.model}</span>` : "the deployment's default"}</span>${ran === null ? null : html`<span class="wf-hint">This run used <span class="code">${ran}</span></span>`}`;
  const after = !forge && !cron ? null : [html`<label for="rerun-after">Run after</label>`, html`${ui.input({ id: "rerun-after", name: "after", placeholder: "now, or 2026-12-01T08:00Z", autocomplete: "off", spellcheck: false, describedBy: "rerun-after-hint" })}<span class="wf-hint" id="rerun-after-hint">A day alone is 00:00 UTC. It reads ${cron ? "the trigger" : "the item"} again at that moment; empty runs it now.</span>`];
  const rows = [["Starts", html`<span>${starts}</span>`], after, model === null ? null : ["Model", model], ["Reserves", html`<span>${reservesText(check?.reserve, check?.left)}</span>`], ["Undo", "cancels the new run before it starts"]].filter((row) => row !== null);
  return part("p-wra-rerun", "Run again", html`${formHtml(ui.actForm({ action: "rerun", hidden: [["jobId", r.jobId]], label: "Run again", kind: runEnded(view) && !piMayGoOn(r) ? "primary" : ["paid"], icon: "rerun", fields: props(rows) }))}${isSchedulerJobId(r.jobId) ? note(html`A cron run is fired again with Fire now on its trigger's page, as the trigger reads now.`) : null}`);
}

/**
 * Let pi go on (issue #1778, the WorkAgentTask card's `p-wat-over`): on a run of another agent alone, or one refused for it. A person's choice, since pi draws from another limit
 * and gets none of the talk. Offered where the run can run again, and where a pool has a share of its model with pi.
 */
function piGoesOnCard(r, view) {
  if (!piMayGoOn(r) || ownTaskOf(r) !== null) return null;
  const other = otherAgentOf(r) ?? "another agent";
  if (view.data?.rerunCheck?.pi === false) return part("p-wra-pi", "Let pi go on", note(html`Its pool has no share of a model with pi, so pi can't go on with it. <a class="link" href="${hrefOf("models")}">Give pi a share</a> first.`));
  return part("p-wra-pi", "Let pi go on", html`<p class="ask1__t">pi gets the task and what stands in its files now. ${neverInContainer(r) ? null : html`It does not get the talk of ${other}, so it reads the code again. `}It draws from another limit than ${other}.</p>${formHtml(ui.actForm({ action: "rerun", hidden: [["jobId", r.jobId], ["agent", "pi"]], label: "Let pi go on", icon: "play" }))}${note("Its follow-ups stay with pi.")}`);
}

/** Why a fork is not offered, by the code its reader or its planner answers: a title and a sentence. */
export const FORK_WHY = Object.freeze({
  "fork-never-started": Object.freeze(["Nothing to fork", "It ended before its container started, so nothing goes on from it, whatever an earlier try of it saved."]),
  "fork-source-store-unset": Object.freeze(["No session to fork", "This host keeps no saved sessions (PI_SESSIONS_DIR is not set)."]),
  "fork-source-missing": Object.freeze(["No session to fork", "No saved session of this run is on this host."]),
  "fork-source-base-missing": Object.freeze(["No session to fork", "Its session is saved, and the files it started from no longer are."]),
  "fork-source-unavailable": Object.freeze(["Fork not known now", "Its saved session could not be read. The next refresh tries again."]),
  "fork-source-unreadable": Object.freeze(["Fork not known now", "Its saved session could not be read on this host."]),
  "fork-source-corrupt": Object.freeze(["No session to fork", "Its saved session is damaged, or was saved by another release."]),
  "fork-source-expired": Object.freeze(["Session expired", `A run can be forked for ${FORK_SOURCE_LIMITS.ttlMs / 86_400_000} days after it saved its session.`]),
  "openshell-fork-unsupported": Object.freeze(["Fork not on this venue", "A run on openshell cannot be forked."]),
  "fork-no-point": Object.freeze(["No point to fork from", "Its session is saved, and the files at no point of it are."]),
  "fork-unsafe-extensions": Object.freeze(["No session to fork", "The repository holds pi extensions of its own, so its files are not kept for a fork."]),
  "fork-target-unsupported": Object.freeze(["Fork not offered", "Only a run on an issue can be forked, since a fork opens a pull request of its own for it."]),
  "fork-replicas-unsupported": Object.freeze(["Fork not offered", "Its automation races several attempts at once, and a fork goes on from one alone."]),
  "fork-await-input-unsupported": Object.freeze(["Fork not offered", "Its automation may wait for an answer while it runs, which a fork cannot."]),
  "fork-pool-not-allowed": Object.freeze(["Fork not offered", "None of the models its automation draws from is on the allowed list."]),
  "fork-reserve-invalid": Object.freeze(["Fork not offered", "The deployment's dollar setting does not parse, so what it would hold cannot be said."]),
  "fork-trigger-changed": Object.freeze(["Fork not offered", "Its automation changed since this run started."]),
  "fork-trigger-unavailable": Object.freeze(["Fork not offered", "Its automation is not in the triggers file as it reads now."]),
});

/** Why a run's session was not saved for a fork, by its record's closed reason (`forkArchiveFact`): the end of one sentence. */
export const FORK_NOT_SAVED = Object.freeze({
  capacity: "the store for saved sessions was full",
  "store-full": "the store for saved sessions was full",
  "store-unreadable": "the store for saved sessions could not be read",
  busy: "another run was saving its session then",
  "unsafe-extensions": "the repository holds pi extensions of its own",
  "base-too-large": "the files it started from are larger than the store keeps",
  timeout: "saving it took too long",
  invalid: "what it left could not be checked",
  immutable: "another session was saved for this run before",
  "not-completed": "the run did not complete",
  "transcript-unavailable": "its transcript could not be read",
  "checkpoint-unavailable": "its files could not be saved",
  unavailable: "the worker recorded no reason",
});

/**
 * Whether run `r` can be forked, as its planner judges it: `{ ok: true, points, check }`, or `{ ok: false, title, text }`. The saved
 * session (`data.forkPoints`, `readForkPoints`) and what a re-run and a fork of it are refused for (`data.rerunCheck`,
 * `judgeRerun` and `judgeFork`). Every link to the form asks here.
 */
export function forkOffer(r, view) {
  const no = (code) => { const [title, text] = Object.hasOwn(FORK_WHY, code) ? FORK_WHY[code] : ["Fork not offered", `Its saved session cannot be forked (${code}).`]; return { ok: false, title, text }; };
  const goesOn = noNextRun(view.data);
  if (goesOn !== null) return { ok: false, title: "Fork not offered", text: refusalText(goesOn) };
  if (neverInContainer(r)) return no("fork-never-started");
  const points = view.data?.forkPoints ?? null;
  if (points?.ok !== true) return r.forkSource?.saved === false ? { ok: false, title: "No session to fork", text: `Its session was not saved for a fork: ${FORK_NOT_SAVED[forkArchiveFact(r.forkSource).reason]}.` } : no(typeof points?.refusal === "string" ? points.refusal : "fork-source-missing");
  const entries = points.entries.filter((e) => e.positions?.length);
  if (entries.length === 0) return no("fork-no-point");
  const refusal = rerunRefusal(r, view);
  if (refusal !== null) return { ok: false, title: "Fork not offered", text: `A fork starts as a re-run does. ${refusalText(refusal)}` };
  const check = view.data?.rerunCheck?.ok === true ? view.data.rerunCheck : null;
  return typeof check?.fork?.refusal === "string" ? no(check.fork.refusal) : { ok: true, points: entries.flatMap((e) => e.positions.map((position) => ({ id: e.id, position, role: e.role ?? e.type }))), check };
}

/** Fork (the card's `p-wra-fork`): only exact retained points are selectable, and their ids carry no transcript text into the page. */
function forkCard(r, offer, solid) {
  const { points, check } = offer;
  // An automation whose list no longer holds the run's own model: its planner refuses a fork nobody picked a model for.
  const pick = check?.fork?.listed === false;
  const label = (id, words) => html`<label for="${id}">${words}</label>`;
  const model = check?.fork?.model ?? null, models = Array.isArray(check?.fork?.models) ? check.fork.models : null;
  const [provider, name] = model === null ? [null, null] : [model.slice(0, model.indexOf("/")), model.slice(model.indexOf("/") + 1)];
  const rows = [
    [label("fork-point", "From"), ui.select({ id: "fork-point", name: "point", options: points.map((p) => ({ value: `${p.id}:${p.position}`, label: `${p.position} ${p.id} (${p.role})` })) })],
    [label("fork-provider", "Provider"), ui.input({ id: "fork-provider", name: "provider", placeholder: pick ? null : provider, required: pick, autocomplete: "off", spellcheck: false })],
    [label("fork-model", "Model"), html`${ui.input({ id: "fork-model", name: "model", placeholder: pick ? null : name, required: pick, autocomplete: "off", spellcheck: false })}${models === null ? null : html`<span class="wf-hint">${pick ? `${model === null ? "Its automation draws one of several models, and this run does not say which it drew" : `Its automation no longer lists ${model}`}. Pick one: ${models.join(", ")}.` : `One of ${models.join(", ")}.`}</span>`}`],
    [label("fork-thinking", "Thinking"), ui.select({ id: "fork-thinking", name: "thinking", options: [{ value: "", label: "as its session has it" }, ...FORK_THINKING_LEVELS] })],
    [label("fork-message", "Message"), ui.textarea({ id: "fork-message", name: "message", rows: 2, maxlength: 16_384, placeholder: "What pi does differently from there" })],
    ["Kept apart", html`<span>a new branch and pull request; the original run stays as it is</span>`],
    ["Reserves", html`<span>${reservesText(check?.fork?.reserve, check?.fork?.left)}</span>`],
  ];
  const [first] = points;
  return part("p-wra-fork", "Fork", html`${formHtml(html`<form class="act" id="run-fork" data-action="run-fork" autocomplete="off">${ui.hiddenFields([["jobId", r.jobId]])}${props(rows)}<div class="tk__acts">${ui.btn({ type: "submit", label: "Preview the fork", kind: solid ? "primary" : ["paid"], icon: "rerun" })}</div></form>`)}${ui.fallback([["pi-dispatch", "chat", r.jobId, "--fork-as-job", "--entry", first.id, ...(first.position === "at" ? ["--position", "at"] : [])]], { host: "It asks this console for the same preview." })}`);
}

/**
 * Run again and Fork, where their planners take this run, then why each is not offered (the card's `p-wra-states`): the reasons
 * that are true of this run, in the words of the check that refuses it. That an ended run takes no message stands beside another
 * reason and never alone, since the page says that it ended; and of a run that stopped to ask a person it is not said at all.
 */
export function runActionsPanel(view) {
  const r = recordOf(view);
  if (!r || view.role !== "operator" || !RUN_ID_RE.test(r.jobId ?? "")) return html``;
  const unsure = runActionsUnread(view.data) ? unread("Whether this run can go again or be forked could not be read; the preview checks again.") : null;
  const states = (tiles) => (tiles.length === 0 && unsure === null ? null : part("p-wra-states", "When these are not offered", html`${unsure}${tiles.length === 0 ? null : html`<div class="stts">${tiles.map(([title, text]) => tile(title, text))}</div>`}`));
  if (view.readOnly) return html`<div class="wf-stack">${states([READ_ONLY])}</div>`;
  const goesOn = noNextRun(view.data);
  if (goesOn !== null) return html`<div class="wf-stack">${states([["Run again and Fork", refusalText(goesOn)]])}</div>`;
  const rerun = ownTaskOf(r) !== null ? null : rerunRefusal(r, view);
  const fork = forkOffer(r, view);
  const ended = view.data?.chat?.state === "finished" && !ASKING.includes(recordReason(r)) ? [["No message", `It has ended, so nothing reads one.${fork.ok ? " A fork takes one with it." : ""}`]] : [];
  const why = [...(rerun === null ? [] : [["Not offered for a re-run", refusalText(rerun)]]), ...(fork.ok ? [] : [[fork.title, fork.text]])];
  return html`<div class="wf-stack">${rerun === null ? piGoesOnCard(r, view) : null}${rerun === null ? rerunCard(r, view) : null}${fork.ok ? forkCard(r, fork, runEnded(view)) : null}${states(why.length === 0 ? [] : [...ended, ...why])}</div>`;
}
