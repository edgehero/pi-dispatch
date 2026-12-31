/**
 * What became of a request that a session handled for a person, or that a person took away with a reason (issue #1736): who, for whom, why
 * and where it was done, as `handled-requests.mjs` keeps it. An operator's alone on every page: it holds names and what somebody wrote.
 */
import { html } from "./html.mjs";
import * as ui from "./kit.mjs";
import { clockHtml } from "./panels/common.mjs";

/** Where the work was done: an address as a link by its host, a forge's own reference as it is written. */
export function handledPlace(link) {
  if (typeof link !== "string" || link === "") return null;
  if (!link.startsWith("https://")) return html`<span class="code">${link}</span>`;
  try { return ui.outLink({ href: link, label: new URL(link).host }); } catch { return html`<span class="code">${link}</span>`; }
}
const DID = Object.freeze({ withdraw: ["withdrew what pi asked", "withdrew it"], answer: ["answered what pi asked", "answered it"], report: ["reported the To do", "reported it"] });
/** Who handled it, in one sentence. */
export const handledBy = (h) => `${h.by} ${DID[h.action][0]}${h.for === undefined ? "" : ` for ${h.for}`}`;
/** Why and where, or null where neither was said. */
export function handledWhy(h) {
  const place = handledPlace(h.link);
  return h.why === undefined && place === null ? null : html`${h.why ?? null}${h.why !== undefined && place !== null ? ", " : null}${place}`;
}
/** `h` where it is what became of this very asking (a run record's `question`), else null: one asked again later has its own, or none. */
export const handledHere = (h, asked) => (h !== null && h !== undefined && h.id === asked?.id && h.generation === asked.generation ? h : null);
/** The run page's line. */
export function handledLine(h) {
  const why = handledWhy(h);
  return html`<p class="note"><b>${h.by}</b> ${DID[h.action][1]}${h.for === undefined ? null : html` for <b>${h.for}</b>`}, ${clockHtml(h.at)}${why === null ? null : html`: ${why}`}</p>`;
}
