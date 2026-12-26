/**
 * A set of questions on its task (issue #1566, the WorkQuestions card): everything a run needs to know, asked at once and answered
 * together. The questions stand across the top with Submit last; a question has its choices on the left and the picked one
 * explained on the right; Submit lists the answers and sends them as one. This module draws the set's one form and holds its
 * words; `panels/request.mjs` decides where it stands, and `question-set.mjs` (the worker's, shared) judges and writes the answer.
 *
 * A SUGGESTION IS NOT AN ANSWER. What pi suggests is picked as the page opens and counts only once a person presses Use this
 * answer, or Take pi's suggestions, so nothing is sent that nobody read. The form keeps that per question in a box of its own
 * (`data-set-done`), which the page's script ticks: a box changed from what the server drew also holds the panel, so an update
 * never takes half given answers away.
 *
 * WITHOUT THE SCRIPT every question, its choices and the list under Submit stand one after another to read, and nothing can be
 * sent, as with every write of this console.
 *
 * THE WORDS are pi's and an operator's to read (REQ-CONSOLE-SECURITY (l)): escaped here as every value is, and drawn on a console
 * that takes changes alone. A viewer reads how many questions wait.
 */
import { SET_WORDS_MAX } from "@edgehero/pi-dispatch/question-set";
import { html, linesOf } from "./html.mjs";
import * as ui from "./kit.mjs";
import { byAgent, figuresHtml, foldHtml } from "./needs-you.mjs";
import { keepBox } from "./project-keep.mjs";

/** The form's words, the WorkQuestions card's, for the ledger and the tests. */
export const SET_WORDS = Object.freeze({
  own: "Type your own",
  ownNote: "Or ask pi something back",
  ownTitle: "Your own answer",
  ownPlace: "Write your answer",
  ask: "This is a question for pi",
  askDoes: "pi answers it first and then asks again what is still open. What you answered already stands.",
  none: "Pick a choice to read what it does, or type your own.",
  use: "Use this answer",
  take: "Take pi's suggestions",
  next: "pi does next",
  undo: "If it's wrong",
  yours: "Yours to decide",
  open: "Not answered yet",
  change: "Change",
  submit: "Submit",
  check: "Check your answers",
  changed: "What changed",
  council: "The council",
  settled: "What stays settled",
  settledDoes: "Later runs and reviews of this task get these answers and can't ask them again. pi comes back only if a fact behind one of them changes, and then says which.",
  sendOne: "Send answer",
  sendAsk: "Send my question",
  asks: "You ask:",
  elsewhere: "On its task's page, with every choice and what it does.",
  unscripted: "Reading works without JavaScript; answering these questions requires it.",
});

/** "Send 3 answers", what Submit's button says once every question has its answer. */
export const setSendLabel = (n) => (n === 1 ? SET_WORDS.sendOne : `Send ${n} answers`);
/** What a set is called beside its mark: "3 questions", or a question where it is one. */
export const setWord = (questions) => (questions.length === 1 ? "Question" : `${questions.length} questions`);
/** The set as one line for a row or a lane: its first question, and how many stand behind it. */
export const setLead = (questions) => (questions.length === 1 ? questions[0].question : `${questions[0].question} And ${questions.length - 1} more: ${questions.slice(1).map((q) => q.name).join(", ")}.`);
/** The set's questions without a choice or a suggestion, for an operator's console that takes no changes. */
export const setAskText = (questions) => questions.map((q, i) => `${i + 1}. ${q.name}: ${q.question}`).join("\n");

/** The questions across the top, Submit last. The script moves `aria-current` and says what each was answered with. */
function stepsHtml(questions, fid) {
  const step = (href, key, name, said, current) => html`<a class="wq-step" href="#${href}" data-set-step${current ? html` aria-current="step"` : null}><span class="wq-key">${typeof key === "string" ? html`<span>${key}</span>${ui.icon("done", { size: "sm" })}` : key}</span><span><b>${name}</b><small data-set-said>${said}</small></span></a>`;
  return html`<nav class="wq-steps" aria-label="Questions">${questions.map((q, i) => step(`${fid}-q${i + 1}`, String(i + 1), q.name, suggestedOf(q) === null ? SET_WORDS.yours : `Suggested: ${suggestedOf(q).label}`, i === 0))}${step(`${fid}-send`, ui.icon("chev-r", { size: "sm" }), SET_WORDS.submit, `0 of ${questions.length} answered`, false)}</nav>`;
}

const choicesOf = (q) => (Array.isArray(q.choices) ? q.choices : []);
const suggestedOf = (q) => choicesOf(q).find((c) => c.key === q.suggested) ?? null;

/** One choice, numbered: its name, whether pi suggests it, and one line that tells it from the others. */
const optHtml = (name, value, i, { label, note, suggested = false, picked = false }) => html`<label class="wq-opt"><input class="sr" type="radio" name="${name}" value="${value}" data-label="${label}"${suggested ? html` data-set-suggested` : null}${picked ? html` checked` : null}><span class="wq-key">${String(i + 1)}</span><span><b>${label}</b>${suggested ? html`<em>pi suggests</em>` : null}${note ? html`<small>${note}</small>` : null}</span></label>`;

/** What the picked choice means, on the right: why, what pi does next, and what to do if it turns out wrong. */
function whyHtml(c) {
  const rows = [[SET_WORDS.next, c.effect], [SET_WORDS.undo, c.undo]].filter(([, words]) => typeof words === "string" && words !== "");
  return html`<div class="wq-why"><h3>${c.label}</h3>${c.why ? html`<p>${c.why}</p>` : rows.length === 0 ? html`<p>${c.note ?? "pi says no more about this one."}</p>` : null}${rows.length === 0 ? null : html`<dl>${rows.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>`}</div>`;
}

/** One question: its words, its images and details, its choices beside what the picked one means, and what counts it as answered. */
function questionHtml(q, i, { fid, run, single, acts, beside }) {
  const at = `${fid}-q${i + 1}`;
  const picked = suggestedOf(q);
  const choices = choicesOf(q);
  const details = Array.isArray(q.details) ? q.details : [];
  const images = figuresHtml(details.flatMap((d) => (Array.isArray(d.images) ? d.images : [])), run);
  const folds = details.map((d) => foldHtml(d.title, html`<p class="ny__body">${linesOf(d.body)}</p>`, { sub: "the agent" }));
  const own = choices.length;
  return html`<div class="wq-one" role="group" id="${at}" data-set-q="${q.key}" aria-labelledby="${at}-t"><input type="checkbox" data-set-done hidden aria-hidden="true" tabindex="-1">
<div class="wq-ask"><div><h3 class="wq-q" id="${at}-t" tabindex="-1">${q.question}</h3>${q.text ? html`<p>${linesOf(q.text)}</p>` : null}${q.changed ? html`<p class="ny__short"><b>${SET_WORDS.changed}</b> ${byAgent(q.changed)}</p>` : null}${beside === undefined ? null : html`<p class="ny__short"><b>${SET_WORDS.council}</b> ${beside}</p>`}${folds}</div>${images}</div>
<div class="wq-pair"><div class="wq-opts" role="radiogroup" aria-labelledby="${at}-t">${choices.map((c, k) => optHtml(at, c.key, k, { label: c.label, note: c.note, suggested: c.key === q.suggested, picked: c === picked }))}${optHtml(at, "_words", own, { label: SET_WORDS.own, note: SET_WORDS.ownNote, picked: own === 0 })}</div>
<div class="wq-whys" aria-live="polite">${choices.map(whyHtml)}<div class="wq-why"><h3><label for="${at}-own">${SET_WORDS.ownTitle}</label></h3>${ui.textarea({ id: `${at}-own`, rows: 4, maxlength: SET_WORDS_MAX, placeholder: SET_WORDS.ownPlace })}<label class="wq-keep"><input type="checkbox" data-set-ask> ${SET_WORDS.ask}</label><p class="wf-hint">${SET_WORDS.askDoes}</p></div>${own === 0 ? null : html`<p class="wq-none">${SET_WORDS.none}</p>`}</div></div>
${single ? acts : html`<div class="ny__acts"><button class="btn btn--primary" type="button" data-set-use>${SET_WORDS.use}</button>${acts}</div>`}</div>`;
}

/**
 * The form that answers a set. `action` and `hidden` are the answer's own (`parked-answer` with the run, or `question-answer` with
 * the record and its generation), `run` the run whose kept files its images are, `after` what follows the Send button and `id` the
 * form's fields' id, `project` the project whose other tasks the answers can be kept for (`project-keep.mjs`), or null. `beside` is what the project's council said of each question, by its key (`councilBeside`): words to read, which pick nothing. A set of one question has no steps and no Submit of its own: the question, its choices and Send answer.
 */
export function questionSetForm(questions, { action, hidden, id, run = null, after = null, beside = null, project = null, extra = null } = {}) {
  const single = questions.length === 1;
  const send = (label) => html`<div class="ny__acts">${ui.btn({ type: "submit", kind: ["answer"], icon: "comment", label: html`<span data-set-send-said>${label}</span>`, scripted: true })}${after === null ? null : html`<span class="ny__after">${after}</span>`}</div>`;
  const suggests = questions.some((q) => suggestedOf(q) !== null);
  const take = suggests ? html`<button class="btn" type="button" data-set-take>${SET_WORDS.take}</button>` : null;
  const parts = questions.map((q, i) => questionHtml(q, i, { fid: id, run, single, beside: beside !== null && Object.hasOwn(beside, q.key) ? beside[q.key] : undefined, acts: single ? html`${project === null ? null : keepBox(project, false)}${extra}${send(SET_WORDS.sendOne)}` : take }));
  const last = single
    ? null
    : html`<div class="wq-one" role="group" id="${id}-send" data-set-last aria-labelledby="${id}-send-t"><h3 class="wq-q" id="${id}-send-t" tabindex="-1">${SET_WORDS.check}</h3><ul class="wq-check">${questions.map((q, i) => html`<li><span>${q.question}</span><b data-set-answer>${SET_WORDS.open}</b><button class="btn btn--ghost" type="button" data-set-change="${String(i)}" aria-label="${SET_WORDS.change}: ${q.name}">${SET_WORDS.change}</button></li>`)}</ul><div class="wq-why wq-why--wide"><h3>${SET_WORDS.settled}</h3><p>${SET_WORDS.settledDoes}</p>${project === null ? null : keepBox(project, true)}</div>${extra}${send(setSendLabel(questions.length))}</div>`;
  return html`<form class="act ny ny--full wq" data-action="${action}" data-structured="question-set" data-set="${id}" autocomplete="off" data-slot-here>${ui.hiddenFields(hidden)}${single ? null : stepsHtml(questions, id)}${parts}${last}<noscript><p>${SET_WORDS.unscripted}</p></noscript></form>`;
}
