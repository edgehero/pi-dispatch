/**
 * What a page that draws a project's own views loads (issue #1328): the views themselves, then what the ones it draws are drawn from.
 * A project's tab, the Overview's Views panel and a preview all go through this, so each holds the same words back from the same load.
 *
 *   const got = await loadProjectViews(deps, { project, who, now, snapshot, wanted, ask, bound })
 *   data.projectViews = got.projectViews; data.viewReads = got.viewReads
 *
 * and draws with `project-view-draw.mjs`. An agent's copy of both keys is `agentReadProjection`'s.
 *
 * A LOAD FOR ANYONE BUT A PERSON WHO OPERATES HOLDS NO WORDS. A view's title and labels, a name it filters by that the project does not have, who
 * made it and what a repository's file is called are taken out of the data itself for a viewer's own load, an agent's and the fleet chat's, not only left out of the drawing. A live load is
 * one for every role that watches, so it holds them, and the drawing keeps them from the rest.
 */
import { PROJECT_VIEW_DEFAULT_ID } from "@edgehero/pi-dispatch/project-view";
import { agentProjectViews } from "../agent-read.mjs";
import { html } from "./html.mjs";
import { customViewLint } from "./project-view-custom-draw.mjs";
import { DEFAULT_VIEW_ENTRY, VIEW_PREVIEW_LIMIT, projectViewCard } from "./project-view-draw.mjs";
import { readProjectViews } from "./project-view-sources.mjs";

/** How long a preview waits for the drawing beside its lines; past it the lines stand alone. */
export const VIEW_PREVIEW_MS = 3000;

/** The entry a page opens for the id in its address: that view, else the one the project chose, else the built-in board. */
export function projectViewEntry(state, id = null) {
  const views = Array.isArray(state?.views) ? state.views : [];
  if (id === PROJECT_VIEW_DEFAULT_ID) return DEFAULT_VIEW_ENTRY;
  if (id !== null) return views.find((v) => v.id === id) ?? null;
  return views.find((v) => v.id === (state?.default ?? null)) ?? DEFAULT_VIEW_ENTRY;
}

/**
 * `{ projectViews, viewReads }`. `wanted(state)` answers the specs the page draws, the view it opens where it is left out; `ask` bounds
 * each read by the page's deadline, as its other reads are.
 */
export async function loadProjectViews(deps, { project, who, now, snapshot, roadmap, wanted = (state) => [projectViewEntry(state).spec], ask = async (fn) => fn(), bound }) {
  const kept = typeof deps.projectViews?.read !== "function" ? { unread: true } : await ask(() => deps.projectViews.read(project), { unread: true });
  const specs = (wanted(kept) ?? []).filter((spec) => spec !== null && spec !== undefined);
  const named = [...(kept.views ?? []), ...(kept.proposals ?? [])].map((v) => v.spec).filter((spec) => spec !== null);
  const viewReads = await readProjectViews(deps, { project, specs, named: [...specs, ...named], who, now, snapshot, ...(roadmap === undefined ? {} : { roadmap }), ask, bound });
  const words = (who.live === true || who.role === "operator") && who.chat !== true;
  const own = kept.unread ? kept : { ...kept, names: viewReads.names };
  return words ? { projectViews: own, viewReads } : { projectViews: agentProjectViews(own, { pageNames: true }), viewReads: { ...viewReads, ...(viewReads.spend ? { spend: viewReads.spend.map((s) => ({ ...s, key: s.shownKey, met: undefined })) } : {}) } };
}

/** A view drawn small for the preview that makes or adopts it, for the operator who asked; null where it could not be drawn in time. */
export async function drawProjectViewPreview(deps, project, entry, { pages, ms = VIEW_PREVIEW_MS, words = [], kept = false } = {}) {
  const now = deps.now();
  const until = Date.now() + ms;
  const ask = async (fn, fallback = null) => {
    let timer;
    try {
      return await Promise.race([fn(), new Promise((done) => { timer = setTimeout(done, Math.max(0, until - Date.now()), fallback); })]);
    } catch {
      return fallback;
    } finally {
      clearTimeout(timer);
    }
  };
  const snapshot = await ask(() => deps.fleet.snapshot({ waiting: true, work: "cards", workQuick: true }));
  if (snapshot === null) return null;
  const { viewReads } = await loadProjectViews({ ...deps, projectViews: null }, { project, who: { role: "operator" }, now, snapshot, wanted: () => [entry.spec], ask });
  const view = { role: "operator", now, query: { id: project }, pages, readOnly: false, env: {}, data: { snapshot, viewReads, now, artifactSettings: deps.artifactSettings?.() ?? null } };
  return html`${customViewLint(words)}${projectViewCard(entry, view, { id: "pvp", limit: VIEW_PREVIEW_LIMIT, preview: kept ? "kept" : "new" })}`;
}
