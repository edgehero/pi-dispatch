/**
 * One of a project's views on a page of its own, as the WorkViewsCalm card draws it (issue #1720, `INT-PROJECT-VIEW` of issue #1328): what is in
 * it? The view first (`p-wvc-view`), the one the address names or the one the project opens with; then the project's views, each with a small
 * drawing of its shape (`p-wvc-all`), what pi proposes (`p-wvc-new`), and a line each for the rest (`p-wvc-rest`): the view the project opens with, its shape, every
 * view, what the repository gives, and Delete. New view and Change have their form on top (`p-wvc-form`).
 *
 * ONE VIEW A PAGE. Each has its own address: `?view=<id>`, `?proposal=<key>`, `?form=<source>.<layout>` (with `view` it changes that
 * one), and `rows=all` draws every row the view holds, where the page draws its first ones. Several drawn at once held the event loop, so a
 * proposal is drawn at its own address alone. What a project's own page drew at `?view=` in an earlier release lands here (`projectViewsAddressOf`).
 *
 * WHO SEES WHAT. The drawing's own rule (`project-view-draw.mjs`): an operator reads a view's title, its labels and its rows' titles, and
 * anyone else the same rows by reference. The data of a viewer's and an agent's load holds no such word (`project-view-page.mjs`). Every
 * press is a person's, with a preview and a Confirm, and the proposal says whose it is.
 */
import { PROJECT_VIEW_DEFAULT_ID, PROJECT_VIEWS_MAX } from "@edgehero/pi-dispatch/project-view";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { foldHtml } from "../needs-you.mjs";
import { customViewNumbers, isCustomView } from "../project-view-custom-draw.mjs";
import { DEFAULT_VIEW_ENTRY, LAYOUT_WORDS, madeText, projectViewCard, projectViewFilesHtml, projectViewProposals, projectViewsSaid, shapeText, VIEW_CUT, viewName, viewShapeHtml } from "../project-view-draw.mjs";
import { projectViewForm, VIEW_FORM_FIRST, viewFormKey, viewFormOf } from "../project-view-form.mjs";
import { projectViewEntry } from "../project-view-page.mjs";
import { canAct, changesOffered, count, timeHtml } from "./common.mjs";
import { card, line, operatorOf, projectTag } from "./project-list-parts.mjs";

const FORM = "p-wvc-form";
export const PROJECT_VIEWS_WORDS = Object.freeze({
  gone: "This view is no longer there: it was deleted, or its file left the repository.",
  proposalGone: "This proposal is no longer there: it was adopted, dismissed or withdrawn, or its 30 days are over.",
  builtIn: "The work board is built in: it can be neither changed nor deleted, and a project opens with it until another view is chosen.",
  file: "It is a file of the repository: it changes when the file does, and it goes when the file goes. The project can open with it.",
  own: "Drawn from pi-dispatch's own records. No outside query runs.",
  custom: "Somebody else drew this page. What it shows is its own; its numbers are pi-dispatch's, and it could pass them on.",
  form: "New view",
  formChange: "Change this view",
  formFoot: "Only fields the source has can be chosen, so a label or a milestone cannot. The preview draws the view before you confirm.",
  formUnread: "The project's views could not be read, so no form is drawn: whether a name is taken is not known.",
  full: `The project has ${PROJECT_VIEWS_MAX} views of its own, the most it keeps. Delete one first.`,
  all: "All its views",
  others: (name) => `Views of ${name}`,
  proposed: (n) => `${count(n)} ${n === 1 ? "view is" : "views are"} proposed`,
  nothingYet: "they show nothing until a person takes one",
  propose: "An agent, a job or an always-on automation may propose one. It is kept 30 days and shows nothing until a person adopts it.",
  allFoot: `A project keeps at most ${PROJECT_VIEWS_MAX} of its own, its repository's beside them.`,
  repository: "Choose the repository",
  repositoryFoot: "Whoever may merge to its default branch may then give the project a view under .pi/views/. A folder on a machine gives none.",
});
const W = PROJECT_VIEWS_WORDS;

const capital = (text) => `${text.slice(0, 1).toUpperCase()}${text.slice(1)}`;
const idOf = (view) => view.query.id;
const declaredOf = (view) => (Array.isArray(view?.data?.snapshot?.projects?.projects) ? view.data.snapshot.projects.projects : []).find((p) => p?.id === idOf(view)) ?? null;
const stateOf = (view) => view?.data?.projectViews ?? null;
const readable = (state) => state !== null && !state.unread && !state.wrong;
const link = (href, words) => html`<a class="link" href="${href}">${words}</a>`;
export const viewHref = (id, of) => hrefOf("project-views", { id, view: of });
const formHref = (id, of, key) => `${hrefOf("project-views", { id, ...(of === null ? {} : { view: of }), form: key })}#${FORM}`;
const isFile = (entry) => entry?.by?.kind === "repository";
const isBuiltIn = (entry) => entry?.id === PROJECT_VIEW_DEFAULT_ID;
const shapeOf = (spec) => (spec.source === "resident" || spec.layout === "counts" || isCustomView(spec) ? shapeText(spec) : `a ${shapeText(spec)}`);
/** How often people opened a custom view, an operator's to read (issue #1329); nothing where that was not read. */
const openedText = (view, id) => { const n = view.data?.viewOpens?.[id]; return operatorOf(view) && Number.isSafeInteger(n) ? ` Opened ${count(n)} ${n === 1 ? "time" : "times"}.` : ""; };
const openWith = (view, entry, label = "Open the project with it") => ui.actForm({ action: "project-view-default", hidden: [["project", idOf(view)], ["view", entry.id]], label, kind: ["sm"] });
const deleteForm = (view, entry) => ui.actForm({ action: "project-view-delete", hidden: [["project", idOf(view)], ["view", entry.id], ["digest", entry.digest]], label: "Delete", kind: ["sm", "ghost"] });

/** The view the page draws: null under a form, whose preview draws it, for a proposal and for one that is gone. */
export function viewDrawn(view) {
  const { view: asked, proposal, form } = view.query;
  if (proposal !== undefined || form !== undefined) return null;
  return projectViewEntry(stateOf(view), asked ?? null);
}

/**
 * How much of a view stands open: rows of a table, a timeline or a matrix, numbers of a view of counts, the lines of an always-on automation's page,
 * and the cards of a board, whose lanes and whose matrix's columns the drawing itself cuts (`VIEW_CUT`). `rows=all` draws all of it.
 */
export const VIEW_SHOWN = Object.freeze({ table: 6, timeline: 8, matrix: 7, counts: 12, resident: 7, board: VIEW_CUT.cards });
/** A table of many columns draws fewer rows: as many cells as six rows of five columns, and never under three. */
const rowsShown = (spec) => (spec.source === "resident" ? VIEW_SHOWN.resident : spec.layout === "table" ? Math.min(VIEW_SHOWN.table, Math.max(3, Math.floor(30 / Math.max(1, spec.columns?.length ?? 5)))) : VIEW_SHOWN[spec.layout]);
/** A form has the page to itself. */
const quietPage = (view) => view.query.form !== undefined;
/** The most views drawn small, and the most proposals; every one is under The rest of it. */
const TILES_SHOWN = 5;
const PROPOSALS_SHOWN = 3;

/** The specs the page draws for its address: what its load reads the sources of. */
export function viewsWanted(state, query) {
  if (query.form !== undefined) return [];
  if (query.proposal !== undefined) return [(state?.proposals ?? []).find((p) => p.key === query.proposal)?.spec ?? null];
  return [projectViewEntry(state, query.view ?? null)?.spec ?? null];
}

// ---- the head ------------------------------------------------------------------------------------------------------------------

/** The page's heading: the view's own name, or what is open. */
export function projectViewsTitle(view) {
  if (view.query.proposal !== undefined) return "A proposed view";
  if (view.query.form !== undefined) return view.query.view === undefined ? W.form : W.formChange;
  const entry = viewDrawn(view);
  return entry === null ? "A view" : isBuiltIn(entry) ? "Board" : viewName(entry, view);
}
export const projectViewsCrumb = projectViewsTitle;

/** When it was made, after who made it; nothing where that is not known. */
const madeAt = (entry, view) => (Number.isFinite(Date.parse(entry.at ?? "")) ? html`, ${timeHtml(Date.parse(entry.at), view.now)}` : null);

/** Whose a view is, in two or three words. A person's name is an operator's to read. */
function whose(entry, view) {
  const by = entry.by;
  if (isBuiltIn(entry)) return "built in";
  if (by === null || by === undefined) return "who made it is not known";
  if (by.kind === "repository") return "from the repository";
  if (by.kind === "resident") return typeof by.name === "string" ? `by ${by.name}` : "by an always-on automation";
  if (by.kind === "chat") return "by the Assistant";
  if (by.kind === "agent") return "through an agent's token";
  if (by.kind !== "person") return "drawn by pi";
  return operatorOf(view) && typeof by.name === "string" ? `by ${by.name}` : "by a person";
}
export function projectViewsHeadline(view) {
  const entry = viewDrawn(view);
  const state = stateOf(view);
  const said = view.query.proposal !== undefined ? "a view that waits for a person" : view.query.form !== undefined ? (view.query.view === undefined ? "a new view of its work" : "a view of its work") : entry === null ? "a view that is not there" : isBuiltIn(entry) ? "its tasks by lane" : `a view ${whose(entry, view)}`;
  return html`${projectTag(idOf(view), view?.data?.snapshot ?? null)} ${said}${entry !== null && readable(state) && projectViewEntry(state).id === entry.id ? ", the one it opens with" : null}`;
}
export function projectViewsEnd(view) {
  return view.query.form === undefined && changesOffered(view) && readable(stateOf(view)) ? html`<div class="wf-head__end">${ui.btn({ href: formHref(idOf(view), null, VIEW_FORM_FIRST), icon: "plus", label: W.form })}</div>` : null;
}

// ---- the panels ----------------------------------------------------------------------------------------------------------------

/** `p-wvc-view`: the view the address names, or the one proposal it asks for. */
export function viewsView(view) {
  const state = stateOf(view);
  const id = idOf(view);
  if (view.query.proposal !== undefined) {
    const p = (Array.isArray(state?.proposals) ? state.proposals : []).find((x) => x.key === view.query.proposal) ?? null;
    if (readable(state) && Array.isArray(state.proposals) && p === null) return card({ title: "Proposed view", end: link(hrefOf("project-views", { id }), "Its views"), body: line(W.proposalGone) });
    return projectViewProposals(p === null ? state : { ...state, proposals: [p], moreProposals: 0 }, view, { id: "wvo" });
  }
  if (quietPage(view)) return null;
  const lost = readable(state) && !state.missingDefault && !(state.moreViews > 0) ? null : projectViewsSaid(state);
  const entry = viewDrawn(view);
  if (entry === null) return card({ title: "View", end: link(hrefOf("project-views", { id }), "Its views"), body: readable(state) ? line(W.gone) : lost });
  const drawn = openView(view, entry);
  // The built-in board stands whatever was read of the project's own views; what could not be read is said over it.
  if (lost === null) return drawn;
  const said = card({ title: "Views", body: lost });
  return html`<div class="wf-stack">${said}${drawn}</div>`;
}
/** The open view: its first rows, with what it is, Change where a person may, and a way to all of it. */
function openView(view, entry) {
  const id = idOf(view), spec = entry.spec;
  const whole = view.query.rows === "all" || spec === null || VIEW_SHOWN[spec.layout] === undefined;
  const all = whole ? null : hrefOf("project-views", { id, view: entry.id, rows: "all" });
  const change = !changesOffered(view) || !readable(stateOf(view)) || isBuiltIn(entry) || isFile(entry) || spec === null ? null : ui.btn({ href: formHref(id, entry.id, viewFormKey(spec.source, spec.layout)), kind: ["sm"], icon: "edit", label: "Change" });
  return projectViewCard(entry, view, { id: "wv", sub: spec === null ? null : shapeOf(spec), end: change, ...(whole ? {} : { all, limit: rowsShown(spec) }) });
}

/** `p-wvc-numbers`: what the open custom view's page is given (issue #1329), in a panel of its own, so new numbers never load the page again. */
export function viewsNumbers(view) {
  const entry = viewDrawn(view);
  return entry === null ? null : customViewNumbers(entry, view);
}

/** What the view is, as facts, and why it can not be changed where it can not. */
function shapeBody(view, entry) {
  const why = isBuiltIn(entry) ? W.builtIn : isFile(entry) ? W.file : null;
  const opened = openedText(view, entry.id).trim();
  return html`${entry.spec === null ? null : viewShapeHtml(entry.spec, view)}${line(html`${capital(madeText(entry, view))}${madeAt(entry, view)}.`)}${why === null ? null : line(why)}${opened === "" ? null : line(opened)}${line(isCustomView(entry.spec) ? W.custom : W.own)}`;
}

/** `p-wvc-form`: New view and Change, drawn from the source's own fields once those are chosen. */
export function viewsForm(view) {
  if (!changesOffered(view) || view.query.form === undefined) return null;
  const state = stateOf(view);
  if (!readable(state)) return card({ title: W.form, body: line(W.formUnread) });
  const id = idOf(view);
  const at = viewFormOf(view.query.form);
  const entry = view.query.view === undefined ? null : (state.views ?? []).find((v) => v.id === view.query.view) ?? null;
  if (view.query.view !== undefined && (entry === null || isFile(entry) || entry.spec === null)) return card({ title: W.formChange, body: line(entry === null ? W.gone : isFile(entry) ? W.file : "This release cannot read this view, so it has no form for it.") });
  const own = (state.views ?? []).filter((v) => !isFile(v)).length;
  if (entry === null && own >= PROJECT_VIEWS_MAX) return card({ title: W.form, body: line(W.full) });
  return card({ title: entry === null ? W.form : W.formChange, body: html`${projectViewForm(view, { ...at, entry, slot: FORM })}${line(W.formFoot)}` });
}

/** A shape as a drawing of 120 by 58: what a view looks like, never what is in it. */
const box = (x, y, w, h) => html`<rect x="${String(x)}" y="${String(y)}" width="${String(w)}" height="${String(h)}"/>`;
const SKETCHES = Object.freeze({
  table: [[8, 10, 104, 8], [8, 24, 104, 4], [8, 34, 104, 4], [8, 44, 104, 4]],
  board: [[8, 10, 22, 40], [35, 10, 22, 26], [62, 10, 22, 34], [89, 10, 22, 14]],
  matrix: [10, 24, 38].flatMap((y) => [8, 29, 50, 71, 92].map((x) => [x, y, 17, 10])),
  timeline: [[8, 12, 46, 7], [34, 26, 52, 7], [66, 40, 46, 7]],
  counts: [[8, 14, 30, 30], [45, 14, 30, 30], [82, 14, 30, 30]],
  page: [[8, 10, 50, 38], [66, 10, 46, 16], [66, 32, 46, 16]],
});
const sketch = (spec) => html`<svg viewBox="0 0 120 58" aria-hidden="true">${spec === null ? null : SKETCHES[spec.source === "resident" || spec.layout === "custom" ? "page" : spec.layout].map((r) => box(...r))}</svg>`;

/** Every view of the project, the built-in one first, as entries. */
const entriesOf = (state) => [DEFAULT_VIEW_ENTRY, ...(readable(state) ? state.views ?? [] : [])];

/** `p-wvc-all`: the project's views, each with a small drawing of its shape and whose it is; the open one among them. */
export function viewsAll(view) {
  if (quietPage(view)) return null;
  const state = stateOf(view), id = idOf(view), open = viewDrawn(view)?.id ?? null;
  const every = entriesOf(state);
  const first = every.slice(0, TILES_SHOWN);
  const at = every.findIndex((v) => v.id === open);
  const shown = every.length <= TILES_SHOWN || at < TILES_SHOWN - 1 ? first : [...first.slice(0, TILES_SHOWN - 2), every[at], every[TILES_SHOWN - 2]];
  const tiles = shown.map((v) => html`<li><a class="${`vws${v.id === open ? " vws--on" : ""}`}" href="${viewHref(id, v.id)}"${v.id === open ? html` aria-current="true"` : null}>${sketch(v.spec)}<b>${isBuiltIn(v) ? "Board" : viewName(v, view)}</b><small>${v.spec === null ? "cannot be drawn here" : whose(v, view)}</small></a></li>`);
  const end = every.length > shown.length ? html`<a class="link" href="#${VIEWS_EVERY_ID}">All ${count(every.length)}</a>` : null;
  return card({ title: W.others(declaredOf(view)?.name || id), end, body: html`${readable(state) ? null : line("Its own views could not be read.")}<ul class="${every.length > TILES_SHOWN ? "vwl vwl--more" : "vwl"}">${tiles}</ul>` });
}

/** The proposals that wait, each as a line: its name, its shape and who asks, and the way to see it drawn. One nobody can draw can only be dismissed. */
function proposalLines(view, state, list) {
  const id = idOf(view);
  const own = new Set((state.views ?? []).filter((v) => !isFile(v)).map((v) => v.id));
  return ui.lineList(list.map((p) => {
    const since = Number.isFinite(Date.parse(p.at ?? "")) ? timeHtml(Date.parse(p.at), view.now) : "since when is not known";
    const small = p.spec === null ? html`This release cannot draw it. ${capital(madeText(p, view))}, ${since}.` : html`${capital(shapeText(p.spec))}, ${madeText(p, view)}, ${since}.${own.has(p.id) ? " It would replace the one you have." : null}`;
    const button = p.spec !== null ? ui.btn({ href: hrefOf("project-views", { id, proposal: p.key }), kind: ["sm"], label: "Look at it" }) : canAct(view) ? ui.actForm({ action: "project-view-dismiss", hidden: [["project", id], ["proposal", p.key]], label: "Dismiss", kind: ["sm", "ghost"] }) : null;
    return { mark: "layers", title: viewName(p, view), small, button };
  }), { say: true });
}
const moreKept = (state) => (state.moreProposals > 0 ? line(`${count(state.moreProposals)} more ${state.moreProposals === 1 ? "proposal is" : "proposals are"} kept that this release cannot read.`) : null);

/** `p-wvc-new`: what pi proposes, each to look at before anything of it shows. Not drawn where none waits. */
export function viewsProposed(view) {
  if (view.query.proposal !== undefined || quietPage(view)) return null;
  const state = stateOf(view);
  if (state === null || state.unread || !Array.isArray(state.proposals)) return card({ title: "Proposed views", body: line("The proposed views could not be read, so whether one waits is not known.") });
  const n = state.proposals.length;
  if (n === 0) return state.moreProposals > 0 ? card({ title: "Proposed views", body: moreKept(state) }) : null;
  const more = n > PROPOSALS_SHOWN ? html`<a class="cl-more" href="#${VIEWS_PROPOSED_ID}">All ${count(n)}</a>` : null;
  return card({ title: W.proposed(n), sub: W.nothingYet, body: html`${proposalLines(view, state, state.proposals.slice(0, PROPOSALS_SHOWN))}${more}${moreKept(state)}` });
}

/** Every view as a line, with what it is and which one the project opens with; one this release cannot read stands in its place with Delete. */
function everyView(view, state) {
  const id = idOf(view), chosen = projectViewEntry(state).id, act = changesOffered(view) && readable(state);
  const opens = (entry) => (readable(state) && chosen === entry ? " The project opens with it." : null);
  const row = (icon, title, small, acts = null) => html`<li>${ui.icon(icon, { size: "sm" })}<span><b>${title}</b><small>${small}</small>${acts === null ? null : html`<div class="tk__acts">${acts}</div>`}</span></li>`;
  const rows = entriesOf(state).map((v) => (isBuiltIn(v)
    ? row("layers", link(viewHref(id, v.id), "The work board"), html`built in: it can be neither changed nor deleted.${opens(v.id)}`)
    : v.spec === null
      ? row("attention", viewName(v, view), html`${operatorOf(view) ? `This release cannot draw this view: its ${v.broken?.field ?? "spec"} ${v.broken?.rule ?? "could not be read"}.` : "This release cannot draw this view."}</small><small>It is kept as it is, ${madeText(v, view)}${madeAt(v, view)}.`, act && !isFile(v) ? deleteForm(view, v) : null)
      : row("eye", link(viewHref(id, v.id), viewName(v, view)), html`${shapeOf(v.spec)}, ${madeText(v, view)}${madeAt(v, view)}.${opens(v.id)}${openedText(view, v.id)}`)));
  return html`${readable(state) ? null : projectViewsSaid(state)}<ul class="wf-next">${rows}</ul>${line(W.allFoot)}${line(W.propose)}`;
}

/** The ids of the folds a link opens (script.mjs, `openNamedFold`). */
export const VIEWS_EVERY_ID = "wvr-all";
export const VIEWS_PROPOSED_ID = "wvr-new";
export const VIEWS_SHAPE_ID = "wvr-shape";
export const VIEWS_REPOSITORY_ID = "wvr-repo";

/** `p-wvc-rest`: the view the project opens with, this one's shape, every view and proposal, what the repository gives, and Delete. */
export function viewsRest(view) {
  if (quietPage(view)) return null;
  const state = stateOf(view), entry = viewDrawn(view), known = readable(state);
  const act = changesOffered(view) && known;
  const chosen = known ? projectViewEntry(state) : null;
  const now = chosen === null ? "which one is not known" : `now it opens with ${isBuiltIn(chosen) ? "the board" : viewName(chosen, view)}`;
  const opensWith = entry === null || entry.spec === null ? null
    : chosen !== null && chosen.id === entry.id ? { icon: "flag", title: "The project opens with this view" }
      : act ? { icon: "flag", title: "Open the project with it", small: now, id: "wvr-open", body: html`<div class="tk__acts">${openWith(view, entry)}</div>`, live: true }
        : { icon: "flag", title: "The view it opens with", small: now };
  const files = !known || typeof state.repository !== "string" ? null : (state.views ?? []).filter(isFile).length;
  const bad = known && Array.isArray(state.files?.refused) ? state.files.refused.length : 0;
  const waiting = known && Array.isArray(state.proposals) ? state.proposals : [];
  return card({
    title: ui.REST_TITLE,
    body: ui.ways([
      opensWith,
      entry === null ? null : { icon: "layers", title: "Its shape", small: entry.spec === null ? null : LAYOUT_WORDS[entry.spec.layout].toLowerCase(), id: VIEWS_SHAPE_ID, body: shapeBody(view, entry) },
      { icon: "eye", title: W.all, small: known ? count(entriesOf(state).length) : "not read", id: VIEWS_EVERY_ID, body: everyView(view, state) },
      waiting.length > PROPOSALS_SHOWN && view.query.proposal === undefined ? { icon: "plus", title: "Every proposed view", small: count(waiting.length), id: VIEWS_PROPOSED_ID, body: proposalLines(view, state, waiting) } : null,
      { icon: "git", title: "Views from the repository", small: files === null ? (known ? "none is chosen" : "not read") : `${count(files)}${bad > 0 ? `, and ${count(bad)} to fix` : ""}`, id: VIEWS_REPOSITORY_ID, body: projectViewFilesHtml(state, view, { href: (of) => (projectViewEntry(state, of) === null ? null : viewHref(idOf(view), of)), end: repositoryForm(view, state), bare: true }) },
      !act || entry === null || isBuiltIn(entry) || isFile(entry) ? null : { icon: "cancel", title: "Delete this view", small: "it says first how to undo it", id: "wvr-delete", body: html`<div class="tk__acts">${deleteForm(view, entry)}</div>`, live: true },
    ]),
  });
}
/** The choice of the repository, one of the project's own on a forge or none. */
function repositoryForm(view, state) {
  if (!changesOffered(view) || !readable(state)) return null;
  const members = (declaredOf(view)?.members ?? []).map((m) => (typeof m === "string" ? m : m?.label)).filter((m) => typeof m === "string" && /^[a-z]+:/.test(m) && !m.startsWith("local:"));
  if (members.length === 0) return line("The project has no repository on a forge, so none can give it views.");
  const now = state.repository ?? "";
  const options = [{ value: "", label: "None" }, ...members.map((m) => ({ value: m, label: m }))];
  const control = ui.field({ label: "Repository", id: "wv-repo", control: ui.select({ id: "wv-repo", name: "repository", value: now, options }), hint: W.repositoryFoot });
  return foldHtml(W.repository, html`<form class="act" data-action="project-view-repository" autocomplete="off">${ui.hiddenFields([["project", idOf(view)]])}<div class="stack">${control}<div class="tk__acts">${ui.btn({ type: "submit", kind: ["sm"], icon: "eye", label: "Preview the choice" })}</div></div></form>`, { sub: now === "" ? "none" : now.replace(/^[a-z]+:/, "") });
}

export const PROJECT_VIEWS_PANELS = Object.freeze([
  [FORM, viewsForm], ["p-wvc-view", viewsView], ["p-wvc-numbers", viewsNumbers], ["p-wvc-all", viewsAll], ["p-wvc-new", viewsProposed], ["p-wvc-rest", viewsRest],
]);
export const PROJECT_VIEWS_LAYOUT = Object.freeze(PROJECT_VIEWS_PANELS.map(([id]) => id));
