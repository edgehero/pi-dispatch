/**
 * A project's views on a page of their own, the WorkViews card (issue #1328, `INT-PROJECT-VIEW`): the view the address names, or the one
 * the project opens with; its shape, with Change, Open the project with it and Delete; the form New view and Change share; the proposals
 * that wait; every view of the project with the ones this release cannot read; and what its repository gives it.
 *
 * ONE VIEW A PAGE. Each has its own address: `?view=<id>`, `?proposal=<key>`, `?form=<source>.<layout>` (with `view` it changes that
 * one), and the open one stands in the card's panel for its shape. Several drawn at once held the event loop, so of the proposals the
 * first `PROPOSALS_DRAWN` are drawn small and every other opens alone. What a project's own page drew at `?view=` in an earlier release lands here
 * (`projectViewsAddressOf`).
 *
 * WHO SEES WHAT. The drawing's own rule (`project-view-draw.mjs`): an operator reads a view's title, its labels and its rows' titles, and
 * anyone else the same rows by reference. The data of a viewer's and an agent's load holds no such word (`project-view-page.mjs`). Every
 * press is a person's, with a preview and a Confirm, and the proposal says whose it is.
 */
import { PROJECT_VIEW_DEFAULT_ID, PROJECT_VIEW_SOURCES, PROJECT_VIEWS_MAX } from "@edgehero/pi-dispatch/project-view";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { foldHtml } from "../needs-you.mjs";
import { customViewNumbers, isCustomView } from "../project-view-custom-draw.mjs";
import { madeText, projectViewCard, projectViewFilesHtml, projectViewProposals, projectViewsSaid, shapeText, viewName, viewShapeHtml } from "../project-view-draw.mjs";
import { projectViewForm, VIEW_FORM_FIRST, viewFormKey, viewFormOf } from "../project-view-form.mjs";
import { projectViewEntry } from "../project-view-page.mjs";
import { changesOffered, count } from "./common.mjs";
import { card, line, operatorOf, projectTag } from "./project-list-parts.mjs";

const FORM = "p-wv-form";
export const PROJECT_VIEWS_WORDS = Object.freeze({
  gone: "This view is no longer there: it was deleted, or its file left the repository.",
  proposalGone: "This proposal is no longer there: it was adopted, dismissed or withdrawn, or its 30 days are over.",
  shape: "Shape",
  builtIn: "The work board is built in: it can be neither changed nor deleted, and a project opens with it until another view is chosen.",
  file: "It is a file of the repository: it changes when the file does, and it goes when the file goes. The project can open with it.",
  own: "Drawn from pi-dispatch's own records. No outside query runs.",
  custom: "Somebody else drew this page. What it shows is its own; its numbers are pi-dispatch's, and it could pass them on.",
  form: "New view",
  formChange: "Change this view",
  formFoot: "Only fields the source has can be chosen, so a label or a milestone cannot. The preview draws the view before you confirm.",
  formClosed: "Choose what it shows and its shape; the form then has that source's own fields.",
  formUnread: "The project's views could not be read, so no form is drawn: whether a name is taken is not known.",
  full: `The project has ${PROJECT_VIEWS_MAX} views of its own, the most it keeps. Delete one first.`,
  all: "All its views",
  allFoot: `A project keeps at most ${PROJECT_VIEWS_MAX} of its own, its repository's beside them.`,
  repository: "Choose the repository",
  repositoryFoot: "Whoever may merge to its default branch may then give the project a view under .pi/views/. A folder on a machine gives none.",
});
const W = PROJECT_VIEWS_WORDS;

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

/** The view the page draws whole: null under New view's form, for a proposal and for one that is gone. */
export function viewDrawn(view) {
  const { view: asked, proposal, form } = view.query;
  if (proposal !== undefined || (form !== undefined && asked === undefined)) return null;
  return projectViewEntry(stateOf(view), asked ?? null);
}

/** Of the proposals that wait, how many are drawn in the list; each of the others opens alone. */
export const PROPOSALS_DRAWN = 2;
/** The card's panel a view stands in: by its shape, an always-on automation's page in its own, and `view` for a table and for what cannot be drawn. */
const kindOf = (entry) => (entry === null || entry.spec === null ? "view" : entry.spec.source === "resident" ? "resident" : entry.spec.layout === "table" ? "view" : entry.spec.layout);

/** The specs the page draws for its address: what its load reads the sources of. */
export function viewsWanted(state, query) {
  if (query.form !== undefined) return query.view === undefined ? [] : [projectViewEntry(state, query.view)?.spec ?? null];
  if (query.proposal !== undefined) return [(state?.proposals ?? []).find((p) => p.key === query.proposal)?.spec ?? null];
  return [projectViewEntry(state, query.view ?? null)?.spec ?? null, ...(state?.proposals ?? []).slice(0, PROPOSALS_DRAWN).map((p) => p.spec)];
}

// ---- the head ------------------------------------------------------------------------------------------------------------------

export const projectViewsTitle = (view) => declaredOf(view)?.name || idOf(view);
/** What the page is about, for its crumb: the view's own name, or what is open. */
export function projectViewsCrumb(view) {
  if (view.query.proposal !== undefined) return "A proposed view";
  if (view.query.form !== undefined && view.query.view === undefined) return W.form;
  const entry = viewDrawn(view);
  return entry === null ? "A view" : isBuiltIn(entry) ? "Board" : viewName(entry, view);
}
export function projectViewsHeadline(view) {
  const entry = viewDrawn(view);
  const state = stateOf(view);
  const said = view.query.proposal !== undefined ? "a view that waits for a person" : view.query.form !== undefined && view.query.view === undefined ? "a new view of its work" : entry === null ? "a view that is not there" : isBuiltIn(entry) ? "its tasks by lane" : isFile(entry) ? "a view from its repository" : "a view the project made";
  return html`${projectTag(idOf(view), view?.data?.snapshot ?? null)} ${said}${entry !== null && readable(state) && projectViewEntry(state).id === entry.id ? ", the one it opens with" : null}`;
}
export function projectViewsEnd(view) {
  return changesOffered(view) && readable(stateOf(view)) ? html`<div class="wf-head__end">${ui.btn({ href: formHref(idOf(view), null, VIEW_FORM_FIRST), icon: "plus", label: W.form })}</div>` : null;
}

// ---- the panels ----------------------------------------------------------------------------------------------------------------

/** `p-wv-view`: the view whole, or the one proposal the address asks for. */
export function viewsView(view) {
  const state = stateOf(view);
  const id = idOf(view);
  if (view.query.proposal !== undefined) {
    const p = (Array.isArray(state?.proposals) ? state.proposals : []).find((x) => x.key === view.query.proposal) ?? null;
    if (readable(state) && Array.isArray(state.proposals) && p === null) return card({ title: "Proposed view", end: link(hrefOf("project-views", { id }), "Its views"), body: line(W.proposalGone) });
    return projectViewProposals(p === null ? state : { ...state, proposals: [p], moreProposals: 0 }, view, { id: "wvo" });
  }
  if (view.query.form !== undefined && view.query.view === undefined) return null;
  const lost = readable(state) && !state.missingDefault && !(state.moreViews > 0) ? null : projectViewsSaid(state);
  const entry = viewDrawn(view);
  if (entry === null) return card({ title: "View", end: link(hrefOf("project-views", { id }), "Its views"), body: readable(state) ? line(W.gone) : lost });
  const drawn = kindOf(entry) === "view" ? openView(view, entry) : null;
  // The built-in board stands whatever was read of the project's own views; what could not be read is said over it.
  if (lost === null) return drawn;
  const said = card({ title: "Views", body: lost });
  return drawn === null ? said : html`<div class="wf-stack">${said}${drawn}</div>`;
}
/** The open view whole, with the way back to the one the project opens with. */
function openView(view, entry) {
  const state = stateOf(view);
  const chosen = readable(state) && projectViewEntry(state).id === entry.id;
  return projectViewCard(entry, view, { id: "wv", back: chosen ? null : hrefOf("project-views", { id: idOf(view) }) });
}
/** `p-wv-matrix`, `-timeline`, `-board`, `-counts`, `-resident` and `-custom`: the open view where its shape is this one. */
const shapePanel = (kind) => (view) => {
  const entry = viewDrawn(view);
  return entry !== null && kindOf(entry) === kind ? openView(view, entry) : null;
};

/** `p-wv-numbers`: what the open custom view's page is given (issue #1329), in a panel of its own, so new numbers never load the page again. */
export function viewsNumbers(view) {
  const entry = viewDrawn(view);
  return entry === null ? null : customViewNumbers(entry, view);
}

/** `p-wv-shape`: what the view is, and what a person can do with it, or why not. */
export function viewsShape(view) {
  const entry = viewDrawn(view);
  if (entry === null) return null;
  const state = stateOf(view);
  const act = changesOffered(view) && readable(state);
  const chosen = projectViewEntry(state).id === entry.id;
  const why = isBuiltIn(entry) ? W.builtIn : isFile(entry) ? W.file : null;
  const change = why !== null || entry.spec === null || view.query.form !== undefined ? null : ui.btn({ href: formHref(idOf(view), entry.id, viewFormKey(entry.spec.source, entry.spec.layout)), kind: ["sm"], icon: "edit", label: "Change" });
  const open = chosen || entry.spec === null ? null : openWith(view, entry);
  const gone = why !== null ? null : deleteForm(view, entry);
  const buttons = [change, open, gone].filter((b) => b !== null);
  return card({ title: W.shape, body: html`${entry.spec === null ? null : viewShapeHtml(entry.spec, view)}${act && buttons.length > 0 ? html`<div class="tk__acts">${buttons}</div>` : null}${chosen && readable(state) ? line("The project opens with this view.") : null}${why === null ? null : line(why)}${openedText(view, entry.id) === "" ? null : line(openedText(view, entry.id).trim())}${line(isCustomView(entry.spec) ? W.custom : W.own)}` });
}

/** `p-wv-form`: New view and Change, drawn from the source's own fields once those are chosen. */
export function viewsForm(view) {
  if (!changesOffered(view) || view.query.proposal !== undefined) return null;
  const state = stateOf(view);
  if (!readable(state)) return card({ title: W.form, body: line(W.formUnread) });
  const id = idOf(view);
  const at = view.query.form === undefined ? null : viewFormOf(view.query.form);
  const entry = view.query.view === undefined || at === null ? null : (state.views ?? []).find((v) => v.id === view.query.view) ?? null;
  if (at !== null && view.query.view !== undefined && (entry === null || isFile(entry) || entry.spec === null)) return card({ title: W.formChange, body: line(entry === null ? W.gone : isFile(entry) ? W.file : "This release cannot read this view, so it has no form for it.") });
  const own = (state.views ?? []).filter((v) => !isFile(v)).length;
  if (entry === null && own >= PROJECT_VIEWS_MAX) return card({ title: W.form, body: line(W.full) });
  if (at === null) return card({ title: W.form, body: html`${line(W.formClosed)}<div class="tk__acts">${Object.entries(PROJECT_VIEW_SOURCES).map(([source, src]) => ui.btn({ href: formHref(id, null, viewFormKey(source, src.layouts.includes("table") ? "table" : src.layouts[0])), kind: ["sm"], label: src.label }))}</div>` });
  return card({ title: entry === null ? W.form : W.formChange, body: html`${projectViewForm(view, { ...at, entry, slot: FORM })}${line(W.formFoot)}` });
}

/** `p-wv-proposed`: every proposal that waits, drawn, with who asks. */
export const viewsProposed = (view) => (view.query.proposal !== undefined || view.query.form !== undefined ? null : projectViewProposals(stateOf(view), view, { id: "wvp", drawn: PROPOSALS_DRAWN, lookAt: (key) => hrefOf("project-views", { id: idOf(view), proposal: key }) }));

/** `p-wv-all`: every view, the built-in one first; one this release cannot read stands in its place with Delete. */
export function viewsAll(view) {
  const state = stateOf(view);
  const id = idOf(view);
  const chosen = projectViewEntry(state).id;
  const act = changesOffered(view) && readable(state);
  const opens = (entry) => (readable(state) && chosen === entry ? "The project opens with it." : null);
  const row = (icon, title, small, acts = null) => html`<li>${ui.icon(icon, { size: "sm" })}<span><b>${title}</b><small>${small}</small>${acts === null ? null : html`<div class="tk__acts">${acts}</div>`}</span></li>`;
  const rows = [
    row("layers", link(viewHref(id, PROJECT_VIEW_DEFAULT_ID), "The work board"), html`built in: it can be neither changed nor deleted. ${opens(PROJECT_VIEW_DEFAULT_ID)}`),
    ...(readable(state) ? state.views ?? [] : []).map((v) => (v.spec === null
      ? row("attention", viewName(v, view), html`${operatorOf(view) ? `This release cannot draw this view: its ${v.broken?.field ?? "spec"} ${v.broken?.rule ?? "could not be read"}.` : "This release cannot draw this view."}</small><small>It is kept as it is, ${madeText(v, view)}.`, act && !isFile(v) ? deleteForm(view, v) : null)
      : row("eye", link(viewHref(id, v.id), viewName(v, view)), html`${shapeOf(v.spec)}, ${madeText(v, view)}. ${opens(v.id)}${openedText(view, v.id)}`))),
  ];
  return card({ title: W.all, sub: readable(state) ? count(rows.length) : null, body: html`${readable(state) ? null : projectViewsSaid(state)}<ul class="wf-next">${rows}</ul>${line(W.allFoot)}` });
}

/** `p-wv-repository`: what its repository gives it, and which one does. */
export function viewsRepository(view) {
  if (view.query.form !== undefined || view.query.proposal !== undefined) return null;
  const state = stateOf(view);
  const id = idOf(view);
  return projectViewFilesHtml(state, view, { href: (of) => (projectViewEntry(state, of) === null ? null : viewHref(id, of)), end: repositoryForm(view, state) });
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

const SHAPES = Object.freeze(["matrix", "timeline", "board", "counts", "resident", "custom"].map((kind) => [`p-wv-${kind}`, shapePanel(kind)]));
export const PROJECT_VIEWS_PANELS = Object.freeze([
  ["p-wv-view", viewsView], ...SHAPES, ["p-wv-shape", viewsShape], [FORM, viewsForm], ["p-wv-proposed", viewsProposed], ["p-wv-all", viewsAll], ["p-wv-repository", viewsRepository], ["p-wv-numbers", viewsNumbers],
]);
export const PROJECT_VIEWS_LAYOUT = Object.freeze([{ cls: "wf-cols wf-cols--task", items: [{ cls: "wf-stack", items: ["p-wv-view", ...SHAPES.map(([id]) => id), FORM, "p-wv-proposed", "p-wv-numbers"] }, { cls: "wf-stack", items: ["p-wv-shape", "p-wv-all", "p-wv-repository"] }] }]);
