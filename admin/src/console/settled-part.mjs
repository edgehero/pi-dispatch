/**
 * The answers that stand, as a list (issue #1568, the WorkQuestionsCalm card's What is settled): on a task its own, in a project's Settings
 * the ones a person kept for all its tasks. The words are a person's and pi's, escaped here as every value is, and drawn on an
 * operator's page alone; whoever draws the list says how many there are to a viewer.
 */
import { shortRef } from "../words.mjs";
import { hrefOf } from "./addresses.mjs";
import { html, linesOf } from "./html.mjs";
import * as ui from "./kit.mjs";
import { foldHtml } from "./needs-you.mjs";
import { canAct, clockHtml } from "./panels/common.mjs";

/** The most answers the list shows at once, and the most of one answer: the rest of either is folded. */
const SHOWN = 8;
const LINE = 280;
export const SETTLED_LIST_WORDS = Object.freeze({ again: "Let pi ask again", earlier: "Earlier answers" });

/** One answer: what was asked, when and, for a project's, on which task it was answered, the answer, and the button that lets pi ask it again. */
function rowHtml(e, view, { action, of }) {
  const line = e.answer.replace(/\s+/g, " ").trim();
  const long = line.length > LINE;
  const act = canAct(view) ? ui.actForm({ action, hidden: [of, ["id", e.id]], label: SETTLED_LIST_WORDS.again, kind: ["ghost"] }) : null;
  const where = e.item === undefined ? null : html` on <a class="link" href="${hrefOf("task", { item: e.item })}">${shortRef(e.item)}</a>`;
  return html`<li><span>${e.question}<small>answered ${clockHtml(e.at, view.now)}${where}</small></span><b>${long ? `${line.slice(0, LINE - 1).trimEnd()}…` : linesOf(e.answer)}</b>${act}${long ? foldHtml("The whole answer", html`<p class="ny__body">${linesOf(e.answer)}</p>`) : null}</li>`;
}

/** The list, the newest answers first; those of one set, given together, in the order they were asked. `of` is the field that names whose list it is. */
export function settledList(answers, view, { action, of }) {
  const rows = [...answers].sort((a, b) => b.at - a.at).map((e) => rowHtml(e, view, { action, of }));
  const earlier = rows.slice(SHOWN);
  return html`<ul class="wq-check">${rows.slice(0, SHOWN)}</ul>${earlier.length === 0 ? null : foldHtml(SETTLED_LIST_WORDS.earlier, html`<ul class="wq-check">${earlier}</ul>`, { sub: String(earlier.length) })}`;
}
