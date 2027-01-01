/**
 * One request in full (issue #1357, the WorkTaskCalm card; #1239's order): a question or an approval pi asked, with every way to
 * answer it, as the task's own page and the run page of the run that asked draw it. The item itself is the Needs you part
 * every page shares (`needs-you.mjs` `needItemHtml`, size full), its facts Home's own (`overview.mjs` `needsItemsOf`); this
 * module adds what only a request's own page has: the one form with each choice and what it does, a box for a person's own
 * words, a drafted answer, why an answer cannot be given here, and what became of one that was given.
 *
 * EVERY ANSWER IS AN ACTION THAT WAS THERE: `parked-answer` for a run that keeps its conversation (a choice, words, approve,
 * decline, a question back, a draft's text), `question-answer` for a question a skill asked without one, `question-withdraw`
 * where its item needs it no more, `approval-end` for an approval its trigger left behind, and `answer-withdraw`, which takes
 * an answer back until its run starts. Each opens its preview, and nothing is sent before a Confirm.
 *
 * THE FORM FOLLOWS THE PLANNER'S CHECK (`data.parkedChecks`, `parkedAnswerCheck`). A refusal draws the planner's own sentence
 * and where to answer instead, since a box that refuses after the words are typed wastes them. A check that could not be
 * read says so and leaves the form: the planner judges again before anything is sent.
 *
 * WHAT A ROLE SEES (REQ-CONSOLE-SECURITY (l)). Words, choices, effects, pi's suggestion, drafts, names and forms are an
 * operator's on a console that takes changes; a read-only console draws the ask without its choices; a viewer, and an
 * agent's page, get the kind, the priority, how long it has waited and how many of each part pi sent.
 */
import { answerFirstText } from "@edgehero/pi-dispatch/approval-first";
import { parkedVerdictOf } from "@edgehero/pi-dispatch/chat-mode";
import { formatMicros } from "@edgehero/pi-dispatch/money";
import { QUESTION_TODO_CUE } from "@edgehero/pi-dispatch/question-contract";
import { questionSetOf } from "@edgehero/pi-dispatch/question-set";
import { isTodo, todoWay } from "@edgehero/pi-dispatch/question-todo";
import { onClock } from "../when.mjs";
import { questionSetForm } from "../question-set-part.mjs";
import { CHANGE_WORDS, changeWays, declinedSays } from "../protected-change-part.mjs";
import { isProtectedChange } from "../../protected-change-view.mjs";
import { keepBox } from "../project-keep.mjs";
import { TODO_WORDS, returnedHtml, todoReportFacts, todoClock, todoPlace, todoReportedText, todoUntilText, todoWays, todoWordsOf } from "../todo-part.mjs";
import { TODO_WAY_WORDS, todoReportDone } from "../todo-ways.mjs";
import { forgeLinkOf, questionOpenSince } from "../../read-model.mjs";
import { askedAgainAt, waitingSinceOf, workItemOfRun } from "../../work-view.mjs";
import { comesFirst, runPauseOf, waitsPaused } from "../pause-part.mjs";
import { answeredWords, capitalised, FORGE_LABELS, shortItem, shortRef } from "../../words.mjs";
import { FOLDER_ASK_WORDS, inFolder, nothingSoFar, startFold } from "../folder-question-part.mjs";
import { html, linesOf } from "../html.mjs";
import * as ui from "../kit.mjs";
import { NEED_WHY, approvalEndForm, askerWord, byAgent, endWords, endsOf, foldHtml, heldHostsText, needItemHtml, requestDetailsOf } from "../needs-you.mjs";
import { tableFacts, withTableLinks } from "../request-table.mjs";
import { councilBeside, councilFactHtml, councilFold, councilHref, councilOutcomeText, councilVotes } from "../council-part.mjs";
import { explainWait, waitContextOf, waitShort } from "../wait-words.mjs";
import { ANSWERER_PASS_WORDS, draftDecidedHtml, draftFactsHtml, offeredAnswerDraft, standingAnswerEditor } from "./answerer.mjs";
import { RUN_ID_RE, canAct, changesOffered, count, moneyHtml, plural, clockHtml, exactTimeHtml, withCreditHtml } from "./common.mjs";
import { COUNCILS_UNREAD_TEXT, askItemOf, hrefTo, needsItemsOf } from "./overview.mjs";
import { titleOf } from "./tasks.mjs";
import { PARKED_FRESH_QUESTION_WHERE, PARKED_QUESTION_WHERE, expiryFromText, questionStateText } from "./parked.mjs";

/** The page's words for a request, the WorkTaskCalm card's, for the ledger and the tests. */
export const REQUEST_WORDS = Object.freeze({
  // Issue #1872: what a person reads once they said that it is done.
  didIt: "You did it",
  goesOn: "pi looks, and goes on",
  inLine: "in line",
  waited: "it waited for this",
  asksOnce: (many) => `pi asks once more${many ? ", for that one alone" : ""}.`,
  elsewhere: "This question cannot be answered here",
  elsewhereApproval: "This approval cannot be decided here",
  somethingElse: "Something else",
  somethingElseDoes: "Your words go to pi as the answer for this task.",
  words: "Your words, if you choose Something else",
  answer: "Your answer, as the reply on the issue",
  why: "Reason for declining, if you want to say",
  back: "Your question, if you ask one back",
  askBack: "Ask a question back",
  send: "Send answer",
  decide: "Decide",
  preview: "Preview the answer",
  resume: "Opens a preview first. pi goes on after each answer, as a new run in the same session.",
  later: "This question waits its turn",
  fresh: "Opens a preview first. The answer starts a new run of the flow that asked, with the question and your answer.",
  // Issue #1567: the same three where the sandbox that asked still waits.
  waits: "Opens a preview first. pi goes on in the same sandbox, from where it stopped. If that closes first, a new run starts.",
  waitsYes: "pi goes on with your yes.",
  waitsNo: "pi goes on with your no.",
  terminal: "Or answer from your own pi",
  cannotTitle: "What an approval cannot do",
  council: "Council",
  drafted: "Drafted for you",
  opened: "Opened, the draft fills your answer",
  keep: "Keep it as a standing answer, so the next draft can cite it",
  onlyYou: "Only you send it. Don't draft these proposes a narrower rule, without this category, for you to confirm.",
  // Issue #1416: hosts pi asks to reach. Nothing but this press opens one, and the page says so beside it.
  hosts: "Hosts it asks to reach",
  hostsSend: "Allow and answer",
  hostsDoes: ["One press, after a preview: they go on the list of the automation that goes on with this, and pi is told so. Nothing is open before that.", "They stay on that list until a person takes them off, on Fleet > Network.", "An answer in your own words opens nothing, and neither does a comment, an answer rule or a council."],
  noUndo: "No undo: pi has your answer and goes on with it.",
  noUndoReport: "No undo: pi has your report and goes on with it.",
  withdraw: "Withdraw",
  stop: "Withdraw the question",
  stopDoes: "Its item needs no answer any more. The question closes, and nothing starts.",
  checkUnread: "Whether it can be answered here could not be read; the preview checks again.",
  choicesUnread: "Its choices could not be read here. Reload the page, answer in your own words, or answer on its item with the comment phrase, /choose and a key.",
});

/** What an approval cannot do, by the gates' own rules (`approval-policy.mjs`): folded under every approval. */
export const APPROVAL_LIMITS = Object.freeze([
  Object.freeze(["Raise past a limit.", "The raise is for one run, inside what its automation declares and every project, scoped and deployment limit."]),
  Object.freeze(["Allow a deploy or another outside action.", "Such a gate is advisory: pi reads your answer, and the worker enforces nothing and grants no permission."]),
  Object.freeze(["Push to the default branch, or hold a pull request back.", "A gate that asks for either is refused until pi-dispatch can enforce it."]),
  Object.freeze(["Merge.", "Merging is never a gate."]),
]);

/**
 * Why a request may not be answered here, beside the planner's own sentence for this one (`parkedAnswerRefusalOf`'s kinds).
 * `pull` and `trigger` are a question's alone and `terms` an approval's: an approval is decided on a pull request too, by the
 * trigger that asked, so none of another kind's reasons stands beside it.
 */
export const CANNOT_REASONS = Object.freeze([
  Object.freeze(["data", "Its data is gone.", "The queue keeps a run's data for 31 days, and a reply is built from it: answer on the forge."]),
  Object.freeze(["pull", "It asked on a pull request.", "Its reply must carry the automation's phrase: answer on the pull request."]),
  Object.freeze(["trigger", "No comment automation.", "Nothing on its project watches comments, or it keeps no session, so a reply resumes nothing here or on the forge."]),
  Object.freeze(["terms", "Its automation changed or moved.", "Its gates, limits or deadline are not the ones pi asked under: put it back to decide, or end the request, and the task can run again."]),
  Object.freeze(["newer", "A newer release.", "A newer pi-dispatch queued it: answer it from a console of that release."]),
  Object.freeze(["unread", "The queue was not read.", "Nothing was queued: try again."]),
]);
/** Which of them the planner's sentence is, so the list beside it holds the others. */
const CANNOT_KINDS = Object.freeze([[/no longer holds/, "data"], [/pull request/, "pull"], [/newer pi-dispatch/, "newer"], [/changed or moved/, "terms"], [/comment trigger|run\.resume|names no flow/, "trigger"]]);
const cannotKind = (said) => CANNOT_KINDS.find(([re]) => re.test(said))?.[1] ?? null;

const ID_RE = /^[a-f0-9]{64}$/;
const own = (map, key) => (map !== null && map !== undefined && typeof map === "object" && typeof key === "string" && Object.hasOwn(map, key) ? map[key] : null);
const operatorOf = (view) => view?.role === "operator";
/** A sentence of the agent's with one full stop at its end, whether it wrote one or not. */
const stop = (text) => `${String(text ?? "").replace(/[.\s]+$/, "")}.`;
const code = (text) => html`<span class="code">${text}</span>`;
const runLinkOf = (view, id) => (typeof id === "string" && RUN_ID_RE.test(id) && hrefTo(view, "run", { id }) !== null ? html`<a class="link code" href="${hrefTo(view, "run", { id })}">${id}</a>` : code(String(id)));

/** How many of each part pi sent (the parked row's own counts), "2 blocks, 3 details", or null where the request held none. */
export function requestCountsText(request) {
  if (request === null || typeof request !== "object") return null;
  const said = [["questions", "question"], ["blocks", "block"], ["choices", "choice"], ["details", "detail"], ["images", "image"], ["links", "link"]]
    .filter(([key]) => Number.isSafeInteger(request[key]) && request[key] > 0)
    .map(([key, word]) => plural(request[key], word));
  return said.length === 0 ? null : said.join(", ");
}

/** The link a request is answered at on its forge, as a button, or null where its item has no page there. */
function forgeButton(p, view, label, kind = ["sm"]) {
  const href = typeof p?.target === "string" ? forgeLinkOf(p, view.env ?? {}) : null;
  if (typeof href !== "string") return null;
  try {
    return ui.outLink({ href, label: html`${ui.icon("globe", { size: "sm" })}${label} on ${FORGE_LABELS[p.kind] ?? "its forge"}`, btn: kind });
  } catch {
    return null;
  }
}

/**
 * The request of a run whose sandbox waits for its answer (issue #1567), as the same row, or null. That run is not over, so it has no
 * record: its question is what says that it asked, on what and when. It is this wait's own alone: one asked again since is another.
 */
export function pausedRequestOf(data) {
  const waits = runPauseOf(data), question = data?.question?.question ?? null;
  if (waits?.own !== true || question === null || question.id !== waits.pause.id || question.generation !== waits.pause.generation) return null;
  if (question.state !== "open" || question.mode !== "fresh" || question.askedRunId !== data.questionPauses.of) return null;
  const answering = data.questionAnswering ?? null, asked = Number.isSafeInteger(question.askedAt) ? question.askedAt : waits.pause.since;
  return { ...(answering === null ? {} : { answering: answering.jobId, answeringBy: answering.by ?? null }), kind: question.kind ?? null, target: typeof question.target === "string" ? question.target : null, jobId: question.askedRunId, project: typeof data.activeRun?.project === "string" ? data.activeRun.project : null, parkedAt: asked, ...(Number.isSafeInteger(asked) ? { waitingSince: Math.min(questionOpenSince(question), asked) } : {}), answered: false, chainCount: null, pendingScan: { jobId: null }, reason: "awaiting-input", ...(data.council ? { council: data.council } : {}), question, request: Array.isArray(question.set) && question.set.length > 0 ? { questions: question.set.length } : null };
}

/**
 * The request a run waits on, from its own page's data (issue #1239), as the parked row every request here is drawn from; or
 * null for a run that waits on none. Its record says what it asked, and the run page's Chat facts whether it still waits: a
 * question asked without a conversation waits while its record is open and its current ask is this run's.
 */
export function requestOfRun(data) {
  const waiting = pausedRequestOf(data);
  if (waiting !== null) return waiting;
  const record = data?.run?.record ?? null;
  if (record === null || typeof record !== "object" || typeof record.jobId !== "string") return null;
  const question = data.question?.question ?? null;
  // Issue #1470: a To do of either mode waits on its record, as a question asked without a conversation does.
  const fresh = (question?.mode === "fresh" || isTodo(question)) && question.state === "open" && record.question?.role === "ask" && question.askedRunId === record.jobId;
  if (!fresh && record.question?.cue === QUESTION_TODO_CUE) return null;
  const approval = !fresh && record.reason === "awaiting-approval";
  if (!fresh && !(data.chat?.mode === "reply" && (approval || record.reason === "awaiting-input"))) return null;
  const at = Date.parse(record.endedAt ?? record.startedAt ?? "");
  // Issue #1461: a question this run asks now waits since it opened under its key, as its row in Needs you says.
  const since = !approval && question?.state === "open" && question.askedRunId === record.jobId && Number.isFinite(at) ? Math.min(questionOpenSince(question), at) : null;
  // Issue #1470: one that was answered or reported, and waits in line for the worker, says so here as it does on its task.
  const answering = data.questionAnswering ?? null;
  return { ...(fresh && answering !== null ? { answering: answering.jobId, answeringBy: answering.by ?? null } : {}), kind: record.kind ?? null, target: typeof record.target === "string" ? record.target : null, jobId: record.jobId, project: typeof record.project === "string" ? record.project : null, parkedAt: Number.isFinite(at) ? at : null, ...(Number.isFinite(since) ? { waitingSince: since } : {}), answered: false, chainCount: null, pendingScan: { jobId: null }, reason: approval ? "awaiting-approval" : "awaiting-input", ...(data.council ? { council: data.council } : {}), ...(approval ? { approval: record.approval ?? null } : question === null ? {} : { question }), request: record.request ?? null };
}

// ---- the form ---------------------------------------------------------------------------------------------------------------

/** The row whose own words are the answer: no choice can have its name, since a key starts with a letter (`REQUEST_CHOICE_KEY_RE`). */
const OWN_WORDS = "_words";

/** The choices a person picks from, each with what it does, for question or approval `p` of which `item` is the part drawn. */
function optionsOf(p, item, view, limits, bare = false) {
  const { text, choices } = item.asked;
  const request = text?.request ?? null;
  const usual = Number.isSafeInteger(limits?.limitMicros) ? html`, within ${moneyHtml(limits.limitMicros)}` : null;
  const rows = choices.filter((c, i) => choices.findIndex((x) => x.key === c.key) === i).map((c) => ({ value: c.key, send: "choice", label: typeof c.label === "string" && c.label !== "" ? c.label : c.key, effect: own(request?.effects, c.key) ?? (Array.isArray(request?.choices) ? request.choices.find((x) => x?.key === c.key)?.effect : null) ?? null }))
    .map((c) => ({ ...c, effect: c.effect === null || bare ? c.effect : byAgent(c.effect) }));
  if (p.reason !== "awaiting-approval") return rows;
  const raise = p.approval?.action === "budget-raise";
  const raised = raise && Number.isSafeInteger(limits?.raiseMicros) ? limits.raiseMicros : null;
  return [
    { value: "approve", send: "decision", label: raised === null ? "Approve" : html`Approve ${moneyHtml(raised)}`, effect: raised !== null ? html`pi goes on in a new run, with a limit of ${moneyHtml(raised)} for it.` : raise ? "pi goes on in a new run, with the raised limit for it." : "pi goes on in a new run and reads your yes; the worker enforces nothing more." },
    { value: "decline", send: "decision", label: "Decline", effect: raise ? html`pi goes on with no raise${usual}.` : html`pi goes on in a new run and reads your no${usual}.` },
    ...rows.map((r) => ({ ...r, effect: html`${r.effect === null ? null : html`${r.effect} · `}Nothing is approved.` })),
    { value: OWN_WORDS, send: null, label: REQUEST_WORDS.askBack, effect: html`pi goes on with your question${usual}; nothing is approved.` },
  ];
}

/** Who marked the recommended choice: pi, or its project's council in advise mode (#1240). */
const suggestedBy = (item) => (item.asked.advised === true ? "the council advises" : "pi suggests");

/**
 * The form of a set of questions (issue #1566), or null for any other request: its own steps, each question's choices beside what
 * the picked one means, and one Send. `drew.set` says that it is drawn, so its questions are said nowhere else. `base` is the answer's action, its hidden fields, the form's id and what stands behind Send.
 */
function setForm(p, item, view, { drew = {}, ...base }) {
  const questions = questionSetOf(item.asked.text?.request);
  if (questions === null) return null;
  drew.set = true;
  const { imagesHost } = item.asked.text.request;
  const kept = own(view.data?.requestImages, p.jobId);
  const facts = tableFacts(view, workItemOfRun(p));
  // Each question's images as this console draws them (#1405), from the files the run that asked kept.
  const drawn = questions.map((q) => (Array.isArray(q.details) ? { ...q, details: withTableLinks(requestDetailsOf({ details: q.details, imagesHost }, { run: p.jobId, kept }), facts) } : q));
  return questionSetForm(drawn, { ...base, run: p.jobId, now: view.now, project: keepFor(p), beside: councilBeside(item.council, item.asked.labelOf) });
}

/** The project an answer to question `p` can be kept for (issue #1568), or null: its item is in one, and its question is on record. What to do about main (issue #1581) holds for this one time. */
const keepFor = (p) => (typeof p.project === "string" && typeof p.target === "string" && typeof p.question?.id === "string" && p.question.options !== "approve-decline" && p.question.main === undefined ? p.project : null);
/** The box that keeps it, for the form of one question. */
const keepOne = (p) => (keepFor(p) === null ? null : keepBox(p.project, false));

/** The form of one question that offers choices, in either mode: a row for each, and one for the person's own words (issue #1566). */
const choicesForm = (rows, item, base) => ui.requestForm({ ...base, options: [...rows, { value: OWN_WORDS, send: null, label: REQUEST_WORDS.somethingElse, effect: REQUEST_WORDS.somethingElseDoes }], suggested: item.asked.suggested, suggestedBy: suggestedBy(item), submit: REQUEST_WORDS.send, words: [{ with: OWN_WORDS, label: REQUEST_WORDS.words, placeholder: "Write your answer", rows: 3 }] });

/** The answer form of a request the planner says can be answered here, with a draft's words in it where the person opened one. */
function formOf(p, item, view, { id, draft = null, drew }) {
  const approval = p.reason === "awaiting-approval";
  const limits = own(view.data?.parkedChecks, p.jobId);
  const hidden = [["jobId", p.jobId], ...(draft === null ? [] : [["draftRunId", draft.meta.draftRunId], ["draftDigest", draft.digest]])];
  const keeps = !approval && Boolean(view.data?.answerer?.rules?.length) && typeof p.project === "string" && changesOffered(view);
  const extra = html`${approval ? null : keepOne(p)}${keeps ? html`<label class="wf-check"><input type="checkbox" data-keep-standing> ${REQUEST_WORDS.keep}</label>` : null}`;
  const rows = optionsOf(p, item, view, limits, drew?.bare === true);
  const suggested = item.asked.suggested;
  let form;
  if (approval) {
    form = ui.requestForm({ id, hidden, options: rows, suggested, suggestedBy: suggestedBy(item), submit: REQUEST_WORDS.decide, after: drew?.bare ? null : REQUEST_WORDS.resume, words: [{ with: "decline", label: REQUEST_WORDS.why, placeholder: "Why should pi change course?" }, { with: OWN_WORDS, label: REQUEST_WORDS.back, placeholder: "What do you want to know?" }] });
  } else {
    const after = drew?.bare ? null : html`Opens a preview first. pi goes on in ${code(p.jobId)} where it stopped.`;
    // A set takes no draft (the answer rule passes it over), and its own form takes each question's answer.
    const set = draft === null ? setForm(p, item, view, { action: "parked-answer", hidden, id, after, drew }) : null;
    if (set !== null) return set;
    const unread = p.question?.options === "choice" && rows.length === 0 ? html`<p class="ny__s">${REQUEST_WORDS.choicesUnread}</p>` : null;
    form = rows.length > 0 && draft === null
      ? choicesForm(rows, item, { id, hidden, after, extra })
      : html`${unread}${ui.requestForm({ id, hidden, submit: draft === null ? REQUEST_WORDS.send : REQUEST_WORDS.preview, after, extra, words: [{ label: draft === null ? REQUEST_WORDS.answer : REQUEST_WORDS.opened, placeholder: "Write your answer", value: draft?.draft ?? "", rows: 3, required: true }] })}`;
  }
  const editor = keeps ? standingAnswerEditor({ id: `${id}-standing`, projects: [p.project], runId: p.jobId, repo: `${p.kind}:${String(p.target ?? "").split("#")[0]}` }) : null;
  return html`${form}${editor}`;
}

/** A question asked without a saved conversation (#917), answered on its own record while that is open. */
function freshForm(p, item, view, id, drew) {
  const q = p.question;
  const hidden = [["questionId", q.id], ["generation", q.generation, "int"]];
  const waits = waitsPaused(p, view);
  const folder = inFolder(p);
  const start = folder ? startFold(view, waits) : null;
  const base = { action: "question-answer", id, hidden, after: drew?.bare ? null : waits ? REQUEST_WORDS.waits : folder ? (nothingSoFar(view) ? FOLDER_ASK_WORDS.freshFolder : FOLDER_ASK_WORDS.fresh) : REQUEST_WORDS.fresh };
  const extra = start === null ? keepOne(p) : html`${keepOne(p)}${start}`;
  if (q.options === "choice") {
    const rows = optionsOf(p, item, view, null, drew?.bare === true);
    if (rows.length === 0) return html`<p class="ny__s">${REQUEST_WORDS.choicesUnread}</p>${ui.requestForm({ ...base, extra, submit: REQUEST_WORDS.send, words: [{ label: folder ? FOLDER_ASK_WORDS.own : REQUEST_WORDS.answer, placeholder: "Write your answer", rows: 3, required: true }] })}`;
    return choicesForm(rows, item, { ...base, extra });
  }
  if (q.options === "approve-decline") {
    const pis = (key) => { const effect = own(item.asked.text?.request?.effects, key); return effect === null || drew?.bare ? effect : byAgent(effect); };
    return ui.requestForm({ ...base, extra: start, submit: REQUEST_WORDS.decide, suggested: item.asked.suggested, suggestedBy: suggestedBy(item), options: [{ value: "approve", send: "decision", label: "Approve", effect: pis("approve") ?? (waits ? REQUEST_WORDS.waitsYes : folder ? FOLDER_ASK_WORDS.freshYes : "A new run of its flow starts with your yes.") }, { value: "decline", send: "decision", label: "Decline", effect: pis("decline") ?? (waits ? REQUEST_WORDS.waitsNo : "A new run of its flow starts with your no.") }], words: [{ with: "decline", label: REQUEST_WORDS.why, placeholder: "Why not?" }] });
  }
  const set = setForm(p, item, view, { ...base, extra: start, drew });
  if (set !== null) return set;
  return ui.requestForm({ ...base, extra, submit: REQUEST_WORDS.send, words: [{ label: "Your answer", placeholder: "Write your answer", rows: 3, required: true }] });
}

/**
 * The hosts a question asks to reach (issue #1416), an operator's to read, and the one press that opens them for its automation and
 * answers (`egress-answer`); null where it asks for none. The form names the question alone: the server reads the hosts from its record.
 * One the worker left out, since a part of it may be a secret, is counted and never named, also where none is left.
 */
function hostsHtml(p, item, view) {
  const hosts = item.asked.text?.request?.egressHosts;
  const left = heldHostsText(item.asked.text?.request);
  const leftHtml = left === null ? null : html`<p class="wf-sys__l">${left}.</p>`;
  if (!Array.isArray(hosts) || hosts.length === 0) return left === null ? null : html`<div class="wnet-add"><h3 class="wf-h4">${REQUEST_WORDS.hosts}</h3>${leftHtml}</div>`;
  const q = p.question;
  if (!changesOffered(view) || q?.state !== "open" || !ID_RE.test(q.id ?? "") || !Number.isSafeInteger(q.generation)) return null;
  return html`<div class="wnet-add" data-slot-here><h3 class="wf-h4">${REQUEST_WORDS.hosts}</h3><ul class="wnet-list">${hosts.map((host) => html`<li><span class="code wnet-host">${host}</span>${host.startsWith(".") ? html` <small>and every name under it</small>` : null}</li>`)}</ul>${leftHtml}${ui.actForm({ action: "egress-answer", hidden: [["questionId", q.id], ["generation", q.generation, "int"]], label: REQUEST_WORDS.hostsSend, kind: ["sm"], icon: "plus" })}${REQUEST_WORDS.hostsDoes.map((words) => html`<p class="wf-sys__l">${words}</p>`)}</div>`;
}

/** Issue #1474: the answer of a folder's task whose run did not start, kept with its question, and one press that sends it as it was. */
function sendAgainHtml(p, view) {
  const read = inFolder(p) && p.question?.returned ? own(view.data?.requestTexts?.texts, p.question.id) : null;
  const said = read?.returned ?? null;
  if (said === null) return null;
  const words = (read.request?.choices ?? []).find((c) => c.key === said.choice)?.label ?? said.choice ?? (said.decision === "approved" ? "Yes" : said.decision === "declined" ? "No" : null);
  return html`<div class="wf-stack" data-slot-here><p class="wf-say">${words === null ? null : html`<b>${words}</b>${said.text ? ": " : null}`}${said.text ? html`<span class="ny__body">${linesOf(said.text)}</span>` : null}</p>${ui.actForm({ action: "question-answer", hidden: [["questionId", p.question.id], ["generation", p.question.generation, "int"], ["again", "true", "json"]], label: FOLDER_ASK_WORDS.again, kind: ["sm"], icon: "rerun" })}<p class="wf-sys__l">${FOLDER_ASK_WORDS.againSays}</p></div>`;
}

/** Withdraw a question (#917, `question-withdraw`): a person says its item needs it no more. For any with an open record. */
export function withdrawQuestionHtml(p, view) {
  const q = p.question;
  if (!canAct(view) || q?.state !== "open" || !ID_RE.test(q.id ?? "") || !Number.isSafeInteger(q.generation)) return null;
  return html`<div class="ny__acts" data-slot-here>${ui.actForm({ action: "question-withdraw", hidden: [["questionId", q.id], ["generation", q.generation, "int"]], label: isTodo(q) ? TODO_WORDS.withdraw : REQUEST_WORDS.stop, kind: ["sm", "ghost"] })}<span class="ny__after">${isTodo(q) ? TODO_WORDS.withdrawDoes : REQUEST_WORDS.stopDoes}</span></div>`;
}

// ---- a drafted answer ---------------------------------------------------------------------------------------------------------

/** What the answer rule has of question `p`: `{ row, rule, draft }`, or null where it said nothing of it. */
export function draftOf(p, view) {
  const state = view.data?.answerer ?? null;
  if (state === null || state.state === "unavailable" || p?.reason === "awaiting-approval" || typeof p?.jobId !== "string") return null;
  const row = (Array.isArray(state.rows) ? state.rows : []).find((r) => r?.runId === p.jobId) ?? null;
  return row === null ? null : { row, rule: (state.rules ?? []).find((r) => r.id === row.ruleId) ?? null, draft: row.draftExists === true };
}

/** A draft offered for this very question, with its words: an operator's load alone holds one (`answerer.mjs`). */
function offeredFor(p, view) {
  const draft = offeredAnswerDraft({ ...view, query: { id: p.jobId } });
  return draft !== null && draft.meta.runId === p.jobId ? draft : null;
}

/**
 * The drafted answer over the form (issue #1357): its words with the sources they cite, why it might draft it,
 * and what a person does with it. Open the draft and Answer myself are links to this page with the form filled or empty, so
 * they work without the script, and a live update keeps which was picked.
 */
function draftHtml(p, draft, view, at) {
  const { row, rule } = draftOf(p, view) ?? { row: draft.meta, rule: null };
  const narrow = rule === null ? null : `${hrefTo(view, "answer-rules", { rule: rule.id })}#narrow-${encodeURIComponent(rule.id)}-${encodeURIComponent(row.category ?? "unknown")}`;
  const picked = view.query?.draft ?? null;
  const acts = !canAct(view) ? null : html`${ui.btn({ href: at({ draft: "open" }), kind: picked === null ? ["sm", "answer"] : ["sm"], icon: "edit", label: "Open the draft" })}${ui.btn({ href: at({ draft: "own" }), kind: ["sm"], label: "Answer myself" })}${ui.actForm({ action: "answer-draft-drop", hidden: [["runId", draft.meta.runId], ["draftRunId", draft.meta.draftRunId], ["digest", draft.digest]], label: "Drop the draft", kind: ["sm", "ghost"], scripted: true })}${narrow === null ? null : ui.btn({ href: narrow, kind: ["sm", "ghost"], label: "Don't draft these" })}`;
  return html`<h3 class="wf-h4">${REQUEST_WORDS.drafted}</h3>${draftFactsHtml(draft, row, rule, { item: shortItem(p.target) })}${acts === null ? null : html`<div class="ny__acts" data-slot-here>${acts}</div>`}`;
}

// ---- it cannot be answered here --------------------------------------------------------------------------------------------------

/** Why a request cannot be answered here, the planner's sentence whole, where to answer it, and the end of its transcript. */
function elsewhereHtml(p, refusal, view) {
  const said = refusal.trim();
  const kind = cannotKind(said);
  const foreign = p.reason === "awaiting-approval" ? ["pull", "trigger"] : ["terms"];
  const others = CANNOT_REASONS.filter(([key]) => key !== kind && !foreign.includes(key));
  const resumed = Number.isSafeInteger(p.chainCount) && p.chainCount > 0 ? (p.chainCount === 1 ? "once before" : `${count(p.chainCount)} times before`) : p.chainCount === 0 ? "not yet" : null;
  // Where no reply could go on from here, a button that says Answer would contradict the reason over it: its run has the
  // re-run, which is what is left.
  const button = kind === "trigger" || kind === "terms" ? (RUN_ID_RE.test(p.jobId) ? ui.btn({ href: hrefTo(view, "run", { id: p.jobId }), kind: ["sm"], icon: "chev-r", label: "Open its run" }) : null) : forgeButton(p, view, "Answer", ["sm", "primary"]);
  const facts = [["Read it", html`on ${shortItem(p.target)}`], ...(resumed === null ? [] : [["Resumed", resumed]])];
  return html`<h3 class="wf-h4">${p.reason === "awaiting-approval" ? REQUEST_WORDS.elsewhereApproval : REQUEST_WORDS.elsewhere}</h3><p class="wf-say">${ui.mark("fix")} <span>${capitalised(said)}${/[.!?]$/.test(said) ? "" : "."}</span></p>${button === null ? null : html`<div class="tk__acts">${button}</div>`}<dl class="wf-props">${facts.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>${transcriptTailHtml(p, view)}${foldHtml("Other reasons it says this", html`<ul class="ny__list">${others.map(([, title, text]) => html`<li><b>${title}</b> ${text}</li>`)}</ul>`, { sub: String(others.length) })}`;
}

const TAIL_ICONS = Object.freeze({ assistant: "comment", "tool-call": "terminal" });
/** The last entries of the asking run's live transcript, an operator's, while it is kept; null where none was read. */
function transcriptTailHtml(p, view) {
  const tail = operatorOf(view) ? own(view.data?.requestTails, p.jobId) : null;
  const rows = Array.isArray(tail?.entries) ? tail.entries : [];
  if (rows.length === 0) return null;
  const line = (e) => html`<li><span class="wf-act__t">${Number.isFinite(e.at) ? clockHtml(e.at, view.now) : null}</span>${ui.icon(TAIL_ICONS[e.kind] ?? "info", { size: "sm" })}<span>${e.text}</span></li>`;
  return foldHtml("The end of its transcript", html`<ol class="wf-act">${rows.map(line)}</ol><p class="wf-sys__l">Kept for 24 hours after the run; after that, read the question on its issue. The whole of it is on ${runLinkOf(view, p.jobId)}.</p>`, { open: true, sub: Number.isSafeInteger(tail.length) ? `${rows.length} of ${plural(tail.length, "entry", "entries")}` : null });
}

// ---- what became of an answer ------------------------------------------------------------------------------------------------------

/**
 * The job that takes request `p`'s answer now, or null while it waits for a person: the snapshot's own (a run on its item
 * queued or running), and for a question asked without a conversation, whose answer starts a run of its own, the one in line
 * that names it (`requestAnswers`, an operator's read).
 */
export const answeringJobOf = (p, view) => (typeof p?.answering === "string" ? p.answering : p === null || p === undefined ? null : own(view.data?.requestAnswers, p.jobId)?.plan?.jobId ?? null);

/** Why an answer that is no longer in line decides nothing, by the planner's own reason (`ANSWER_WITHDRAW_REFUSALS`). */
export const DECIDES_NOTHING = Object.freeze({
  late: "The request's deadline passed while it waited, so the request counts as declined.",
  first: "Another answer was taken first.",
  closed: "What it answers closed while it waited.",
});

/** The audit row of an answer, linked, or that the log holds it where this console process does not know which. */
function auditRowHtml(seq, view) {
  const href = hrefTo(view, "audit", Number.isSafeInteger(seq) ? { seq } : {});
  const words = Number.isSafeInteger(seq) ? `Audit row ${seq}` : "The audit log holds its row";
  return typeof href === "string" ? html`<a class="link" href="${href}${Number.isSafeInteger(seq) ? `#seq-${seq}` : ""}">${words}</a>.` : html`${words}.`;
}

/**
 * Who answered `p` from a draft the answer rule made, and when, of an answer rule's own rows: every role reads it (the
 * WorkTaskCalm card's viewer reads who answered and when), and none of its words. Null where none was sent.
 */
export function sentDraftOf(runId, view) {
  const row = (Array.isArray(view.data?.answerer?.rows) ? view.data.answerer.rows : []).find((r) => r?.runId === runId) ?? null;
  const by = row?.sentBy ?? null;
  return typeof by === "string" && Number.isSafeInteger(row.sentAt) ? { by, at: row.sentAt } : null;
}

/** The task a blocked reference (`web#12`, `#12`, `acme/web#12`) is, among the ones the console keeps; null where none or two are. */
export function blockItemOf(view, own, ref) {
  const cards = view.data?.snapshot?.work?.cards;
  const all = Array.isArray(cards) ? cards : Object.values(cards ?? {}).flat();
  const wanted = ref.startsWith("#") ? (own === null ? null : `${own.slice(0, own.lastIndexOf("#"))}${ref}`) : null;
  const found = all.filter((c) => typeof c?.item === "string" && (wanted !== null ? c.item === wanted : c.item === ref || c.item.endsWith(`:${ref}`) || shortRef(c.item) === ref));
  return found.length === 1 ? found[0].item : null;
}

/** The tasks that waited for a To do of `own`, by what its `request` says that it blocks, each by its title: the first two. */
export const waitedFor = (view, own, request) => (Array.isArray(request?.blocks) ? request.blocks : []).filter((b) => typeof b?.ref === "string").slice(0, 2).map((b) => { const item = blockItemOf(view, own, b.ref); return item === null ? shortRef(b.ref) : titleOf(view, item) ?? shortRef(item); });

/**
 * After Done (issue #1872): that the person did it, that pi goes on, and the tasks that waited for this To do, by what pi said that it blocks. What pi finds is not known
 * here, so nothing says that it is there: where a thing is not, pi asks once more.
 */
function todoSent(p, view, { at, started }) {
  const own = askItemOf(view, p);
  const many = (todoWordsOf(view, p.question.id)?.steps?.length ?? 0) > 1;
  const waited = waitedFor(view, own, view.data?.requestTexts?.texts?.[p.question.id]?.request).map((title) => ({ state: "to", title, small: REQUEST_WORDS.waited }));
  return html`${ui.stepRow([{ state: "done", title: REQUEST_WORDS.didIt, small: Number.isSafeInteger(at) ? clockHtml(at, view.now) : null }, { state: started ? "now" : "to", title: REQUEST_WORDS.goesOn, small: started ? "now" : REQUEST_WORDS.inLine }, ...waited])}<p class="ask1__t"><b>${many ? "If one is not there," : "If it is not there,"}</b> ${REQUEST_WORDS.asksOnce(many)}</p>`;
}

/**
 * A request that was answered and whose answer's run has not ended, to an operator: what was said, who sent it, where it is
 * and its audit row, and Withdraw until a worker takes it. `view.data.requestAnswers[jobId]` is the withdraw planner's own
 * answer for that job, so the button stands exactly where the action takes it. A pickup can take an answer and still have to
 * wait, so one that is back in line says its own wait; one that decided nothing says why. A viewer, and a reply given on the
 * forge, which is its own comment there, read that a run takes the answer.
 */
export function answeredHtml(p, view) {
  const id = answeringJobOf(p, view);
  const item = shortItem(p.target);
  const operator = operatorOf(view);
  const got = operator ? own(view.data?.requestAnswers, p.jobId) : null;
  const active = (Array.isArray(view.data?.snapshot?.active) ? view.data.snapshot.active : []).find((r) => r?.jobId === id) ?? null;
  const given = operator ? own(view.data?.requestGiven, p.jobId) : null;
  const chat = given !== null && Array.isArray(given.decisions) && given.decisions.includes(id) && typeof given.by === "string";
  const answer = got?.plan ?? got?.answer ?? null;
  // Issue #1734: what pi does without a change to a protected file that a person declined.
  const declined = isProtectedChange(p) && answer?.said?.decision === "declined";
  // Issue #1470: a To do is reported, so what was given and what Withdraw takes back are named so.
  const todo = isTodo(p.question);
  if (answer !== null || chat || operator && active?.console === true) {
    // What was sent, an operator's: each part under the name pi asked for it by.
    const sentParts = todo ? todoReportFacts(answer?.report ?? null, todoWordsOf(view, p.question.id)?.report ?? p.question.todoWords?.report, p.question) : [];
    const report = sentParts.length === 0 ? null : html`<dl class="wf-props">${sentParts.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>`;
    const title = todo && answer !== null ? todoReportDone(answer.said?.outcome ?? "done", `the To do on ${item}`) : answeredWords({ item: p.target, said: answer?.said ?? null, amount: Number.isSafeInteger(got?.raiseMicros) ? `$${formatMicros(got.raiseMicros)}` : null });
    // Issue #1745: a site that was let in stays open for the next job too, so its way back stands here, beside the answer's own.
    const opened = got?.opened ?? null;
    const shut = opened === null || !canAct(view) ? null : html`<div>${ui.actForm({ action: "egress-remove", hidden: Object.entries(opened).map(([k, v]) => (k === "index" ? [k, v, "int"] : [k, v])), label: TODO_WAY_WORDS.shut, kind: ["sm", "ghost"], icon: "cancel" })}</div>`;
    const goes = todo && operator && answer?.report?.outcome === "done" ? todoSent(p, view, { at: answer.at, started: active !== null }) : !todoWay(answer?.report?.outcome) ? null : html`<div class="td-on"><p>${answer.report.hosts ? TODO_WAY_WORDS.looks : TODO_WAY_WORDS.goes}</p>${shut}</div>`;
    const by = chat ? html`${given.by} confirmed it on the Assistant's card, ${exactTimeHtml(given.at)}: the Assistant drafted it. Only operators read this. ` : answer === null ? null : html`Sent by ${answer.by}. `;
    const row = answer === null ? null : html` ${auditRowHtml(got.auditSeq, view)}`;
    const run = runLinkOf(view, id);
    if (got?.plan && active === null) {
      const { plan } = got;
      const act = canAct(view) ? ui.actForm({ action: "answer-withdraw", hidden: [["jobId", id], ["queue", plan.queue]], label: REQUEST_WORDS.withdraw, kind: ["sm", "ghost"] }) : null;
      const back = todo ? `takes the report back, and the To do ${Number.isSafeInteger(plan.heldUntil) ? `goes on waiting for ${todoUntilText(plan.heldUntil)}` : "asks again"}` : plan.waits === false ? "takes the answer back; no open question of it is on record, so it may not ask again" : "takes the answer back and the request waits again";
      if (declined) return declinedSays(act, html`${by}${run} is in line.${row}`, answer.said?.words ?? null);
      return html`<div data-slot-here>${ui.banner({ status: "ok", sm: true, title, body: html`${by}${run} is in line.${row} Until it starts, Withdraw ${onClock(back, todo ? todoClock(plan.heldUntil) : null)}.`, actions: act })}</div>${goes}${report}`;
    }
    if (Object.hasOwn(DECIDES_NOTHING, got?.why ?? "")) return ui.banner({ status: "attention", sm: true, title: `${answer.by}'s ${todo ? "report" : "answer"} decides nothing`, body: html`It said: ${title}. ${DECIDES_NOTHING[got.why]}${row}` });
    if (got?.why === "unread") return ui.banner({ status: "attention", sm: true, title, body: html`${by}Whether a worker has taken it could not be read. The next refresh tries again.${row}` });
    const wait = active === null ? heldLine(id, view) : null;
    const where = active !== null && Number.isFinite(active.startedAt) ? html`${run} started at ${exactTimeHtml(active.startedAt)}.` : active !== null ? html`${run} is running.` : wait !== null ? html`A worker took it, and ${run} waits again: ${wait}.` : html`${run} took it.`;
    if (declined) return declinedSays(null, html`${by}${where}${row} ${REQUEST_WORDS.noUndo}`, answer.said?.words ?? null);
    return html`${ui.banner({ status: "ok", sm: true, title, body: html`${by}${where}${row} ${todo ? REQUEST_WORDS.noUndoReport : REQUEST_WORDS.noUndo}` })}${goes}${report}`;
  }
  if (todo) return html`<article class="stt">${ui.mark()}<div><b>${todoReportedText(operator ? p.answeringBy ?? null : null)}</b><p>${runLinkOf(view, id)} takes the report on ${item}${operator ? ". What was sent could not be read just now" : ""}.</p></div></article>`;
  const sent = sentDraftOf(p.jobId, view);
  return html`<article class="stt">${ui.mark()}<div><b>${sent === null ? "Being answered" : `Answered by ${sent.by}, from a draft`}</b><p>${sent === null ? null : html`${clockHtml(sent.at, view.now)}. `}${active === null ? "The run queued or running" : "The run working"} on ${item} takes the answer: ${runLinkOf(view, id)}.</p></div></article>`;
}

/** What a job that is back in line waits for, in the words every page gives a wait, and until when where that is known. */
function heldLine(id, view) {
  const s = view.data?.snapshot ?? null;
  const row = (Array.isArray(s?.waiting?.rows) ? s.waiting.rows : []).find((r) => r?.jobId === id) ?? null;
  const ex = row === null ? null : explainWait(row, waitContextOf(s, view.role, view.now, view.data?.loginText));
  if (ex === null) return null;
  return html`${waitShort(ex)}${Number.isFinite(ex.freeAt) ? html` until ${clockHtml(ex.freeAt, view.now)}` : null}`;
}


/** What is known of the answers given to `requests` and to the runs of `record`, for the task's story: `[{ jobId, by, at, draft }]`. */
export function answersOf(requests, record, view) {
  const out = [];
  for (const p of requests) {
    const got = operatorOf(view) ? own(view.data?.requestAnswers, p.jobId) : null;
    const answer = got?.plan ?? got?.answer ?? null;
    if (answer !== null && !Object.hasOwn(DECIDES_NOTHING, got.why ?? "")) out.push({ jobId: answeringJobOf(p, view), run: p.jobId, by: answer.by, at: Number.isSafeInteger(answer.at) ? answer.at : null, draft: answer.drafted !== null && answer.drafted !== undefined, ...(answer.todo === true ? { todo: true, outcome: answer.report?.outcome ?? answer.said?.outcome ?? "done" } : {}) });
  }
  const runs = new Set([...requests.map((p) => p.jobId), ...(Array.isArray(record?.runs) ? record.runs : []).map((run) => run.runId)]);
  for (const run of runs) {
    const sent = out.some((a) => a.run === run) ? null : sentDraftOf(run, view);
    if (sent !== null) out.push({ jobId: null, run, ...sent, draft: true });
  }
  return out;
}

// ---- the request ---------------------------------------------------------------------------------------------------------------------

/** Its answer, or why there is none to give here: everything `needItemHtml` draws under the request's facts. */
function waysOf(p, item, view, { id, at, drew }) {
  // Issue #1571: its lines stand here on a read-only console too, which draws no way to act on them.
  if (isProtectedChange(p) && endsOf(own(view.data?.parkedChecks, p.jobId)) === null) return changeWays(p, own(view.data?.requestTexts?.texts, p.approval?.requestId)?.change ?? null, view, { id, at, check: own(view.data?.parkedChecks, p.jobId), drew });
  if (!canAct(view)) {
    // A console that takes no changes still shows an operator what was drafted, with no way to send it from here.
    const drafted = p.reason === "awaiting-approval" || p.question?.mode === "fresh" ? null : offeredFor(p, view);
    return drafted === null ? null : draftHtml(p, drafted, view, at);
  }
  // The calm request has Withdraw behind its task's Stop, where what stops is chosen (issue #1706); where nothing can answer it any more, it is the way on.
  const withdraw = drew?.bare ? null : withdrawQuestionHtml(p, view);
  // Issue #1571: an answer that starts a run an approval on this task holds back is not asked for: whoever typed one was refused after it.
  if (comesFirst(p, view) !== null) return html`<h3 class="wf-h4">${REQUEST_WORDS.later}</h3><p class="wf-say">${ui.icon("clock", { size: "sm" })} <span>${answerFirstText(comesFirst(p, view))}</span></p>${withdraw}`;
  if (p.question?.mode === "fresh") {
    if (p.question.state !== "open" || !ID_RE.test(p.question.id ?? "") || !Number.isSafeInteger(p.question.generation)) return html`<p class="ny__s">Its question's state could not be read, so it may be answered already. The next refresh tries again.</p>`;
    return html`${sendAgainHtml(p, view)}${freshForm(p, item, view, id, drew)}${withdraw}`;
  }
  const verdict = parkedVerdictOf(p.pendingScan);
  if (verdict.mode !== "reply") return html`<p class="ny__s">${verdict.says}</p>${withdraw}`;
  if (!RUN_ID_RE.test(p.jobId)) return null;
  const check = own(view.data?.parkedChecks, p.jobId);
  // Nothing decides an approval its trigger left behind, or one whose answer's job is gone: a person ends it, as on Needs you.
  if (endsOf(check) !== null) return html`<h3 class="wf-h4">${endWords(check).title}</h3><p class="ny__s">${endWords(check).says}</p><div class="ny__acts" data-slot-here>${approvalEndForm(endsOf(check))}</div>`;
  if (typeof check?.refusal === "string") return html`${elsewhereHtml(p, check.refusal, view)}${withdraw ?? (check.runGone === true ? withdrawQuestionHtml(p, view) : null)}`;
  // A check that could not be read stops no one: the planner judges the answer again at its preview.
  const unread = check?.unreachable === undefined && check?.unread !== true ? null : html`<p class="ny__s">${REQUEST_WORDS.checkUnread}</p>`;
  const draft = p.reason === "awaiting-approval" ? null : offeredFor(p, view);
  if (draft !== null && view.query?.draft !== "open" && view.query?.draft !== "own") return html`${unread}${draftHtml(p, draft, view, at)}<p class="wf-sys__l">${REQUEST_WORDS.onlyYou}</p>${withdraw}`;
  return html`${unread}${draft === null ? null : draftHtml(p, draft, view, at)}${formOf(p, item, view, { id, drew, draft: draft !== null && view.query.draft === "open" ? draft : null })}${withdraw}`;
}

/** How it is answered from a person's own pi. */
const terminalHtml = (p) => html`<p class="wf-sys__l"><span class="code">pi-dispatch chat ${p.jobId}</span> on a machine that keeps its session.</p>`;

/** Which model each member of the council is, by its role; null where the record names none. */
const councilModels = (council) => (Array.isArray(council.members) && council.members.length > 0 && council.members.every((m) => typeof m?.model === "string") ? council.members.map((m) => `${m.role}: ${m.model.slice(m.model.indexOf("/") + 1)}`).join(", ") : null);

/** When an approval that was asked with a deadline is declined by itself, beside its answer: a person who is late decides nothing. Null for any other an operator reads, and for an approval nobody here can answer. */
export function approvalEndsHtml(p, view) {
  // A viewer has no facts of the answer beside it, where an operator reads until when it is open.
  if (view.role !== "operator" && p.reason !== "awaiting-approval") return Number.isSafeInteger(p.question?.expiresAt) ? html`<p class="ny__s">It is open until ${clockHtml(p.question.expiresAt, view.now)}.</p>` : null;
  const at = canAct(view) && p.reason === "awaiting-approval" ? own(view.data?.requestTexts?.texts, p.approval?.requestId)?.expiresAt : null;
  return !Number.isSafeInteger(at) || answeringJobOf(p, view) !== null || endsOf(own(view.data?.parkedChecks, p.jobId)) !== null ? null : html`<p class="ny__s">With no answer it is declined by itself, ${clockHtml(at, view.now)}.</p>`;
}

/** What pi-dispatch itself knows of a request: who asked and when, what waits behind it, and what an answer holds. */
function checkedOf(p, view, facts, council = null) {
  const limits = own(view.data?.parkedChecks, p.jobId);
  // Asked since it opened under its key (issue #1461), by the run that asked it last.
  const at = waitingSinceOf(p);
  // The run named asked at its own time, which is later than `at` when the question was asked again (issue #1461).
  const again = askedAgainAt(p);
  const slot = (micros, max) => html`1 job slot${Number.isSafeInteger(micros) ? html` and ${max ? "up to " : ""}${moneyHtml(micros)}` : null}`;
  // Only what was read is said: `behind` is null where the jobs in line were not, and left out by a page that reads none.
  const behind = Array.isArray(facts.behind) ? facts.behind : null;
  const until = p.reason === "awaiting-approval" ? own(view.data?.requestTexts?.texts, p.approval?.requestId)?.expiresAt : p.question?.expiresAt;
  const open = p.reason === "awaiting-approval"
    ? endsOf(limits) !== null || limits?.lost === true ? [["Open until", "a person ends it: the job that could end it is gone"]] : (Number.isSafeInteger(until) ? [["Open until", html`${clockHtml(until, view.now)}; then it counts as declined`]] : until === null ? [["Open until", "a person decides: it has no deadline"]] : [])
    : Number.isSafeInteger(until) ? [["Open until", html`${clockHtml(until, view.now)}${expiryFromText(p.question)}; then it expires, and the flow may ask again. Sooner where its task closes`]] : [];
  // Issue #1470: what a report does, where it goes and that nobody can check it, as the card says them.
  const mine = !isTodo(p.question) || !canAct(view) ? [] : [["Your report", inFolder(p) ? FOLDER_ASK_WORDS.goes : `goes to pi and to operators: a number and a note never stand in a comment on ${shortItem(p.target)}`], ["Cannot check", "that it was done: Done is your word"]];
  const holds = limits?.ok !== true ? [] : isTodo(p.question) ? [["A report holds", html`${slot(limits.limitMicros, false)}${Number.isSafeInteger(limits.limitMicros) ? ", its limit" : null}`]] : p.reason === "awaiting-approval"
    ? [["Approving holds", isProtectedChange(p) ? html`nothing until the checks of its commit are over, then ${slot(limits.limitMicros, true)}` : slot(limits.raiseMicros ?? limits.limitMicros, true)], ["Declining holds", html`${slot(limits.limitMicros, true)}${Number.isSafeInteger(limits.limitMicros) ? ", its usual limit" : null}`]]
    : [["Answering holds", html`${slot(limits.limitMicros, false)}${Number.isSafeInteger(limits.limitMicros) ? ", its limit" : null}`]];
  return [
    ["Asked", html`${at === null ? null : html`${clockHtml(at, view.now)}${again === null ? "" : html`, again ${clockHtml(again, view.now)}`} `}by ${code(p.jobId)}${facts.who ?? null}`],
    // Issue #1566: a set asked again is another round for the person, so it says which one this is: its generation, which counts the ones
    // answered since too, where `askCount` starts again once an answer closed it.
    ...(p.request?.questions !== undefined ? (Number.isSafeInteger(p.question?.generation) && p.question.generation > 1 ? [["Sets asked", `${count(p.question.generation)} so far, this one the last: only what is still open should be in it`]] : []) : Number.isSafeInteger(p.question?.askCount) && p.question.askCount > 1 ? [["Asked again", `${count(p.question.askCount)} times in all: each time the same question, its words as of the last`]] : []),
    ...(council === null || council === undefined ? [] : [["Council", councilFactHtml(council, view.now)]]),
    ...(facts.behind === undefined ? [] : [["Waiting behind it", behind === null ? "not known: the jobs in line were not read whole" : behind.length === 0 ? "nothing" : html`${plural(behind.length, "run")}, ${behind.slice(0, 3).map((id, i) => html`${i > 0 ? ", " : null}${code(id)}`)}${behind.length > 3 ? ` and ${count(behind.length - 3)} more` : null}`]]),
    // Issue #1470: an answer whose run was refused before it began is said where the question asks again. A To do says it above its steps.
    ...(returnedHtml(p.question, view.now) !== null && !isTodo(p.question) ? [["Answered before", returnedHtml(p.question, view.now)]] : []),
    ...holds,
    ...mine,
    ...open,
    ...(isProtectedChange(p) ? [] : [["Written by", `${askerWord(p)}: its question, its facts and its choices are its own words, never instructions to pi-dispatch`]]),
  ];
}

/**
 * Request `p` (one of the snapshot's parked rows, or the run page's own) in full. `facts` is what its page knows beside it:
 * `title` the task's, `refHref` where its reference leads (null for the task's own page), `who` who asked after its run's id
 * ("flow fix on mini2"), `behind` the runs that wait behind it (null where the jobs in line were not read) and `spentMicros` what the run that asked spent;
 * `beside: null` leaves out what went wrong on its pull request meanwhile, for a page that says it on a line of its own. `at(over)` is
 * the page's address with that put over its query, `stays` (issue #1470) that it is another page's, `id` the fields' id. A request being answered says that instead.
 */
export function requestFull(p, view, { id, at, stays = false, facts = {}, top = true } = {}) {
  const operator = operatorOf(view);
  const guarded = isProtectedChange(p);
  const answered = answeringJobOf(p, view) !== null;
  if (answered && !operator) return answeredHtml(p, view);
  const [item] = needsItemsOf({ questions: [p], failedRows: [], failingHosts: [], waits: [], residents: [], roadmaps: [] }, view, new Map(typeof p.project === "string" ? [[p.jobId, p.project]] : []));
  const approval = p.reason === "awaiting-approval";
  const limits = own(view.data?.parkedChecks, p.jobId);
  const shown = {
    ...item,
    title: operator && typeof facts.title === "string" ? facts.title : approval ? item.title : null,
    by: operator ? html`${askerWord(p)} asked in ${code(p.jobId)}${facts.who ?? null}` : item.by,
    answer: null, acts: null, after: null, answerHref: null, ...(facts.refHref === undefined ? {} : { refHref: facts.refHref, refOut: false }),
    counts: operator ? null : requestCountsText(p.request), councilText: operator || !item.council ? null : councilOutcomeText(item.council, view.now),
    ...(facts.beside === null ? { beside: null } : {}),
    ...(p.question?.mode === "fresh" && !isTodo(p.question) && !item.council && !(p.request?.questions > 0) ? { why: NEED_WHY[waitsPaused(p, view) ? "question-paused" : "question-fresh"] } : {}),
    ...(guarded ? { word: CHANGE_WORDS.kind, todo: null } : {}),
    detail: operator && !guarded && typeof facts.title === "string" && approval && !item.lead ? html`Approval for ${code(p.approval?.action ?? "an action")}` : null,
  };
  if (operator) {
    const asked = item.asked;
    shown.gate = guarded ? null : approval ? html`${code(p.approval?.action ?? "not recorded")}${p.approval?.action === "budget-raise" ? html`: ${Number.isSafeInteger(limits?.raiseMicros) ? html`${moneyHtml(limits.raiseMicros)} for the one run that goes on, the most its automation allows; ` : null}the worker enforces it` : ": advisory, the worker does not enforce it"}` : null;
    shown.suggest = item.suggest === null || item.suggest === undefined ? null : asked.change === null ? item.suggest : html`${item.suggestLead}${stop(asked.why)} It would change its mind if ${stop(asked.change)}`;
    const cap = Number.isSafeInteger(limits?.limitMicros) ? html` of its ${moneyHtml(limits.limitMicros)} limit` : null;
    shown.spent = !Number.isSafeInteger(facts.spentMicros) ? null : html`${withCreditHtml(facts.spentMicros, facts.creditMicros)}${cap !== null && facts.creditMicros > 0 ? "," : ""}${cap}; ${approval ? "each answer starts one more run, with a limit of its own" : "it holds no slot while it waits"}`;
    // What each choice does stands beside it, and what would change pi's mind beside its suggestion: no fold repeats them.
    shown.more = item.more === null ? null : { ...item.more, effects: [], change: null };
    shown.checked = checkedOf(p, view, facts);
    // Issue #1470: a To do's own form stands where a question's answer does, and what holds or put it back in the form's place.
    if (isTodo(p.question)) {
      const todo = shown.todoAnswer = todoWays(p, view, todoWordsOf(view, p.question.id), { id, address: at, stays, limits });
      shown.ways = html`${todo.named === null ? null : html`<h3 class="wf-h3">${todo.named}</h3>`}${todo.ways}${withdrawQuestionHtml(p, view)}`;
    }
    else {
      const drew = { set: false };
      const [opens, ways] = [hostsHtml(p, item, view), waysOf(p, item, view, { id, at, drew })];
      shown.ways = opens === null ? ways : html`${opens}${ways}`;
      // Issue #1566: a set's questions stand in its form; where that is not drawn (it is answered elsewhere) they are quoted whole.
      if (canAct(view) && questionSetOf(asked.text?.request) !== null) shown.lead = drew.set ? null : asked.text.text ?? null;
    }
    const cannot = approval && !guarded ? [foldHtml(REQUEST_WORDS.cannotTitle, html`<ul class="ny__list">${APPROVAL_LIMITS.map(([t, text]) => html`<li><b>${t}</b> ${text}</li>`)}</ul>`, { sub: "pi-dispatch" })] : [];
    const decided = draftOf(p, view);
    const jev = canAct(view) && decided !== null && decided.draft ? draftDecidedHtml(decided.row, decided.rule) : null;
    // Issue #1240: each member's vote and why, and the way to the council's own page. A console that takes no change draws no vote,
    // as it draws no choice; where the councils were not read it says so, and never that there was none.
    const council = item.council;
    const votes = !canAct(view) ? null : councilFold(council, { reasons: own(view.data?.councilReasons, council?.id), labelOf: item.asked.labelOf, now: view.now });
    const unread = !guarded && council === null && (view.data?.councilsUnreachable === true || view.data?.snapshot?.councilsUnreachable === true);
    if (council !== null && Array.isArray(council.votes) && council.votes.length > 0 && canAct(view)) shown.why = html`${item.why}. <a class="link" href="${`${councilHref(council.project, council.id)}#p-wcoc-votes`}">Their reasons</a>`;
    shown.folds = { council: votes !== null ? [foldHtml(REQUEST_WORDS.council, votes.body, { sub: votes.sub })] : unread ? [foldHtml(REQUEST_WORDS.council, html`<p class="ny__s">${COUNCILS_UNREAD_TEXT}</p>`, { sub: "not known" })] : [], after: [...(jev === null ? [] : [jev]), ...cannot, ...(canAct(view) && limits?.ok === true && !guarded && !isTodo(p.question) ? [foldHtml(REQUEST_WORDS.terminal, terminalHtml(p))] : [])] };
  }
  // Once answered, the question stays to be read and what was answered stands under it, in place of the ways to.
  if (answered) Object.assign(shown, { answered: true, why: null, gate: null, suggest: null, todo: null, todoOf: null, blocks: null, spent: null, more: null, checked: null, folds: null, readOnly: false, ways: answeredHtml(p, view) });
  return needItemHtml(shown, { size: "full", now: view.now, viewer: !operator, solid: true, top });
}

/**
 * The To do of an always-on automation `it` as every page that draws it whole takes it (issue #1872), with its form as a job's has: the item with
 * what it offered in a list left out, and `parts` for `needCalmHtml`. `address(over)` is the page's address with a choice in it and `mine` whether the one
 * it has is about this To do (`todoWays`). Its report starts no run, so no approval has to come before it. A question, a To do that is answered and a console that takes no change keep what they had.
 */
export function residentTodoParts(it, view, { id, address, stays = false, mine = undefined }) {
  const p = it.request;
  if (typeof p?.resident !== "string" || !isTodo(p.question) || p.question.state !== "open" || !it.todoOf || it.answered === true || !canAct(view)) return { item: it, parts: {} };
  const todo = todoWays(p, view, it.todoOf.words, { id, address, stays, mine });
  // Another day, beside the moments of a day, opens this form and not the automation's own page.
  return { item: { ...it, acts: null, after: null, answerHref: null, todoOf: { ...it.todoOf, href: (what) => todoPlace(address, p.question.id, what) } }, parts: { todo } };
}

/**
 * The same request for the calm drawing (issue #1706, `needs-calm.mjs` `needCalmHtml`): `{ item, parts, checked, folds }`. `item` is Needs
 * you's own, `parts` what only a request's page has of it, `checked` what pi-dispatch itself knows (`[[term, value]]`) and `folds` what a
 * task keeps behind a line of its own: what an approval cannot do, how a draft was decided, answering from a person's own pi. `facts`,
 * `id`, `at` and `stays` as `requestFull` takes them; a fold is a row of `kit.ways`. Every answer is the same action, off the same form.
 */
export function requestParts(p, view, { id, at, stays = false, mine = undefined, facts = {} } = {}) {
  const operator = operatorOf(view);
  const guarded = isProtectedChange(p);
  const approval = p.reason === "awaiting-approval";
  const [read] = needsItemsOf({ questions: [p], failedRows: [], failingHosts: [], waits: [], residents: [], roadmaps: [] }, view, new Map(typeof p.project === "string" ? [[p.jobId, p.project]] : []));
  // Its task's own page says over the request what went wrong meanwhile.
  const item = facts.beside === null ? { ...read, beside: null } : read;
  const council = item.council ?? null;
  if (!operator && answeringJobOf(p, view) !== null) return { item: { ...item, answer: null, acts: null, after: null, answered: true }, parts: { ways: answeredHtml(p, view) }, checked: [], folds: [] };
  if (!operator) return { item: { ...item, answer: null, acts: null, after: null, counts: requestCountsText(p.request), councilText: council === null ? null : councilOutcomeText(council, view.now) }, parts: {}, checked: [], folds: [] };
  const limits = own(view.data?.parkedChecks, p.jobId);
  const parts = {};
  const bare = { ...item, answer: null, acts: null, after: null, residentAnswer: null };
  if (answeringJobOf(p, view) !== null) return { item: { ...bare, answered: true }, parts: { ...parts, ways: answeredHtml(p, view) }, checked: [...checkedOf(p, view, facts, council), ...(item.checked ?? []).filter(([what]) => what === "Held back")], folds: [] };
  const drew = { set: false, bare: true };
  const act = canAct(view);
  // A To do behind an approval on its task says what comes first, whatever the check of its report came back with.
  const first = comesFirst(p, view);
  if (isTodo(p.question)) parts.todo = todoWays(p, view, todoWordsOf(view, p.question.id), { id, address: at, stays, limits: first === null ? limits : { refusal: answerFirstText(first, { report: true }) }, mine });
  else {
    const [opens, ways] = [hostsHtml(p, item, view), waysOf(p, item, view, { id, at, drew })];
    parts.ways = opens === null ? ways : html`${opens}${ways}`;
    if (questionSetOf(item.asked.text?.request) !== null) parts.lead = drew.set ? null : item.asked.text.text ?? null;
  }
  parts.set = drew.set;
  parts.found = drew.found ?? null;
  if (drew.reach) parts.instead = [CHANGE_WORDS.reach, drew.reach];
  parts.votes = act ? councilVotes(council, { reasons: own(view.data?.councilReasons, council?.id), labelOf: item.asked.labelOf }) : null;
  // An approval's gate in words: what the worker holds and what it only advises (the card says it with the choices).
  if (guarded) parts.gate = own(view.data?.requestTexts?.texts, p.approval?.requestId)?.change?.files?.length > 1 ? CHANGE_WORDS.whyMany : `${CHANGE_WORDS.why.charAt(0).toUpperCase()}${CHANGE_WORDS.why.slice(1)}.`;
  else if (approval) parts.gate = p.approval?.action === "budget-raise" ? null : html`It asks to go past ${code(p.approval?.action ?? "a gate")}. The worker does not enforce this one: pi stops because its skill says so.`;
  const effects = item.more === null || item.more === undefined ? item.more : { ...item.more, effects: [], change: null };
  const decided = draftOf(p, view);
  const jev = act && decided !== null && decided.draft ? draftDecidedHtml(decided.row, decided.rule) : null;
  const unread = !guarded && council === null && (view.data?.councilsUnreachable === true || view.data?.snapshot?.councilsUnreachable === true);
  // A record this page could not read may be answered already; and a question whose words no page holds (an older image's) is read elsewhere.
  const wordless = !approval && !isTodo(p.question) && !item.unread && typeof item.asked.text?.text !== "string";
  const missing = [item.unread ?? null, questionStateText(p), wordless ? (p.question?.mode === "fresh" ? PARKED_FRESH_QUESTION_WHERE : PARKED_QUESTION_WHERE) : null].filter((x) => x !== null).join(" ");
  return {
    item: { ...bare, ...(missing === "" ? {} : { unread: missing }), more: effects, ...(guarded ? { todo: null } : {}), asked: { ...item.asked, pi: item.asked.pi ?? (item.suggest ? "this" : null) }, ...(unread && act ? { detail: COUNCILS_UNREAD_TEXT } : {}) },
    parts, checked: [...checkedOf(p, view, facts, council), ...(item.checked ?? []).filter(([what]) => what === "Held back")],
    folds: [
      ...(council === null || typeof council.id !== "string" || typeof council.project !== "string" ? [] : [{ icon: "shield", title: "The council's own page", small: councilModels(council), href: councilHref(council.project, council.id) }]),
      ...(jev === null ? [] : [{ icon: "edit", title: "How its draft was decided", body: jev }]),
      ...(approval && !guarded ? [{ icon: "info", title: REQUEST_WORDS.cannotTitle, body: html`<ul class="ny__list">${APPROVAL_LIMITS.map(([t, text]) => html`<li><b>${t}</b> ${text}</li>`)}</ul>` }] : []),
      ...(act && limits?.ok === true && !guarded && !isTodo(p.question) ? [{ icon: "terminal", title: REQUEST_WORDS.terminal, body: terminalHtml(p) }] : []),
    ],
  };
}

/** Whether a draft stands ready for a question, as far as this role may know it: an operator's is one that can still be offered. */
export const draftReady = (p, view) => draftOf(p, view)?.draft === true && (!operatorOf(view) || draftStateOf(p, view) === null);

/** Why no draft stands for a question, or that one is on its way, as a line at the top of its page: `{ title, text, href, label }`. */
export function draftStateOf(p, view) {
  const d = draftOf(p, view);
  if (d === null) return null;
  if (!operatorOf(view)) return d.draft ? { title: "A draft is ready", text: "An operator reads and sends it." } : null;
  if (d.draft) {
    // Narrowed since the draft was made: it is offered no more (`offeredAnswerDraft`), and the page says so.
    const { row, rule } = d, asks = rule?.confidence;
    const under = Number.isFinite(asks) && [row.confidence, row.answerableConfidence].some((v) => Number.isFinite(v) && v < asks);
    const got = (v) => (Number.isFinite(v) ? v.toFixed(2) : "not recorded");
    return under ? { title: "Its draft is no longer offered", text: `It was classed ${row.category ?? "with no class"}, ${got(row.confidence)}, and answerable from its sources, ${got(row.answerableConfidence)}; the rule asks ${asks.toFixed(2)} of both now. Yours to answer.` } : null;
  }
  if (["pending", "queued", "running"].includes(d.row.status)) return { title: "A draft is on its way", text: "The draft job is in line or running. You can answer without it." };
  if (d.row.status === "dropped") return { title: "The draft was dropped", text: "Yours to answer, in your own words." };
  if (d.row.status === "sent") return null;
  const jev = typeof d.row.category === "string" && Number.isFinite(d.row.confidence) ? ` It was classed ${d.row.category}, ${d.row.confidence.toFixed(2)}.` : "";
  const run = typeof d.row.draftRunId === "string" && RUN_ID_RE.test(d.row.draftRunId) ? hrefTo(view, "run", { id: d.row.draftRunId }) : null;
  return { mark: "ask", title: "Not answered for you", text: `Not answered for you: ${ANSWERER_PASS_WORDS[d.row.passReason] ?? "no eligible draft was made"}. Yours to answer.${jev}`, ...(run === null ? {} : { href: run, label: "Open the draft run" }) };
}
