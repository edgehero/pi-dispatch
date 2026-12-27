/**
 * A view the Assistant proposed, as its answer carries it (issue #1328, the WorkAssistantChanges card's `p-wac-view`): the view drawn
 * from the project's own numbers, and the ordinary form that adopts it.
 *
 * THE CONSOLE DRAWS IT, NEVER THE ANSWER. The conversation names a project and a view alone. What stands under those names is read from
 * the project's kept proposals for the person who looks, so the title, who asks, the picture and the digest in the form are the
 * project's own, whatever a message said of them.
 *
 * ADOPTING STAYS A PERSON'S. The form is the one the project's page has (`project-view-adopt`), pressed in the person's own session, with
 * its own preview and Confirm. It names no conversation: a card of the Assistant's may open nothing that is a person's alone
 * (`previewAction`), so nothing in the Assistant, no kept page and no agent's token adopts through it. One that changed or went away
 * after it was drawn is refused by that preview, in words.
 */
import { isProjectViewId } from "@edgehero/pi-dispatch/project-view";
import { PROJECT_ID_RE } from "@edgehero/pi-dispatch/projects";
import { hrefOf } from "./addresses.mjs";
import { html } from "./html.mjs";
import * as ui from "./kit.mjs";
import { canAct, exactTimeHtml } from "./panels/common.mjs";
import { AGENT_MARK_WORDS, VIEW_PREVIEW_LIMIT, adoptable, madeText, projectViewBody, shapeText, viewName } from "./project-view-draw.mjs";
import { loadProjectViews } from "./project-view-page.mjs";

export const CHAT_VIEW_WORDS = Object.freeze({
  unread: "The project's proposed views could not be read, so whether this one still waits is not known. Nothing can be adopted from here now.",
  adopted: "The project has this view: it was adopted.",
  later: "This view was proposed again since, and the later one waits. Look at that one before you adopt it.",
  gone: "This proposal is not there any more: it was adopted under another name, dismissed, or its 30 days are over.",
  project: "The project is not in the projects file any more.",
  broken: "This release cannot draw this view, so it cannot be adopted here.",
  foot: "You press Adopt, in your own session: the Assistant cannot. It waits on the project's Views page too.",
  readOnly: "This console takes no changes, so it cannot be adopted here.",
});

/** What a card asks to see, judged: `{ project, view, digest }`, `digest` null where the conversation does not know it, or null for what is none. */
export function proposedViewAsk({ project, view, digest = null }) {
  if (typeof project !== "string" || !PROJECT_ID_RE.test(project) || !isProjectViewId(view)) return null;
  return digest === null || (typeof digest === "string" && /^[0-9a-f]{16}$/.test(digest)) ? { project, view, digest } : null;
}

const byChat = (p) => p.by?.kind === "chat";
/** Which of the project's proposals a card is about, and what became of it: `{ state, proposal, stands }`. */
export function proposedViewState(state, { view, digest }) {
  if (state === null || state === undefined || state.unread || state.wrong || !Array.isArray(state.proposals)) return { state: "unread" };
  const waits = digest === null ? state.proposals.find((p) => p.id === view && byChat(p)) : state.proposals.find((p) => p.digest === digest);
  const own = (state.views ?? []).filter((v) => v.by?.kind !== "repository");
  if (waits !== undefined) return { state: waits.spec === null ? "broken" : "waits", proposal: waits, stands: own.find((v) => v.id === waits.id) ?? null };
  const adopted = own.find((v) => (digest === null ? v.id === view && byChat(v) : v.digest === digest));
  if (adopted !== undefined) return { state: "adopted", view: adopted };
  const later = state.proposals.find((p) => p.id === view && byChat(p));
  return later === undefined ? { state: "gone" } : { state: "later", proposal: later };
}

const line = (text) => html`<p class="muted">${text}</p>`;
const link = (href, words) => html`<a class="btn btn--sm" href="${href}">${words}</a>`;

/** The card: `state` the project's views as its page loads them, `view` who looks, `ask` what the conversation named. */
export function proposedViewHtml(state, view, ask) {
  const got = proposedViewState(state, ask);
  const at = (more) => hrefOf("project-views", { id: ask.project, ...more });
  const W = CHAT_VIEW_WORDS;
  const p = got.proposal;
  const card = (title, body, acts, foot = null) => html`<div class="as-card__h">${ui.icon(got.state === "adopted" ? "done" : "eye", { size: "sm" })}<b>${title}</b>${got.state === "waits" ? html`<span class="badge tone-idle">${AGENT_MARK_WORDS}</span>` : null}</div>${body}<div class="as-card__a">${acts}${foot === null ? null : html`<span class="muted">${foot}</span>`}</div>`;
  if (got.state === "unread" || got.state === "gone") return card(ask.view, line(W[got.state]), link(at({}), "Open the project's views"));
  if (got.state === "adopted") return card(viewName(got.view, view), line(W.adopted), link(at({ view: got.view.id }), "Open it"));
  if (got.state !== "waits") return card(viewName(p, view), line(W[got.state]), link(at({ proposal: p.key }), "Look at it"));
  const since = Number.isFinite(Date.parse(p.at ?? "")) ? html`, ${exactTimeHtml(Date.parse(p.at))}` : null;
  const facts = [["Project", ask.project], ["Shape", shapeText(p.spec)], ["Made", html`${madeText(p, view).replace(/^made /, "")}${since}`], ...(got.stands === null ? [] : [["Replaces", `the view ${p.id} the project has`]])];
  const may = adoptable(p.spec, view);
  const act = canAct(view) && may ? ui.actForm({ action: "project-view-adopt", hidden: [["project", ask.project], ["proposal", p.key], ["digest", p.digest], ...(got.stands === null ? [] : [["replace", "yes"]])], label: got.stands === null ? "Adopt" : `Replace ${p.id}`, kind: ["sm", "confirm"] }) : null;
  return card(viewName(p, view), html`<dl class="wf-props">${facts.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl><div class="vw-prop">${projectViewBody(p.spec, view, { id: `cpv-${p.key.slice(0, 8)}`, limit: VIEW_PREVIEW_LIMIT })}</div>`, html`${act}${link(at({ proposal: p.key }), "Look at it")}`, act !== null ? W.foot : may ? W.readOnly : null);
}

/** The card for the operator who asks, from their own reads; `ms` bounds them, and what was not read in time is said so. */
export async function drawProposedView(deps, ask, { pages, projects, readOnly = false, ms = 5_000 } = {}) {
  if (Array.isArray(projects) && !projects.includes(ask.project)) return String(html`<div class="as-card__h">${ui.icon("eye", { size: "sm" })}<b>${ask.view}</b></div>${line(CHAT_VIEW_WORDS.project)}`);
  const now = deps.now();
  const until = Date.now() + ms;
  const bounded = async (fn, fallback = null) => {
    let timer;
    try {
      return await Promise.race([fn(), new Promise((done) => { timer = setTimeout(done, Math.max(0, until - Date.now()), fallback); })]);
    } catch {
      return fallback;
    } finally {
      clearTimeout(timer);
    }
  };
  const snapshot = await bounded(() => deps.fleet.snapshot({ waiting: true, work: "cards" }));
  // With no projects file read, whether there is such a project is not known, and neither is what it is asked to adopt.
  const { projectViews, viewReads } = projects === null ? { projectViews: { unread: true }, viewReads: {} } : await loadProjectViews(deps, { project: ask.project, who: { role: "operator" }, now, snapshot, wanted: (state) => { const got = proposedViewState(state, ask); return got.state === "waits" ? [got.proposal.spec] : []; }, ask: bounded });
  // The conversation is read aloud as it grows, so each time in the card is said whole.
  const view = { role: "operator", now, wholeTimes: true, query: { id: ask.project }, pages, readOnly, env: {}, data: { snapshot, projectViews, viewReads, now, artifactSettings: deps.artifactSettings?.() ?? null } };
  return String(proposedViewHtml(projectViews, view, ask));
}
