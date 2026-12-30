/**
 * How a custom view is drawn (issue #1329, `INT-PROJECT-VIEW`, the WorkViewsCalm card's `p-wvc-custom` and `p-wvc-adopt`): the console's own
 * line over a sealed frame that shows the page, and the numbers the browser hands that frame.
 *
 * TWO PARTS, NEVER ONE. The frame stands in a panel that changes only when the view does, since a panel that is drawn again loads its
 * frame again. The numbers stand in a panel of their own, drawn again with every read, which `script.mjs` posts into the frame.
 *
 * WHY ONE IS NOT DRAWN IS SAID, with what turns it on: scripts, this console's switch, the project's switch, a page nobody can reach now.
 * An agent's copy and the chat's card draw none: a frame is a person's to look at.
 */
import { PROJECT_VIEW_CUSTOM } from "@edgehero/pi-dispatch/project-view";
import { artifactFrameHref } from "../artifact-links.mjs";
import { html } from "./html.mjs";
import * as ui from "./kit.mjs";
import { askedBox } from "./page-asked-box.mjs";
import { CUSTOM_VIEW_OFF, customViewOff } from "./project-view-custom.mjs";
import { projectViewSnapshot } from "./project-view-snapshot.mjs";
import { SOURCE_SAID } from "./project-view-sources.mjs";
import { canAct } from "./panels/common.mjs";
import { exactTimeHtml } from "./when.mjs";

export const CUSTOM_VIEW_WORDS = Object.freeze({
  scripts: "An operator sets both in that machine's .env and starts the console again.",
  host: "An operator takes the line out of that machine's .env and starts the console again.",
  project: "An operator turns them on in the project's Settings.",
  sealed: "Sealed: it reads these numbers and can ask for an action. Only you confirm one.",
  sealedOthers: "Sealed: it reads these numbers and can ask for an action. Only an operator confirms one.",
  sealedReadOnly: "Sealed: it reads these numbers. This console is read-only, so nothing it asks for can be confirmed here.",
  preview: "This is the page as it would show, with the numbers of now. Its buttons do nothing here.",
  previewUnread: "This is the page as it would show, but its numbers could not be read now, so it has none here. Its buttons do nothing here.",
  previewPartial: "This is the page as it would show, with the numbers that could be read now. Its buttons do nothing here.",
  gets: "It gets ids, numbers, fixed words and times, never a title.",
  unread: "Its numbers could not be read, so the page has the ones it was given before, or none. The next refresh tries again.",
  partial: "Its numbers are of what could be read, and the page is told so.",
  noProject: "The projects file could not be read, so whether this project shows custom views is not known.",
});
const W = CUSTOM_VIEW_WORDS;
const capital = (s) => s[0].toUpperCase() + s.slice(1);
const note = (text) => html`<p class="wf-sys__l">${text}</p>`;

export const isCustomView = (spec) => spec?.layout === PROJECT_VIEW_CUSTOM;

/** A custom view's page in words: the file, where its name is given (an agent's copy leaves it out), and whose it is. */
export function customPageText(page) {
  const name = page.file ?? page.name;
  const whose = page.resident !== undefined ? `a page ${page.resident} keeps` : page.run !== undefined ? `a file run ${page.run} kept` : `${name === undefined ? "a page " : ""}beside it in the repository`;
  return name === undefined ? whose : `${name}, ${whose}`;
}
/** Who drew the page, for the console's line over it. */
const drawnBy = (page) => (page.resident !== undefined ? page.resident : page.run !== undefined ? `run ${page.run}` : "the repository");

/** Where the page is served to the frame: `{ src }`, or `{ why }` where nobody can be shown it now. */
function sourceOf(entry, view, preview) {
  const page = entry.spec.page;
  const project = view.query.id;
  if (page.resident !== undefined) {
    const rows = view.data?.snapshot?.residents?.rows;
    if (!Array.isArray(rows)) return { why: `Which machine ${page.resident} runs on could not be read, so its page is not shown now.` };
    const row = rows.find((r) => r?.name === page.resident);
    if (row === undefined || (row.entry?.project ?? row.project ?? null) !== project) return { why: `${page.resident} is no always-on automation of this project now, so its page is not shown.` };
    return { src: artifactFrameHref({ resident: page.resident }, page.name, row.lease?.host ?? row.entry?.worker ?? null) };
  }
  // Before a person adopts it, a run's file is the run's own; after, the copy that was kept with the view.
  if (preview === "new" && page.run !== undefined) return { src: artifactFrameHref({ id: page.run }, page.name, page.host ?? null) };
  const sha = page.file === undefined ? page.sha256 : entry.page;
  if (typeof sha !== "string") return { why: "The page it names is not kept here, so there is nothing to show." };
  return { src: `/api/artifact/frame?project=${encodeURIComponent(project)}&view=${encodeURIComponent(entry.id)}&page=${sha}` };
}

/** The switch that keeps this project's custom views off, a line each, or null where none does. */
export function customViewsOff(view) {
  const projects = view.data?.snapshot?.projects?.projects;
  const declared = Array.isArray(projects) ? projects.find((p) => p?.id === view.query.id) ?? null : null;
  const off = customViewOff(view.data?.artifactSettings, declared);
  if (off !== null) return [CUSTOM_VIEW_OFF[off], W[off]];
  return Array.isArray(projects) ? null : [W.noProject];
}
/** Why the view is not drawn for this reader, a line each, or null where it is. */
const notDrawn = (view) => (view.role === "agent" || view.chat === true ? ["A page of its own, which the console alone shows."] : customViewsOff(view));

/** What stands for a proposed one, which is drawn in the preview of Adopt alone: whose page it is, and what a person can do about it here. */
export function customProposalSaid(spec, view) {
  const page = `${spec.page.name ?? spec.page.file ? customPageText(spec.page) : capital(customPageText(spec.page))}.`;
  const off = view.role === "agent" ? null : customViewsOff(view);
  if (off !== null) return html`${note(page)}${off.map(note)}${note("Until then it cannot be adopted here.")}`;
  return note(`${page} ${canAct(view) ? "Adopt shows it to you with the project's numbers first; nothing is kept until you confirm." : "An operator is shown it with the project's numbers before they adopt it."}`);
}

/** Whether a page has this view's frame, so its numbers are drawn beside it and its opening is counted. */
export const customViewDrawn = (entry, view) => isCustomView(entry?.spec) && notDrawn(view) === null && sourceOf(entry, view, null).src !== undefined;

/** Which numbers are a frame's: a preview's are its own, so the view that stands under it is never given those of a spec nobody adopted. */
const keyOf = (entry, view, preview = null) => `${preview === null ? "" : "preview:"}${view.query.id}/${entry.id}`;
// On the page the time is a `<time>`, whose words the live stream leaves out of what it compares; in a preview, which is read aloud, it is
// marked as one whose words are never said again.
const boxHtml = (entry, view, snapshot, preview = null) => {
  const { at, ...numbers } = snapshot;
  return html`<div hidden data-view-numbers="${keyOf(entry, view, preview)}">${preview === null ? html`<time datetime="">${at}</time>` : html`<time datetime="" data-time="exact">${at}</time>`}<pre>${JSON.stringify(numbers)}</pre></div>`;
};

/** The panel of its numbers: hidden, but for what is said where they could not be read whole. Null where no frame is drawn. */
export function customViewNumbers(entry, view) {
  if (!customViewDrawn(entry, view)) return null;
  const snapshot = projectViewSnapshot(entry.spec, view);
  if (snapshot === null || snapshot.state === "unread") return html`<div class="wf-card">${note(W.unread)}</div>`;
  return html`${boxHtml(entry, view, snapshot)}${snapshot.state === "partial" ? html`<div class="wf-card">${note(W.partial)}</div>` : null}`;
}

/**
 * The page in its frame, under the console's line. `preview` is a person's look at one before they confirm it, `new` or `kept` where the view has its page already: its height stays, nothing it
 * asks for is taken, and its numbers come with it, once.
 */
export function customViewHtml(entry, view, { preview = null } = {}) {
  const off = notDrawn(view);
  if (off !== null) return html`${off.map(note)}`;
  const from = sourceOf(entry, view, preview);
  if (from.src === undefined) return note(from.why);
  const key = keyOf(entry, view, preview);
  const name = entry.spec.title !== undefined && view.role === "operator" ? entry.spec.title : entry.id;
  const snapshot = projectViewSnapshot(entry.spec, view);
  const state = snapshot?.state ?? "unread";
  const at = Number.isFinite(view.data?.now) ? view.data.now : view.now;
  // In the preview the slot is read aloud, where only a whole instant stays true. On the page NOTHING here may change with a read, or the
  // live stream draws this panel again and the frame loads its page anew: the time is one with no `datetime`, whose words the stream leaves
  // out of what it compares, and the browser says a new one with each new numbers.
  const given = !preview ? html`numbers from pi-dispatch at <span data-view-given="${key}"><time datetime="" data-time="clock">${state === "unread" || !Number.isFinite(at) ? "no time yet" : `${new Date(at).toISOString().slice(11, 16)} UTC`}</time></span>`
    : state === "unread" ? "without its numbers" : html`numbers from pi-dispatch at ${exactTimeHtml(at)}`;
  const line = html`<p class="kp__strip vwc__strip">${ui.icon("shield", { size: "sm" })}<span><b>Custom view: drawn by ${drawnBy(entry.spec.page)}, ${given}.</b> ${preview ? { unread: W.previewUnread, partial: W.previewPartial }[state] ?? W.preview : canAct(view) ? W.sealed : view.role === "operator" ? W.sealedReadOnly : W.sealedOthers}${preview ? null : html` <b data-artifact-dropped hidden></b>`}</span></p>`;
  const asked = preview ? null : html` data-asked-by="${`project=${encodeURIComponent(view.query.id)}&view=${encodeURIComponent(entry.id)}`}"`;
  return html`${line}${preview ? null : askedBox(view)}<div class="vwc__frame"><iframe class="vwc__if" data-src="${from.src}" sandbox="allow-scripts" referrerpolicy="no-referrer" title="${`${name}, a page ${drawnBy(entry.spec.page)} drew`}" data-artifact-frame data-view-frame="${key}"${preview ? html` data-view-fixed` : null}${asked}></iframe></div>${preview === null || state === "unread" ? null : boxHtml(entry, view, snapshot, preview)}${preview ? null : note(`${SOURCE_SAID[entry.spec.source]}. ${W.gets}`)}`;
}

/** What a page's deciding words are said with where a person looks at it before adopting: the console's yellow line. */
export function customViewLint(words) {
  if (words.length === 0) return null;
  const quoted = words.map((w) => `"${w}"`);
  const list = quoted.length === 1 ? quoted[0] : `${quoted.slice(0, -1).join(", ")} and ${quoted.at(-1)}`;
  return html`<p class="vwc__lint">${ui.icon("attention", { size: "sm" })}<span><b>It says ${list}, as the console's own buttons do.</b> Its buttons can only ask. Adopt it if that is clear to whoever reads it.</span></p>`;
}
