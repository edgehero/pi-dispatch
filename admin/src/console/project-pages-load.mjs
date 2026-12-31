/**
 * What the Projects list and a project's Overview read beside the snapshot (issue #1363), and what every page of a project reads for its
 * tab row: the project's own views. Each read stands alone and is said for itself: one that throws, or that the page's deadline cuts,
 * leaves its own key unread and the others as they are.
 *
 * NO READ HERE SCANS EVERY RUN FOR ONE PANEL. What was delivered is one report for every project (the read of the Outcomes page),
 * what was paid is one read for every project (`projectsSpend`, the same count its Overview draws), and both take this machine's run files
 * from the scan the whole console shares (`makeOverviewReads`).
 *
 * WHOSE WORDS. A note that waits to be adopted is a model's text and a view's title its author's: only a load an operator's page draws, or a
 * live one an operator's tab may draw, holds them, and never the fleet chat's (`workTitlesRead` keeps the same rule).
 */
import { isMemberItem } from "@edgehero/pi-dispatch/work-sets";
import { councilOn } from "@edgehero/pi-dispatch/council-settings";
import { PROJECT_VIEW_DEFAULT_ID } from "@edgehero/pi-dispatch/project-view";
import { agentProjectViews } from "../agent-read.mjs";
import { councilDayOf, councilFacts, healthFacts, knowledgeFacts, splitFacts } from "../project-facts.mjs";
import { deliveredOf } from "../project-outcomes.mjs";
import { lastWeekShown } from "../week-view.mjs";
import { partsNowShown, PROGRESS_WEEKS, PROGRESS_YEAR, progressShown } from "../progress-view.mjs";
import { partsDraftNot, partsDraftShown } from "../parts-draft-view.mjs";
import { mainFacts, mainTriggersOf } from "../main-check-view.mjs";
import { setFacts, setProjectsOf } from "../work-set-view.mjs";
import { projectStartsOf, triggerMembers } from "../skills-view.mjs";
import { viewDrawn, viewsWanted } from "./panels/project-views.mjs";
import { customViewDrawn, isCustomView } from "./project-view-custom-draw.mjs";
import { loadProjectViews, projectViewEntry } from "./project-view-page.mjs";

/** The project pages whose tab row names the project's own views; its Overview draws them too (`homeReads`). */
export const PROJECT_TAB_PAGES = Object.freeze(["project", "project-runs", "project-roadmap", "project-roadmap-item", "project-skills", "project-knowledge", "project-progress"]);

const projectsOf = (snapshot) => (Array.isArray(snapshot?.projects?.projects) ? snapshot.projects.projects.filter((p) => typeof p?.id === "string") : []);
/** A read that throws is one that was not made: its own key says so, and no other read of the page is lost with it. */
const quietly = (askedOr) => (fn, fallback) => askedOr(() => Promise.resolve().then(fn).catch(() => fallback), fallback);
export const wordsLoad = (who) => who?.chat !== true && (who?.role === "operator" || (who?.live === true && who?.role === undefined));

/**
 * Whether main works, for each After a merge automation the snapshot names (issue #1581): `data.mainChecks`, absent where there is none or where this
 * console reads none. `words` is what an operator's page alone holds: what failed, and a merge's title. `past` for a task's page (`mainFacts`).
 */
export async function loadMainChecks(deps, { data, who, now, askedOr, past = false }) {
  const rows = mainTriggersOf(data.snapshot);
  if (typeof deps.mainCheck?.read !== "function" || rows === null || rows.length === 0) return;
  data.mainChecks = mainFacts(await quietly(askedOr)(() => deps.mainCheck.read(rows), { state: "unread" }), { words: wordsLoad(who), now, past });
}

/** The changes that span repositories, of every project or of the ones that hold the repository of `item` (issue #1319): `data.workSets`, absent where no project has two repositories. */
export async function loadWorkSets(deps, { data, askedOr, item = undefined }) {
  const projects = setProjectsOf(data.snapshot)?.filter((p) => item === undefined || isMemberItem(item, p.members)) ?? null;
  if (typeof deps.workSets?.read !== "function" || projects === null || projects.length === 0) return;
  data.workSets = setFacts(await quietly(askedOr)(() => deps.workSets.read(projects), { state: "unread" }));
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

/** Home's line of the health targets that are off (issue #1316). A console that reads none has no line, never "not read". */
export async function loadHomeHealth(deps, { data, askedOr }) {
  if (typeof deps.fleet?.health === "function") data.healthByProject = await healthOfDeps(deps, null, quietly(askedOr));
}

/** The parts of every project as they are now, in short (issue #1668): `data.partsNow`, absent where this console reads none. A person's words stand in it only for a load an operator reads. */
export async function loadPartsNow(deps, { data, who, askedOr }) {
  const projects = projectsOf(data.snapshot);
  if (typeof deps.projectProgress?.now !== "function" || projects.length === 0) return;
  data.partsNow = partsNowShown(await quietly(askedOr)(() => deps.projectProgress.now(projects), null), { operator: wordsLoad(who) });
}

/**
 * A project's weeks (issue #1668): `data.partWeeks`. `full` with what each week took, for its Progress tab, whose running week is counted for
 * the page; the Overview reads the states alone. A week the address names that is not of the last ten has the year read, the only list it is in.
 */
export async function loadPartWeeks(deps, { data, project, who, now, askedOr, week = null, year = false, full = false }) {
  if (typeof deps.projectProgress?.read !== "function" || project === null) return;
  const old = week !== null && Date.parse(week) < now - PROGRESS_WEEKS * 7 * 86_400_000 + 86_400_000;
  const count = year || old ? PROGRESS_YEAR : PROGRESS_WEEKS;
  data.partWeeks = progressShown((project.progress?.parts?.length ?? 0) === 0 ? null : await quietly(askedOr)(() => deps.projectProgress.read(project, { count, full }), null), { operator: wordsLoad(who), project });
}

/** What a project's Progress tab reads: its weeks, and whether main is tested, which says why no part moves by itself. */
export async function loadProjectProgress(deps, { data, query, who, now, askedOr }) {
  const project = projectsOf(data.snapshot).find((p) => p.id === query.id) ?? null;
  await Promise.all([loadPartWeeks(deps, { data, project, who, now, askedOr, week: query.week ?? null, year: query.range === "year", full: true }), loadMainChecks(deps, { data, who, now, askedOr }), loadPartsDraft(deps, { data, project, who, askedOr })]);
}

/** Pi's proposal of the parts, for a load an operator reads alone: `data.partsDraft` `{ terms, not, draft }`, or `{ terms, not, unread: true }`. Absent where this console asks for none. */
async function loadPartsDraft(deps, { data, project, who, askedOr }) {
  if (!wordsLoad(who) || project === null || typeof deps.partsDrafts?.latest !== "function") return;
  const got = await quietly(askedOr)(() => deps.partsDrafts.latest(project), null);
  data.partsDraft = { terms: deps.partsDrafts.terms(project), not: partsDraftNot(project), ...(got === null || got.unreadable ? { unread: true } : { draft: partsDraftShown(got.draft, project) }) };
}

/** The list's reads, side by side. */
export async function loadProjectsList(deps, { data, who, now, askedOr: ask, within }) {
  const askedOr = quietly(ask);
  const projects = projectsOf(data.snapshot);
  if (projects.length === 0) return;
  const ids = projects.map((p) => p.id);
  await Promise.all([
    async () => { data.projectsDelivered = await deliveredOfDeps(deps, askedOr); },
    async () => {
      // Every project at once, by the count its own Overview draws, over the runs of every machine.
      data.projectSplit = splitFacts(typeof deps.projectsSpend !== "function" ? null : await askedOr(() => deps.projectsSpend(ids, data.snapshot, { within }), null));
    },
    async () => { data.healthByProject = await healthOfDeps(deps, null, askedOr); },
    async () => loadMainChecks(deps, { data, who, now, askedOr: ask }),
    async () => loadWorkSets(deps, { data, askedOr }),
    async () => loadPartsNow(deps, { data, who, askedOr: ask }),
  ].map((read) => read()));
}

/** The specs a project's Overview draws: the view the project chose, or none, since the built-in board is drawn from the snapshot. */
export function homeViewsWanted(state) {
  const own = projectViewEntry(state);
  return own.id === PROJECT_VIEW_DEFAULT_ID ? [] : [own.spec];
}

/** What a project's Views page draws (issue #1328): its views, and the records of the one that is open and of the proposals drawn small. */
export async function loadProjectViewsPage(deps, { data, query, who, now, askedOr }) {
  Object.assign(data, await loadProjectViews(deps, { project: query.id, who, now, snapshot: data.snapshot, wanted: (state) => viewsWanted(state, query), ask: quietly(askedOr) }));
  await loadCustomViews(deps, { data, query, who, now, entry: viewDrawn({ query, data }), all: true, askedOr });
}

/**
 * What a custom view needs beside its numbers (issue #1329): what this console draws of one, and for an operator how often each was opened.
 * A person's own load of a page that draws one counts as an opening, on a console that takes changes: the one write a page load makes,
 * a number with no name, and none on a live tick, for an agent or where no frame is drawn.
 */
async function loadCustomViews(deps, { data, query, who, now, entry, all = false, askedOr }) {
  const state = data.projectViews ?? null;
  const custom = (Array.isArray(state?.views) ? state.views : []).filter((v) => isCustomView(v.spec));
  if (custom.length === 0 && !(Array.isArray(state?.proposals) ? state.proposals : []).some((p) => isCustomView(p.spec))) return;
  data.artifactSettings = typeof deps.artifactSettings === "function" ? deps.artifactSettings() : { renderHtml: false, scripts: false, customViews: false };
  if (all && wordsLoad(who) && typeof deps.projectViews?.opens === "function") data.viewOpens = await askedOr(() => deps.projectViews.opens(query.id, custom.map((v) => v.id)), null);
  const shown = entry !== null && customViewDrawn(entry, { role: who?.role, now, query, data });
  if (shown) data.eachCheck = true;
  const person = who?.live !== true && who?.chat !== true && who?.dashboard !== true && who?.readOnly !== true && ["operator", "viewer"].includes(who?.role);
  if (person && shown && typeof deps.projectViews?.opened === "function") await askedOr(() => deps.projectViews.opened(query.id, entry.id), null);
}

/** One project's Overview. `skills` reads its skills as its Skills tab does. */
export async function loadProjectHome(deps, { data, query, who, now, askedOr: ask, within, skills }) {
  const askedOr = quietly(ask);
  const project = projectsOf(data.snapshot).find((p) => p.id === query.id) ?? null;
  const views = async () => { Object.assign(data, await loadProjectViews(deps, { project: query.id, who, now, snapshot: data.snapshot, ...(data.roadmap === undefined ? {} : { roadmap: data.roadmap }), wanted: homeViewsWanted, ask: askedOr })); await loadCustomViews(deps, { data, query, who, now, entry: projectViewEntry(data.projectViews), askedOr }); };
  data.projectStarts = projectStartsOf(data.snapshot, query.id);
  const councils = deps.fleet?.councils;
  const crons = (Array.isArray(data.snapshot?.triggers?.triggers) ? data.snapshot.triggers.triggers : []).filter((t) => t.type === "cron" && typeof t.id === "string" && (t.roadmap === query.id || triggerMembers(t, project?.members ?? []).length > 0));
  await Promise.all([
    views,
    async () => loadMainChecks(deps, { data, who, now, askedOr }),
    async () => { data.projectsDelivered = await deliveredOfDeps(deps, askedOr); },
    // Issue #1572: last week in one sentence, from the record a worker kept of it: nothing is counted for this page.
    async () => { if (project !== null) data.lastWeek = lastWeekShown(typeof deps.weeks?.lastOf !== "function" ? null : await askedOr(() => deps.weeks.lastOf([project.id]), null), project.id); },
    async () => { data.healthByProject = await healthOfDeps(deps, query.id, askedOr); },
    async () => loadPartWeeks(deps, { data, project, who, now, askedOr: ask }),
    async () => { data.projectKnowledge = knowledgeFacts(typeof deps.knowledge?.read !== "function" ? null : await askedOr(() => deps.knowledge.read({ role: wordsLoad(who) ? "operator" : "viewer", project: query.id, within }), null), { project: query.id, words: wordsLoad(who) }); },
    async () => { if (project !== null) data.councilTallies = await talliesOf(deps, [project], askedOr, async (p) => (typeof councils.ofProject !== "function" ? null : askedOr(() => councils.ofProject(p.id).then((got) => councilDayOf(got.rows, now)), null))); },
    async () => { if (project !== null) data.projectSkills = await skills(project); },
    // Whose clock each schedule here runs by, for the words of when it starts.
    async () => { if (crons.length > 0 && typeof deps.scheduleZones === "function") data.scheduleZones = await askedOr(() => deps.scheduleZones(crons, { within }), null); },
  ].map((read) => read()));
}

/**
 * What a project knows, for its Knowledge tab (issue #1317): the counts for every reader, and for a load whose words an operator reads the
 * answers, the notes and what a person keeps for the whole project (#1568). An agent's page has no card of the last.
 */
export async function loadProjectKnowledge(deps, { data, query, who, askedOr: ask, within }) {
  const askedOr = quietly(ask);
  const words = wordsLoad(who);
  await Promise.all([
    async () => {
      const got = typeof deps.knowledge?.read !== "function" ? null : await askedOr(() => deps.knowledge.read({ role: words ? "operator" : "viewer", project: query.id, used: words, within }), null);
      data.projectKnowledge = knowledgeFacts(got, { project: query.id });
      if (words) data.knowledge = got;
    },
    async () => {
      if (who?.chat === true || who?.role === "agent") return;
      const got = typeof deps.fleet?.settledAnswers?.project !== "function" ? { unread: true } : await askedOr(() => deps.fleet.settledAnswers.project(query.id), { unread: true });
      data.projectSettled = !Array.isArray(got?.settled) ? { unread: true } : { count: got.settled.length, ...(words ? { answers: got.settled } : {}) };
    },
  ].map((read) => read()));
}

/** The names of a project's views, for the tab row of its other pages: what is kept, and none of what they are drawn from. */
export async function loadProjectTabs(deps, { data, query, who, askedOr }) {
  if (typeof deps.projectViews?.read !== "function") return;
  const kept = await quietly(askedOr)(() => deps.projectViews.read(query.id), { unread: true });
  data.projectViews = kept.unread || wordsLoad(who) ? kept : agentProjectViews(kept, { pageNames: true });
}
