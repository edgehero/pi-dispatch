/**
 * A set of questions on its task (issue #1566, drawn as the WorkQuestionsCalm card since #1719): everything a run needs to know, asked at
 * once and answered together. The questions stand across the top with Check and send last; a question has what it is about at the left, and
 * at the right its answers with the picked one explained under them; Check and send lists the answers and sends them as one. This module draws the set's one form and holds its
 * words; `panels/request.mjs` decides where it stands, and `question-set.mjs` (the worker's, shared) judges and writes the answer.
 *
 * A SUGGESTION IS NOT AN ANSWER. What pi suggests is picked as the page opens and counts only once a person presses Use this
 * answer, or Take pi's suggestions, so nothing is sent that nobody read. The form keeps that per question in a box of its own
 * (`data-set-done`), which the page's script ticks: a box changed from what the server drew also holds the panel, so an update
 * never takes half given answers away.
 *
 * WITHOUT THE SCRIPT every question, its choices and the list under Check and send stand one after another to read, and nothing can be
 * sent, as with every write of this console.
 *
 * THE WORDS are pi's and an operator's to read (REQ-CONSOLE-SECURITY (l)): escaped here as every value is, and drawn on a console
 * that takes changes alone. A viewer reads how many questions wait.
 */
import { SET_WORDS_MAX } from "@edgehero/pi-dispatch/question-set";
import { html, linesOf } from "./html.mjs";
import * as ui from "./kit.mjs";
import { byAgent, figuresHtml, imagesCounted } from "./needs-you.mjs";
import { requestTableHtml } from "./request-table.mjs";
import { keepBox } from "./project-keep.mjs";

/** The form's words, the WorkQuestionsCalm card's, for the ledger and the tests. */
export const SET_WORDS = Object.freeze({
  answer: "Your answer",
  own: "Something else",
  ownNote: "Your words, or a question back to pi.",
  ownTitle: "Your own answer",
  ownPlace: "Write your answer",
  ask: "This is a question for pi",
  askDoes: "pi answers it first and then asks again what is still open. What you answered already stands.",
  none: "pi suggests nothing",
  noneDoes: "This one is yours to decide. Pick a choice to read what it does.",
  noneOwn: "It gives no choices either: answer it in your own words.",
  use: "Use this answer",
  write: "Write your answer first",
  next: "pi does next",
  undo: "If it's wrong",
  yours: "yours to decide",
  open: "Not answered yet",
  change: "Change",
  submit: "Check and send",
  changed: "What changed",
  council: "The council",
  settledDoes: "pi goes on with them. It can't ask one of these again, unless it says what changed.",
  sendOne: "Send answer",
  sendAsk: "Send my question",
  asks: "You ask:",
  elsewhere: "On its task's page, with every choice and what it does.",
  unscripted: "Reading works without JavaScript; answering these questions requires it.",
});

/** What takes the suggestions that no answer stands over yet: "Take pi's 2 suggestions". The script counts them again. */
export const setTakeLabel = (n) => (n === 1 ? "Take pi's suggestion" : `Take pi's ${n} suggestions`);
/** The heading over why pi suggests what it does. */
const whyTitle = (c, suggested) => (suggested ? `Why pi suggests ${c.label}` : c.label);
/** "Send 3 answers", what Submit's button says once every question has its answer. */
export const setSendLabel = (n) => (n === 1 ? SET_WORDS.sendOne : `Send ${n} answers`);
/** What a set is called beside its mark: "3 questions", or a question where it is one. */
export const setWord = (questions) => (questions.length === 1 ? "Question" : `${questions.length} questions`);
/** The set as one line for a row or a lane: its first question, and how many stand behind it. */
export const setLead = (questions) => (questions.length === 1 ? questions[0].question : `${questions[0].question} And ${questions.length - 1} more: ${questions.slice(1).map((q) => q.name).join(", ")}.`);
/** The set's questions without a choice or a suggestion, for an operator's console that takes no changes. */
export const setAskText = (questions) => questions.map((q, i) => `${i + 1}. ${q.name}: ${q.question}`).join("\n");

/** The questions across the top, Check and send last. The script moves `aria-current` and says what each was answered with. */
function stepsHtml(questions, fid) {
  const step = (href, key, name, said, current) => html`<li><a class="wq-step" href="#${href}" data-set-step${current ? html` aria-current="step"` : null}><i>${typeof key === "string" ? html`<span>${key}</span>${ui.icon("done", { size: "sm" })}` : key}</i><span><b>${name}</b><small data-set-said>${said}</small></span></a></li>`;
  return html`<nav class="wq-steps" aria-label="Questions"><ol class="qs">${questions.map((q, i) => step(`${fid}-q${i + 1}`, String(i + 1), q.name, suggestedOf(q) === null ? SET_WORDS.yours : `pi suggests ${suggestedOf(q).label}`, i === 0))}${step(`${fid}-send`, ui.icon("chev-r", { size: "sm" }), SET_WORDS.submit, `0 of ${questions.length} answered`, false)}</ol></nav>`;
}

const choicesOf = (q) => (Array.isArray(q.choices) ? q.choices : []);
const suggestedOf = (q) => choicesOf(q).find((c) => c.key === q.suggested) ?? null;

/** One choice: its name, whether pi suggests it, and one line that tells it from the others. */
export const optHtml = (name, value, { label, note, suggested = false, by = "pi suggests", picked = false, key = null }) => html`<label class="wq-opt ny__opt"><input type="radio" name="${name}" value="${value}"${key === null ? null : html` data-key="${key}"`} data-label="${label}"${suggested ? html` data-set-suggested` : null}${picked ? html` checked` : null}><span><b>${label}</b>${suggested ? html`<em>${by}</em>` : null}${note ? html`<small>${note}</small>` : null}</span></label>`;

/** What the picked choice means, under the answers: why, what pi does next, and what to do if it turns out wrong. */
export function whyHtml(title, why, rows) {
  const said = rows.filter(([, words]) => typeof words === "string" && words !== "");
  return html`<div class="wq-why"><h3>${title}</h3>${why ? html`<p>${why}</p>` : null}${said.length === 0 ? null : html`<dl>${said.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>`}</div>`;
}
const whyOf = (c, suggested) => {
  const rows = [[SET_WORDS.next, c.effect], [SET_WORDS.undo, c.undo]];
  return whyHtml(whyTitle(c, suggested), c.why ?? (rows.some(([, words]) => words) ? null : c.note ?? "pi says no more about this one."), rows);
};

/** What a question is about, at the left: its words, its first picture that is there, and each thing pi found under its own heading. */
function aboutHtml(q, run, now) {
  const details = Array.isArray(q.details) ? q.details : [];
  const lead = details.flatMap((d) => (Array.isArray(d.images) ? d.images : [])).find((i) => i.href !== undefined) ?? null;
  const rest = (d) => (Array.isArray(d.images) ? d.images.filter((i) => i !== lead) : d.images);
  const about = [q.changed ? html`<p><b>${SET_WORDS.changed}</b> ${byAgent(q.changed)}</p>` : null, q.text ? html`<p>${linesOf(q.text)}</p>` : null, lead === null ? null : figuresHtml([lead], run)].filter((x) => x !== null);
  const found = details.map((d) => html`<h3>${d.title}</h3>${requestTableHtml(d.table, { label: d.title, now }) ?? html`<p class="ny__body">${linesOf(d.body)}</p>`}${figuresHtml(rest(d), run)}${imagesCounted(d) === null ? null : html`<p class="ny__s">${imagesCounted(d)}</p>`}`);
  return about.length === 0 && found.length === 0 ? null : html`<div class="rq-l">${about.length === 0 ? null : html`<section class="rq-1">${about}</section>`}${found.length === 0 ? null : html`<section class="rq-3">${found}</section>`}</div>`;
}

/** One question: what it is about beside its answers, what the picked one means, and what counts it as answered. */
function questionHtml(q, i, { fid, run, now, single, acts, beside }) {
  const at = `${fid}-q${i + 1}`;
  const picked = suggestedOf(q);
  const choices = choicesOf(q);
  const left = aboutHtml(q, run, now);
  const none = picked !== null ? null : html`<div class="wq-none"><h3>${SET_WORDS.none}</h3><p>${choices.length === 0 ? SET_WORDS.noneOwn : SET_WORDS.noneDoes}</p></div>`;
  return html`<div class="wq-one" role="group" id="${at}" data-set-q="${q.key}" aria-labelledby="${at}-t"><input type="checkbox" data-set-done hidden aria-hidden="true" tabindex="-1">
<h2 class="wq-q" id="${at}-t" tabindex="-1">${q.question}</h2>
<div class="rq-b${left === null ? " wq-b" : ""}">${left}<div class="rq-r wq-r"><section class="rq-2"><h3>${SET_WORDS.answer}</h3><div class="wq-opts" role="radiogroup" aria-labelledby="${at}-t">${choices.map((c) => optHtml(at, c.key, { label: c.label, note: c.note, suggested: c.key === q.suggested, picked: c === picked }))}${optHtml(at, "_words", { label: SET_WORDS.own, note: SET_WORDS.ownNote, picked: choices.length === 0 })}</div>
<div class="wq-own"><label class="sr" for="${at}-own">${SET_WORDS.ownTitle}</label>${ui.textarea({ id: `${at}-own`, rows: 3, maxlength: SET_WORDS_MAX, placeholder: SET_WORDS.ownPlace })}<label class="wq-keep"><input type="checkbox" data-set-ask> ${SET_WORDS.ask}</label><p class="wf-hint">${SET_WORDS.askDoes}</p></div>
${single ? acts : html`<div class="ny__acts"><button class="btn btn--answer" type="button" data-set-use>${SET_WORDS.use}</button>${acts}</div>`}</section>
<section class="rq-4"><div class="wq-whys" aria-live="polite">${choices.map((c) => whyOf(c, c === picked))}${none}</div>${beside === undefined ? null : html`<p class="wq-by"><b>${SET_WORDS.council}</b> ${beside}</p>`}</section></div></div></div>`;
}

/**
 * The form that answers a set. `action` and `hidden` are the answer's own (`parked-answer` with the run, or `question-answer` with
 * the record and its generation), `run` the run whose kept files its images are, `after` what follows the Send button and `id` the
 * form's fields' id, `project` the project whose other tasks the answers can be kept for (`project-keep.mjs`), or null. `beside` is what the project's council said of each question, by its key (`councilBeside`): words to read, which pick nothing. A set of one question has no steps and no last step of its own: the question, its choices and Send answer.
 */
export function questionSetForm(questions, { action, hidden, id, run = null, now = null, after = null, beside = null, project = null, extra = null } = {}) {
  const single = questions.length === 1;
  const send = (label) => html`<div class="ny__acts">${ui.btn({ type: "submit", kind: ["answer"], icon: "comment", label: html`<span data-set-send-said>${label}</span>`, scripted: true })}${after === null ? null : html`<span class="ny__after">${after}</span>`}</div>`;
  const suggests = questions.filter((q) => suggestedOf(q) !== null).length;
  const take = suggests > 0 ? html`<button class="btn" type="button" data-set-take>${setTakeLabel(suggests)}</button>` : null;
  const parts = questions.map((q, i) => questionHtml(q, i, { fid: id, run, now, single, beside: beside !== null && Object.hasOwn(beside, q.key) ? beside[q.key] : undefined, acts: single ? html`${project === null ? null : keepBox(project, false)}${extra}${send(SET_WORDS.sendOne)}` : take }));
  const last = single
    ? null
    : html`<div class="wq-one" role="group" id="${id}-send" data-set-last aria-labelledby="${id}-send-t"><h2 class="wq-q" id="${id}-send-t" tabindex="-1">${SET_WORDS.submit}</h2><ul class="qck">${questions.map((q, i) => html`<li><span>${q.question}<b data-set-answer>${SET_WORDS.open}</b></span><button class="btn btn--ghost" type="button" data-set-change="${String(i)}" aria-label="${SET_WORDS.change}: ${q.name}">${ui.icon("edit", { size: "sm" })}${SET_WORDS.change}</button></li>`)}</ul>${project === null ? null : keepBox(project, true)}${extra}${send(setSendLabel(questions.length))}<p class="ny__s">${SET_WORDS.settledDoes}</p></div>`;
  return html`<form class="act ny ny--full wq" data-action="${action}" data-structured="question-set" data-set="${id}" autocomplete="off" data-slot-here>${ui.hiddenFields(hidden)}${single ? null : stepsHtml(questions, id)}${parts}${last}<noscript><p>${SET_WORDS.unscripted}</p></noscript></form>`;
}
