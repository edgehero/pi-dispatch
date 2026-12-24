/**
 * What the Projects list and a project's Overview read beside the snapshot (issue #1363), and what every page of a project reads for its
 * tab row: the project's own views. Each read stands alone and is said for itself: one that throws, or that the page's deadline cuts,
 * leaves its own key unread and the others as they are.
 *
 * NO READ HERE SCANS EVERY RUN FOR ONE PANEL. What was delivered is one report for every project (`makeProjectOutcomes`, kept a minute),
 * what was paid is the budget split's own counters or the one scan every spend view shares (`makeProjectSpendReader`), and a project's
 * recent runs come from a scan the whole console shares (`projectOverview`).
 *
 * WHOSE WORDS. A note that waits to be adopted is a model's text and a view's title its author's: only a load an operator's page draws, or a
 * live one an operator's tab may draw, holds them, and never the fleet chat's (`workTitlesRead` keeps the same rule).
 */
import { councilOn } from "@edgehero/pi-dispatch/council-settings";
import { PROJECT_VIEW_DEFAULT_ID } from "@edgehero/pi-dispatch/project-view";
import { agentProjectViews } from "../agent-read.mjs";
import { projectWindowStart } from "../project-view.mjs";
import { councilDayOf, councilFacts, healthFacts, knowledgeFacts, splitFacts, splitOfAllocation } from "../project-facts.mjs";
import { deliveredOf } from "../project-outcomes.mjs";
import { projectStartsOf, triggerMembers } from "../skills-view.mjs";
import { loadProjectViews, projectViewEntry } from "./project-view-page.mjs";

/** The project pages whose tab row names the project's own views; its Overview draws them too (`homeReads`). */
export const PROJECT_TAB_PAGES = Object.freeze(["project", "project-runs", "project-roadmap", "project-roadmap-item", "project-skills"]);
/** How long the week's amounts wait for Valkey, before what is left of the page's deadline. */
export const PROJECT_SPLIT_MS = 2_500;

const projectsOf = (snapshot) => (Array.isArray(snapshot?.projects?.projects) ? snapshot.projects.projects.filter((p) => typeof p?.id === "string") : []);
/** A read that throws is one that was not made: its own key says so, and no other read of the page is lost with it. */
const quietly = (askedOr) => (fn, fallback) => askedOr(() => Promise.resolve().then(fn).catch(() => fallback), fallback);
const wordsLoad = (who) => who?.chat !== true && (who?.role === "operator" || (who?.live === true && who?.role === undefined));

/** Without an envelope no project has a share: what each one's runs settled this week, from the scan every spend view shares. */
async function settledThisWeek(deps, ids, now, askedOr) {
  if (typeof deps.projectSpend !== "function") return splitFacts(null);
  const since = projectWindowStart("week", now);
  const got = await askedOr(() => Promise.all(ids.map(async (id) => [id, await deps.projectSpend(id)])), null);
  if (got === null || got.some(([, read]) => !Array.isArray(read?.parts))) return splitFacts({ state: "no-envelope", window: "week", atLeast: true, projects: Object.fromEntries(ids.map((id) => [id, {}])) });
  let atLeast = false;
  const projects = Object.fromEntries(got.map(([id, read]) => {
    const mine = read.parts.filter((p) => Date.parse(p.record?.endedAt ?? p.record?.startedAt ?? "") >= since);
    if (read.newer > 0 || mine.some((p) => !Number.isSafeInteger(p.paid?.micros) || p.paid.floor)) atLeast = true;
    return [id, { used: mine.reduce((sum, p) => sum + (Number.isSafeInteger(p.paid?.micros) ? p.paid.micros : 0), 0) }];
  }));
  return splitFacts({ state: "no-envelope", window: "week", atLeast, projects });
}

/** The councils of `projects` against their bars, one read each, kept by the reader itself. */
async function talliesOf(deps, projects, askedOr, more = async () => null) {
  const own = projects.filter((p) => councilOn(p.council));
  if (own.length === 0) return {};
  if (typeof deps.fleet?.councils?.tallyOf !== "function") return councilFacts(Object.fromEntries(own.map((p) => [p.id, null])));
  return councilFacts(Object.fromEntries(await Promise.all(own.map(async (p) => {
    const [tally, today] = await Promise.all([askedOr(() => deps.fleet.councils.tallyOf(p), null), more(p)]);
    return [p.id, tally === null && today === null ? null : { ...tally, today }];
  }))));
}

const healthOfDeps = async (deps, project, askedOr) => healthFacts(typeof deps.fleet?.health !== "function" ? null : await askedOr(() => deps.fleet.health({ project }), null));
const deliveredOfDeps = async (deps, askedOr) => deliveredOf(typeof deps.projectOutcomes !== "function" ? null : await askedOr(() => deps.projectOutcomes(), null));

/** The list's reads, side by side. */
export async function loadProjectsList(deps, { data, now, askedOr: ask, within }) {
  const askedOr = quietly(ask);
  const projects = projectsOf(data.snapshot);
  if (projects.length === 0) return;
  const ids = projects.map((p) => p.id);
  await Promise.all([
    async () => { data.projectsDelivered = await deliveredOfDeps(deps, askedOr); },
    async () => {
      const view = typeof deps.projectSplit !== "function" ? null : await askedOr(() => deps.projectSplit({ timeoutMs: within(PROJECT_SPLIT_MS) }), null);
      data.projectSplit = view?.unset === true ? await settledThisWeek(deps, ids, now, askedOr) : splitOfAllocation(view, ids);
    },
    async () => { data.healthByProject = await healthOfDeps(deps, null, askedOr); },
    async () => { data.councilTallies = await talliesOf(deps, projects, askedOr); },
  ].map((read) => read()));
}

/** The specs a project's Overview draws for its address: a view of its own, the proposal it opens, or on the Overview itself the view the project chose; the built-in board is drawn from the snapshot. */
export function viewsWanted(state, query) {
  if (typeof query.proposal === "string") return [(state?.proposals ?? []).find((p) => p.key === query.proposal)?.spec ?? null];
  if (typeof query.view === "string") return [projectViewEntry(state, query.view)?.spec ?? null];
  const own = projectViewEntry(state);
  return own.id === PROJECT_VIEW_DEFAULT_ID ? [] : [own.spec];
}

/** One project's Overview. `skills` reads its skills as its Skills tab does. */
export async function loadProjectHome(deps, { data, query, who, now, askedOr: ask, within, skills }) {
  const askedOr = quietly(ask);
  const project = projectsOf(data.snapshot).find((p) => p.id === query.id) ?? null;
  const views = async () => { Object.assign(data, await loadProjectViews(deps, { project: query.id, who, now, snapshot: data.snapshot, ...(data.roadmap === undefined ? {} : { roadmap: data.roadmap }), wanted: (state) => viewsWanted(state, query), ask: askedOr })); };
  data.projectStarts = projectStartsOf(data.snapshot, query.id);
  // A view's own tab draws that view alone, so nothing else is read for it.
  if (query.view !== undefined || query.proposal !== undefined) return views();
  const councils = deps.fleet?.councils;
  const crons = (Array.isArray(data.snapshot?.triggers?.triggers) ? data.snapshot.triggers.triggers : []).filter((t) => t.type === "cron" && typeof t.id === "string" && (t.roadmap === query.id || triggerMembers(t, project?.members ?? []).length > 0));
  await Promise.all([
    views,
    async () => { data.projectsDelivered = await deliveredOfDeps(deps, askedOr); },
    async () => { data.healthByProject = await healthOfDeps(deps, query.id, askedOr); },
    async () => { data.projectKnowledge = knowledgeFacts(typeof deps.knowledge?.read !== "function" ? null : await askedOr(() => deps.knowledge.read({ role: wordsLoad(who) ? "operator" : "viewer", project: query.id, within }), null), { project: query.id, words: wordsLoad(who) }); },
    async () => { if (project !== null) data.councilTallies = await talliesOf(deps, [project], askedOr, async (p) => (typeof councils.ofProject !== "function" ? null : askedOr(() => councils.ofProject(p.id).then((got) => councilDayOf(got.rows, now)), null))); },
    async () => { if (project !== null) data.projectSkills = await skills(project); },
    // Whose clock each schedule here runs by, for the words of when it starts.
    async () => { if (crons.length > 0 && typeof deps.scheduleZones === "function") data.scheduleZones = await askedOr(() => deps.scheduleZones(crons, { within }), null); },
  ].map((read) => read()));
}

/** The names of a project's views, for the tab row of its other pages: what is kept, and none of what they are drawn from. */
export async function loadProjectTabs(deps, { data, query, who, askedOr }) {
  if (typeof deps.projectViews?.read !== "function") return;
  const kept = await quietly(askedOr)(() => deps.projectViews.read(query.id), { unread: true });
  data.projectViews = kept.unread || wordsLoad(who) ? kept : agentProjectViews(kept);
}
