/**
 * What many pages of the console draw the same: a card's frame, a project's tag, and the six lanes a task moves through. A leaf, so any panel
 * may take them.
 */
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { projectSlot } from "./overview.mjs";

/** The lanes as the strip draws them: name, icon and tone (the card's `p-whc-work`), and a reference's state. */
export const HOME_LANES = Object.freeze({
  line: Object.freeze({ name: "In line", icon: "hourglass", tone: "idle", state: "in line" }),
  work: Object.freeze({ name: "Working", icon: "running", tone: "running", state: "being worked" }),
  you: Object.freeze({ name: "Needs you", icon: "parked", tone: "parked", state: "waits for you" }),
  review: Object.freeze({ name: "In review", icon: "pr", tone: "attention", state: "in review" }),
  merge: Object.freeze({ name: "Ready to merge", icon: "done", tone: "ok", state: "ready to merge" }),
  done: Object.freeze({ name: "Done", icon: "done", tone: "ok", state: "done" }),
});

/** A card in the redesign's frame: its head (title, a sub line, an end) and its body. */
export function wfCard({ title, help = null, sub = null, end = null, body, cls = "", label = null }) {
  return html`<div class="wf-card${cls ? ` ${cls}` : ""}"${label === null ? null : html` aria-label="${label}"`}><div class="wf-card__h"><h2>${title}</h2>${help === null ? null : ui.tip(help)}${sub !== null ? html`<span class="wf-card__sub">${sub}</span>` : null}${end !== null ? html`<span class="wf-card__end">${end}</span>` : null}</div>${body}</div>`;
}

/**
 * A project's tag in its colour (`projectSlot`). `cut` is for a column of tags (the runs in short): there an id past
 * the column's width is cut with an ellipsis (`rsum__name`), with the whole id in the tag's title.
 */
export function ptagHtml(project, s, { cut = false } = {}) {
  if (typeof project !== "string") return null;
  const slot = projectSlot(project, s);
  const cls = `wf-ptag${slot === null ? "" : ` wf-ptag--${slot}`}`;
  return cut ? html`<span class="${cls}" title="${project}"><span class="rsum__name">${project}</span></span>` : html`<span class="${cls}">${project}</span>`;
}
