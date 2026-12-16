/**
 * A To do in the console (issue #1470, `REQ-QUESTION-LIFECYCLE` "A To do"): what it says, where it stands and where a person
 * reports it, the same words wherever it is drawn (Home, Needs you, the board, its task, the run that asked).
 *
 * TEXT, AND NO FORM. Every page draws a To do truthfully here: its words, its steps with their ticks, its day, its cost in its
 * own currency, and the command that reports it. An answer box would take a person's words for an answer, which settles no
 * To do, so no page draws one; the buttons that tick, hold and report (`todo-tick`, `todo-hold`, `todo-release`, `todo-report`)
 * are a later page's to draw.
 *
 * A COST OUTSIDE IS TWO STRINGS, the amount and its currency, beside the words that it is pi's estimate. It never becomes a
 * number here, so nothing can add it to what pi-dispatch spent.
 *
 * WHAT A ROLE SEES (REQ-CONSOLE-SECURITY (l)): `todoStandsText` is every role's, counts, dates and fixed words off the
 * question's public shape. The steps, whom it is for, the cost and every note come from an operator's read (`questionTodoOf`).
 */
import { isTodo, todoCameBack, todoHeld } from "@edgehero/pi-dispatch/question-todo";
import { reasonWords } from "../words.mjs";
import { html } from "./html.mjs";
import * as ui from "./kit.mjs";
import { timeHtml } from "./when.mjs";

const WEEKDAYS = Object.freeze(["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]);
const MONTHS = Object.freeze(["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]);

/**
 * A day as the page says one, "Sat 10 Oct": an instant's day in UTC, as every To do's day is. For a day somebody named, to come or
 * come already, and never for when something happened, which is an age here too (issue #1325, `when.mjs`).
 */
export function todoDayText(at) {
  const d = new Date(at);
  return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}
const dayOf = (day) => todoDayText(Date.parse(`${day}T00:00:00Z`));

/** What a held one waits for, in line: for a lane's card, its task and Needs you's note. Null where none is held at `now`. */
export function todoHoldText(question, now) {
  const hold = todoHeld(question, now);
  return hold === null ? null : hold.kind === "ordered" ? `Ordered: it asks again on ${todoDayText(hold.until)}` : `A person asked to be reminded on ${todoDayText(hold.until)}`;
}

/** Where a To do stands, for every role: its hold or that its day came, its steps by number and the day it is needed by. */
export function todoStandsText(question, now) {
  if (!isTodo(question)) return null;
  const { steps = 0, ticked = 0, neededBy = null } = question.todo ?? {};
  const back = todoCameBack(question, now);
  // An ordered one whose day came asks its question whole, before the rest.
  const asks = back?.kind === "ordered" ? `Ordered, due ${todoDayText(back.until)}. Did they come?` : null;
  const said = [
    question.returned ? "reported, but the run of that report did not start" : null,
    todoHoldText(question, now) ?? (back === null || asks !== null ? null : `Its reminder came on ${todoDayText(back.until)}`),
    steps > 0 ? `${ticked} of ${steps} ${steps === 1 ? "step" : "steps"} ticked` : null,
    neededBy === null ? null : `needed by ${dayOf(neededBy)}`,
  ].filter((x) => x !== null);
  const rest = said.length === 0 ? null : `${said.join("; ").replace(/^./, (c) => c.toUpperCase())}.`;
  return asks === null ? rest : rest === null ? asks : `${asks} ${rest}`;
}

/**
 * What came of the last answer or report of a question that asks again because the run it was to start did not (issue #1470,
 * `returned`): a fixed sentence and the reason's own, for every role; null where there is none. The reason's sentence says what
 * to do about it, and the answer is given again once that is done.
 */
export function returnedHtml(question, now) {
  if (!question?.returned) return null;
  const words = reasonWords(question.returned.reason);
  return html`The last ${isTodo(question) ? "report" : "answer"} was put back ${timeHtml(question.returned.at, now)}, since its run did not start. ${words.known ? words.sentence : `Reason: ${words.token}.`} Give it again once that is settled.`;
}

/** What a person reported of a settled To do, for an operator: the reference, the date and the note beside the ticks it had. */
export function todoReportedHtml(todo, now) {
  const r = todo.reported ?? null;
  const steps = Array.isArray(todo.steps) && todo.steps.length > 0 ? html`<ul class="plain">${todo.steps.map((step) => html`<li>${step.text}${step.done ? html`, <b>ticked</b> by ${step.by}` : null}</li>`)}</ul>` : null;
  const said = r === null ? null : html`<p class="card__sub">${r.outcome === "done" ? "Reported done" : "Reported as something that cannot be done"} by ${r.by}, ${timeHtml(r.at, now)}${r.reference ? html`, reference ${r.reference}` : null}${r.date ? html`, date ${dayOf(r.date)}` : null} (an operator's view only).</p>${r.note ? html`<blockquote class="qcard__body"><p>${r.note}</p></blockquote>` : null}`;
  return html`${steps}${said}`;
}

/** A cost outside, as two strings and what it is: never a sum of anything. */
const costText = (cost) => `about ${cost.amount} ${cost.currency}${cost.note ? ` ${cost.note}` : ""}, ${cost.basis === "estimate" ? "pi's estimate" : "not measured"}; paid outside pi-dispatch and in none of its sums`;
/** What pi wants back where it gave it no name of its own; a name it gave ("the order number") is said instead. */
const REPORT_WORDS = Object.freeze({ reference: "a reference, such as an order number", date: "a date", note: "a note" });
const wantedText = (report) => Object.entries(report).filter(([part]) => Object.hasOwn(REPORT_WORDS, part)).map(([part, name]) => (typeof name === "string" ? name : REPORT_WORDS[part])).join(", ");

/** The report whose run did not start, as its writer left it, for an operator: what `/again` sends once more. */
function returnedReportHtml(todo) {
  const r = todo?.returned ?? null;
  if (r === null) return null;
  return html`<p class="ny__s">${r.by} reported it ${r.outcome === "done" ? "done" : "as something that cannot be done"}${r.reference ? html`, reference ${r.reference}` : null}${r.date ? html`, date ${dayOf(r.date)}` : null}${r.note ? html`: ${r.note}` : null}. <span class="code">/again</span> in <span class="code">pi-dispatch chat</span> sends that report once more.</p>`;
}

/** How a person reports the To do run `jobId` asked: the command, since no page has its buttons yet, and that a reply is none. */
export const todoReportHtml = (jobId) => html`<p class="ny__s">Report it with <span class="code">pi-dispatch chat ${jobId}</span>: tick its steps, say that it is ordered and until when, report it as done, or say that you cannot do it. A reply on its issue or pull request does not report it.</p>`;

/** The steps in one line, for a row that has no room for a list: `todo` is the operator's read, null where it was not made. */
export function todoStepsText(todo) {
  const steps = Array.isArray(todo?.steps) ? todo.steps : [];
  return steps.length === 0 ? null : steps.map((step, i) => `${i + 1}. ${step.text}${step.done ? " (ticked)" : ""}`).join(" ");
}

/** A To do's words among the ones this load read for an operator (`requestTexts`), by its record's id; null where they were not. */
export function todoWordsOf(view, id) {
  const texts = view.data?.requestTexts?.texts;
  const read = texts !== null && typeof texts === "object" && typeof id === "string" && Object.hasOwn(texts, id) ? texts[id] : null;
  return read?.todo ?? null;
}

/**
 * A To do in full, for an operator: where it stands, its steps by number (which `/tick` takes) with who ticked each, and its day, cost, person and what pi
 * wants back and does next; then how it is reported. `todo` is `questionTodoOf`'s answer, null where this page could not read it.
 */
export function todoFull(p, view, todo) {
  const stands = todoStandsText(p.question, view.now);
  const steps = Array.isArray(todo?.steps) ? todo.steps : [];
  const list = steps.length === 0 ? null : html`<ol class="ny__list">${steps.map((step, i) => html`<li>${i + 1}. ${step.done ? html`${ui.icon("done", { size: "sm" })} ` : null}${step.text}${step.done ? html` <span class="ny__who">· ticked by ${step.by}</span>` : null}</li>`)}</ol>`;
  const facts = todo === null ? [] : [
    ...(todo.neededBy ? [["Needed by", `${dayOf(todo.neededBy.date)}: ${todo.neededBy.why}`]] : []),
    ...(todo.outsideCost ? [["Costs outside", costText(todo.outsideCost)]] : []),
    ["For", typeof todo.for === "string" ? todo.for : "anyone on the project"],
    ...(Object.keys(todo.report ?? {}).length > 0 ? [["pi wants back", wantedText(todo.report)]] : []),
    ...(todo.effects?.done ? [["Once it is done", todo.effects.done]] : []),
    ...(todo.effects?.cannot ? [["If it cannot be done", todo.effects.cannot]] : []),
    ...(todo.hold ? [["Held", `by ${todo.hold.by}, until ${todoDayText(todo.hold.until)}${todo.hold.note ? `: ${todo.hold.note}` : ""}`]] : []),
  ];
  const returned = returnedHtml(p.question, view.now);
  return html`${stands === null ? null : html`<p class="ny__s">${stands}</p>`}${returned === null ? null : html`<p class="ny__s">${returned}</p>`}${returnedReportHtml(todo)}${list}${facts.length === 0 ? null : html`<dl class="wf-props">${facts.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>`}${todoReportHtml(p.jobId)}`;
}
