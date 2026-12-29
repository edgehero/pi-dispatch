/**
 * What the panels of a project's Settings share (issue #1709, the WorkProjectSettingsCalm card): the card's frame, a line it says, a
 * table, a button that opens its form, and the words of a size. A LEAF: it draws and reads nothing.
 */
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { foldHtml } from "../needs-you.mjs";
import { wfCard } from "./frame.mjs";

/** The project a panel draws, or null where the page could not read it: `p-wps-state` says that once, for all of them. */
export const projectOf = (v) => (v?.data?.projectView?.state === "ready" ? v.data.projectView : null);

export const card = (parts) => wfCard({ ...parts, cls: "wps" });
export const note = (words) => html`<p class="wf-sys__l">${words}</p>`;
/** A line the card says, `mark` before it where a person should look (`fix`) or need not (`ready`). */
export const say = (body, tone = null, mark = null) => html`<p class="${tone === null ? "wf-say" : `wf-say tone-${tone}`}">${mark === null ? null : html`${ui.mark(mark, { beside: true })} `}<span>${body}</span></p>`;
export const acts = (...buttons) => html`<div class="tk__acts">${buttons}</div>`;
export const code = (text) => html`<span class="code">${text}</span>`;
/** Facts, each value one run of text under its label, with a smaller word on it where it has one. */
export const props = (rows) => html`<dl class="wf-props">${rows.map(([k, value, small = null]) => html`<div><dt>${k}</dt><dd><span>${value}</span>${small === null ? null : html`<span class="wf-hint">${small}</span>`}</dd></div>`)}</dl>`;
export const h4 = (words) => html`<h3 class="wf-h4">${words}</h3>`;
/** A cell's words with a smaller line under them. */
export const cell = (words, small = null) => html`<span class="wt__t">${words}${small === null ? null : html`<small>${small}</small>`}</span>`;
/** The card's button that opens its own form under it, one control (bundle.css `.wl-open`). */
export const opens = (id, label, body) => html`<details class="wl-open" id="${id}"><summary class="btn btn--sm">${label}</summary>${body}</details>`;

/** A table whose cells wrap: `heads` are `[words, numeric]`, `rows` lists of cells. It scrolls inside its card where a phone has no room. */
export const wt = (label, heads, rows) => html`<div class="wt-wrap" role="region" aria-label="${label}" tabindex="0"><table class="wt wt--wrap"><thead><tr>${heads.map(([words, numeric]) => html`<th scope="col"${numeric ? html` class="num"` : null}>${words}</th>`)}</tr></thead><tbody>${rows.map((cells) => html`<tr>${cells.map((value, i) => html`<td${heads[i][1] ? html` class="num"` : null}>${value}</td>`)}</tr>`)}</tbody></table></div>`;
/** The most rows of a list a panel shows before the rest is folded: a project of thirty members, one of a few targets. */
export const PROJECT_ROWS_SHOWN = 10;
/** A list's table, its first rows shown and the rest folded under what they are called, none left out. */
export const shortTable = (label, heads, rows, rest, shown = PROJECT_ROWS_SHOWN) => html`${wt(label, heads, rows.slice(0, shown))}${rows.length <= shown ? null : foldHtml(`${rows.length - shown} more ${rest}`, wt(`More ${rest}`, heads, rows.slice(shown)))}`;
/** Facts one under another, a row each: what it is, then what it says. */
export const wtRows = (label, rows) => html`<div class="wt-wrap" role="region" aria-label="${label}" tabindex="0"><table class="wt wt--rows wt--wrap"><tbody>${rows.map(([head, value]) => html`<tr><th scope="row">${head}</th><td>${value}</td></tr>`)}</tbody></table></div>`;

export const sizeText = (mib) => (Number.isFinite(mib) ? (mib >= 1024 && mib % 256 === 0 ? `${mib / 1024} GiB` : `${mib} MiB`) : "unknown");
export const gibText = (mib) => (Number.isFinite(mib) ? `${(mib / 1024).toFixed(1)} GiB` : "unknown");
// The worker owns the evidence sentences. Convert only their memory-unit tokens, never a command or reason.
export const memoryWords = (text) => (typeof text === "string" ? text.replace(/\b(\d+(?:\.\d+)?)(g|m)\b/g, (_all, value, unit) => gibText(Number(value) * (unit === "g" ? 1024 : 1))) : text);

/**
 * Lines that say what they are about (issue #1709, the calm cards' `says`): a mark or an icon, the name, a sentence under it and its value
 * at the right, over the kit's own list. One with an `href` opens; one without says a fact alone and has no arrow. `act` is its one button, at
 * the right end of the line, and `below` a part of it that opens under it.
 */
const valueEnd = (value) => (value === null ? null : html`<small>${value}</small>`);
const sayLine = ({ mark = null, title, small = null, value = null, href = null, act = null, below = null }) => ({ mark, title, small, href, end: valueEnd(value), button: act === null && below === null ? null : html`${act}${below}` });
export const says = (rows) => ui.lineList(rows.map(sayLine), { say: true });
/** A line that opens what it is about under itself, in place of a page of its own: the same line, its arrow turned while it is open. */
export const opensLine = (row, body, { open = false, id = null } = {}) => html`<li><details class="cl-o"${id === null ? null : html` id="${id}"`}${open ? html` open` : null}><summary>${row.mark ?? null}<span>${row.title}${row.small === undefined || row.small === null ? null : html`<small>${row.small}</small>`}</span>${valueEnd(row.value ?? null)}</summary>${body}</details></li>`;
/**
 * What a card's own link at its top right opens, at the card's foot (the calm cards' "In full", "Every check", "All of it"): one control that
 * needs no script, and a page redrawn live keeps it as the reader left it.
 */
export const opensAtEnd = (id, label, body) => html`<details class="opn" id="${id}" data-live-fold><summary class="link">${label}</summary><div class="opn__b">${body}</div></details>`;
