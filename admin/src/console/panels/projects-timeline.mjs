/**
 * Projects > Timeline as the WorkTimelineCalm card draws it (issue #1720, `/projects/timeline`): when is what done, and what does it wait
 * for. Every read is the page's from before: each project's roadmap from pi-dispatch's store, the central lists, the goals, what each item
 * is doing from the snapshot, and for an operator a resident's question that names an item, the titles pi-dispatch keeps of the items it
 * worked on, and what the open requests ask.
 *
 * THE CHART (`p-wtlc-chart`): the goals with a day, then at most four tasks of a project by title (`timeline-bars.mjs`), those that need a
 * person or lead to a goal first, each with what it waits for in words behind its bar. Over it the weeks (`?range=`); a project's "more" and
 * One project alone draw one project whole (`?project=`).
 *
 * YOUR ANSWER MOVES THESE (`p-wtlc-you`): each task a person is waited on for (a run's question, approval or To do, a resident's question,
 * the flow's wait for you), by what it asks. It holds up everything that waits on it, however far down and in whichever project: the page
 * follows every arrow from it (`heldUp`), and the one that holds up most stands first.
 *
 * WILL THE GOALS MAKE IT? (`p-wtlc-goals`): each open goal with its slack as goals-service.mjs worked it out (`goal-part.mjs`), or that it is
 * not known and which task keeps it so. An estimate the drawing makes is never counted.
 *
 * THE REST OF IT (`p-wtlc-rest`), a line each. Every link between tasks is the drawing with every arrow (`roadmap-gantt.mjs` `fleetGanttSvg`:
 * solid from the forge's blocked-by, dashed where only a roadmap's flow named it, in the attention tone from an item that is stuck), Only
 * what is blocked or parked (`?only=stuck`), the path to each goal, and the same facts as tables. The central lists in time, what was done
 * in 14 days, and one project alone are the others.
 *
 * WHO SEES WHAT. As the Roadmap tab: an operator reads titles, a goal's name, what a request asks and whom the flow says an item waits for;
 * a resident's question parks its item for an operator alone. A viewer reads references, days, bars, arrows and "a person".
 */
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { hrefOf } from "../addresses.mjs";
import { dayText, residentQuestionHref } from "./common.mjs";
import { forecastEnd } from "@edgehero/pi-dispatch/goal-path";
import { ROADMAP_DONE_DAYS, ROADMAP_DONE_MAX, ROADMAP_ESTIMATE_DAYS, WITH_COUNCIL, itemStatuses } from "../roadmap-status.mjs";
import { DONE_WORDS, ROADMAP_LANE_LABELS, listTimelineRows, roadmapDoneRows, roadmapModel, roadmapTimelineRows } from "./roadmap.mjs";
import { FLEET_BAND_ROWS, FLEET_ROWS_MAX, GANTT_RANGES, GANTT_WEEKS_MAX, councilDrawnText, fleetDoneNote, fleetGanttSvg, fleetNote, ganttLegend, ganttWindow } from "./roadmap-gantt.mjs";
import { ROADMAP_PARTS, roadmapItemHref } from "./roadmap-tab.mjs";
import { itsCouncilLink, projectTag } from "./project-list-parts.mjs";
import { COUNCILS_UNREAD_TEXT } from "./overview.mjs";
import { GOAL_DATE_WORDS, datedGoals, dayWords, doneGoals, goalDays, goalLines, goalLink, goalOfTasks, goalOnGantt, goalsNear, missingWords, slackWords } from "../goal-part.mjs";
import { HOVER_GOALS } from "../goals-css.mjs";
import { goalMark, isDone, stateOf } from "../goals-draw.mjs";
import { fromPlanTag } from "./goal.mjs";
import { BAR_KINDS, barsHtml, barsKey } from "./timeline-bars.mjs";
import { askedIn } from "../needs-calm.mjs";
import { holdIdOf, markOfItem, requestKindOf } from "../needs-you.mjs";
import { isTodo } from "@edgehero/pi-dispatch/question-todo";

/** The page's own words, exported for the ledger and the tests. */
export const TIMELINE_WORDS = Object.freeze({
  title: "Timeline",
  chartTitle: "Every project",
  how: "How far",
  ranges: Object.freeze({ "2w": "2 weeks", all: "To the end" }),
  toGoal: "To the last goal",
  goals: "Goals",
  whole: "Show every project",
  everything: "Every task",
  onlyStuck: "Only what is blocked or parked",
  unreadable: "The roadmaps could not be read; nothing is drawn rather than an empty timeline.",
  none: "Nothing on a roadmap yet",
  noneBody: "A project's tasks appear here once its roadmap is on and has kept an update.",
  noneStuck: "Nothing is blocked or parked",
  noneStuckBody: "No task on these roadmaps waits for a person, for its council or for an open task the forge says blocks it.",
  noneInRange: "Nothing in these weeks",
  youTitle: "Your answer moves these",
  youTitleElse: "A person's answer moves these",
  youNone: "Nothing on these roadmaps waits for you.",
  youNoneElse: "Nothing on these roadmaps waits for a person.",
  youUnread: "What waits for a person could not be read, so it is not known.",
  youPart: "What waits could not be read whole, so more may wait.",
  goalsTitle: "Will the goals make it?",
  goalsNone: "No open goal here has a day.",
  links: "Every link between tasks",
  linksSay: "from the issues, and from the roadmaps",
  alone: "One project alone",
  howDrawn: "How the bars are drawn",
  stalls: "A parked task stalls everything after it until it is answered: its arrows turn amber.",
  councilDrawn: "An item with its council is no person's yet, so its bar is grey. Until the council settles it, it is not finished and may hold up others.",
  listsDrawn: "A central list's items are drawn again under the list, with the arrows between them.",
  foot: "Each project's items as its Roadmap tab draws them: a forecast, or an estimate in its order. Neither is a promise.",
  asTable: "The same, as a table",
  listsTable: "The central lists, as a table",
});
const W = TIMELINE_WORDS;

const DAY_MS = 86_400_000;
const laneLabel = (lane) => ROADMAP_LANE_LABELS[lane] ?? (lane === null || lane === undefined ? "no lane" : String(lane));
const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);
// The card's parts as the roadmap's other pages draw them (row C's tab, an item's and an update's pages), one way for all.
const { card, note, fold } = ROADMAP_PARTS;
const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
/** A list of references in words, the first three and how many more. */
const refsWords = (refs) => (refs.length <= 3 ? refs.join(", ") : `${refs.slice(0, 3).join(", ")} and ${refs.length - 3} more`);

const STATUS_WORDS = Object.freeze({ parked: "parked", council: WITH_COUNCIL, held: "held", running: "being worked" });
export const nowWords = (r) => (r.parkedWho ? `waits for ${r.parkedWho}` : r.status ? STATUS_WORDS[r.status] : r.blocked ? "blocked" : "-");
export const fromWords = (r) => (r.waiting ? `${isoDay(Number.isFinite(r.since) ? r.since : r.start)} (${r.status === "council" ? "asked" : "waiting since"})` : `${isoDay(r.start)}${r.estimated ? " (estimated)" : ""}`);
export const DONE_FROM_WORDS = Object.freeze({ lane: "entered the roadmap", created: "opened", closed: "" });

const models = new WeakMap();

/**
 * Everything the page draws, worked out once: each project's rows with what holds them across projects, the central lists, what
 * was done, what each parked item holds up, and the page's filters. Null where the roadmaps could not be read.
 */
export function timelineModel(view) {
  if (view && models.has(view)) return models.get(view);
  const got = view?.data?.roadmaps ?? null;
  const operator = view?.role === "operator";
  const now = Number.isFinite(view?.data?.now) ? view.data.now : 0;
  if (got === null || got.unreadable) {
    const none = null;
    if (view) models.set(view, none);
    return none;
  }
  // The titles pi-dispatch keeps of the items it worked on, an operator's alone (the load reads them for nobody else).
  const kept = operator && view?.data?.roadmapTitles && typeof view.data.roadmapTitles.titles === "object" ? view.data.roadmapTitles.titles : null;
  const titles = kept === null ? {} : Object.fromEntries(Object.entries(kept).filter(([, v]) => typeof v === "string"));
  const projects = [];
  const unread = [];
  const doneAll = [];
  let doneCut = false;
  let doneUnread = 0;
  for (const { project, read } of Array.isArray(got.rows) ? got.rows : []) {
    const m = roadmapModel({ query: { id: project, ...(typeof view?.query?.repo === "string" ? { repo: view.query.repo } : {}) }, role: view?.role, readOnly: true, now: Number.isFinite(view?.now) ? view.now : now, data: { snapshot: view?.data?.snapshot ?? null, roadmap: read, now, residentItems: view?.data?.residentItems ?? null, ...(kept === null ? {} : { roadmapTitles: { titles } }) } });
    if (m.project === null) continue;
    // A roadmap that could not be read, or does not decode, is named: never drawn as one with nothing on it.
    if (m.unreadable || read?.current?.corrupt) {
      unread.push(project);
      continue;
    }
    if (m.roadmap === null) continue;
    for (const d of roadmapDoneRows(m)) doneAll.push({ ...d, project, m });
    if (m.facts?.doneCut === true) doneCut = true;
    doneUnread += Array.isArray(m.facts?.repos) ? m.facts.repos.filter((r) => r?.done === "unread").length : 0;
    projects.push({ project, m, rows: roadmapTimelineRows(m, now) });
  }
  // What is open on any of them, by reference: the forge's blocked-by link from another project's item counts where that item is
  // open in the facts of the project that holds it.
  const open = new Set(projects.flatMap(({ m }) => (Array.isArray(m.facts?.items) ? m.facts.items : []).map((i) => i?.ref).filter((r) => typeof r === "string")));
  const rows = [];
  for (const { project, m, rows: bars } of projects) {
    const factOf = new Map((Array.isArray(m.facts?.items) ? m.facts.items : []).map((i) => [i.ref, i]));
    const lanes = new Map(["now", "next", "later"].flatMap((lane) => m.lanes[lane].map((item) => [item.ref, item])));
    for (const bar of bars) {
      const raw = Array.isArray(factOf.get(bar.ref)?.blockedBy) ? factOf.get(bar.ref).blockedBy.filter((b) => typeof b === "string") : [];
      const across = raw.filter((b) => b !== bar.ref && !bar.blockedBy.includes(b) && open.has(b) && !factOf.has(b));
      const blockedBy = [...bar.blockedBy, ...across];
      const after = [...new Set([...bar.deps, ...blockedBy])].filter((a) => a !== bar.ref).map((ref) => ({ ref, flow: bar.deps.includes(ref) && !blockedBy.includes(ref) }));
      const item = lanes.get(bar.ref) ?? null;
      const since = (item?.status?.parked ?? []).map((p) => p.since).filter(Number.isFinite);
      const lane = ["now", "next", "later"].find((l) => m.lanes[l].some((i) => i.ref === bar.ref)) ?? null;
      rows.push({ ...bar, project, m, item, lane, closes: factOf.get(bar.ref)?.closes ?? [], blocked: blockedBy.length > 0, blockedBy, after, edges: after.map((a) => a.ref), parkedFrom: since.length > 0 ? Math.min(...since) : null, title: titles[bar.ref] ?? null });
    }
  }
  // What each item holds up: everything that waits on it, followed down every arrow, across projects.
  const waitsOn = new Map();
  for (const r of rows) for (const ref of r.edges) {
    if (!waitsOn.has(ref)) waitsOn.set(ref, new Set());
    waitsOn.get(ref).add(r.ref);
  }
  const heldUp = (ref) => {
    const seen = new Set();
    const stack = [...(waitsOn.get(ref) ?? [])];
    while (stack.length > 0) {
      const next = stack.pop();
      if (next === ref || seen.has(next)) continue;
      seen.add(next);
      stack.push(...(waitsOn.get(next) ?? []));
    }
    return [...seen];
  };
  // A reference short as the project that holds it draws it, wherever it stands: another project's item keeps its own short name.
  const labels = new Map([...rows, ...doneAll].map((r) => [r.ref, r.label]));
  const short = (ref) => labels.get(ref) ?? projects.map(({ m }) => m.short(ref)).find((s) => s !== ref) ?? ref;
  for (const r of rows) r.short = short;
  const done = doneAll.sort((a, b) => b.end - a.end).slice(0, ROADMAP_DONE_MAX);
  const goals = datedGoals(view?.data?.goals ?? null);
  const ended = doneGoals(view?.data?.goals ?? null, now, ROADMAP_DONE_DAYS);
  const goalOf = goalOfTasks(view?.data?.goals ?? null);
  const goalById = new Map((view?.data?.goals?.goals ?? []).map((g) => [g.id, g]));
  // One that two goals claim is given to neither until a person says which.
  const forTwo = new Set(Object.entries(view?.data?.goals?.tasks ?? {}).filter(([, at]) => at.goal === null && at.two !== undefined).map(([ref]) => ref.toLowerCase()));
  const lists = listTimelineRows(view?.data?.centralLists ?? null, rows);
  const shownIds = projects.map((p) => p.project);
  const query = view?.query ?? {};
  const project = typeof query.project === "string" ? query.project : null;
  const only = query.only === "stuck";
  const range = GANTT_RANGES.includes(query.range) ? query.range : "all";
  const model = { operator, act: operator && view?.readOnly !== true, now, got, projects, shownIds, unread, rows, done, doneAll, doneCut, doneUnread, lists, goals, ended, goalOf, forTwo, goalById, today: view?.data?.goals?.today ?? Math.floor(now / DAY_MS), heldUp, short, project, only, range, titles, listsRead: view?.data?.centralLists ?? null };
  if (view) models.set(view, model);
  return model;
}

/** Whether a row is stuck: waiting for a person, with its council (its run is parked too), or blocked by an open item. */
const stuck = (r) => r.status === "parked" || r.status === "council" || r.blocked;
/** Whether a row stands under the page's project filter. */
const inFilter = (t, project) => t.project === null || project === t.project;

/** The page's address with its filters, one of them changed. */
function hereHref(t, change) {
  const q = { project: t.project, only: t.only ? "stuck" : null, range: t.range === "all" ? null : t.range, ...change };
  return hrefOf("projects-timeline", Object.fromEntries(Object.entries(q).filter(([, v]) => v !== null && v !== undefined)));
}

/** Only what is blocked or parked, or every item, as a choice of links over the drawing with every link. */
const showSeg = (t) => ui.seg([{ label: W.everything, href: `${hereHref(t, { only: null })}#${LINKS_ID}`, on: !t.only }, { label: W.onlyStuck, href: `${hereHref(t, { only: "stuck" })}#${LINKS_ID}`, on: t.only }], { label: "Show" });

/** A row's note on a central list's band: its project and its lane on the list, in the tone of its bar. */
const listNoteKind = (r) => (r.closed ? "fin" : r.status === "parked" ? "parked" : r.status === "council" ? "council" : r.blocked ? "blocked" : r.status === "running" ? "now" : "plan");

/** Whether a row of a project or a list stands under the page's filters: its project, and what is blocked or parked alone. */
const kept = (t, r) => inFilter(t, r.project) && (!t.only || stuck(r));

/** The goals the page draws under its project filter: with one project chosen, the ones it is part of. */
const goalsShown = (t) => t.goals.filter((g) => t.project === null || g.projects.includes(t.project));
/** The goals of the filter that are completed, or were proven in the days that Done looks back (issue #1723). */
const endedShown = (t) => t.ended.filter((g) => t.project === null || g.projects.includes(t.project));
/** The bands the drawing with every link has, under the page's filters: a project each, each central list, then Done (14 days). */
function bandsOf(t) {
  const keep = (r) => kept(t, r);
  // A note names what holds a bar by the short name of the project that holds it (`t.short`), across projects too.
  const projectRow = (r) => ({ ...r, scope: "projects", note: fleetNote({ ...r.m, short: t.short }, r, r.item, fromPlanTag(r.m.read, r.ref) !== null) });
  const goals = goalsShown(t).map((g) => ({ g, drawn: goalOnGantt(g, { now: t.now, operator: t.operator }) }));
  const onPath = (r) => goals.some(({ drawn }) => drawn.path.has(r.ref));
  const link = (r) => (a) => (!a.flow && goals.some(({ drawn }) => drawn.links.has(goalLink(a.ref, r.ref))) ? { ...a, crit: true } : a);
  const bands = [];
  for (const id of t.shownIds) {
    const rows = t.rows.filter((r) => r.project === id && keep(r)).map(projectRow).map((r) => ({ ...r, ...(onPath(r) && { crit: true }), after: r.after.map(link(r)) }));
    if (rows.length > 0) bands.push({ words: id, kind: "project", rows });
  }
  // Each goal under the last of its projects drawn; one with none drawn (no roadmap, or nothing on it) has a band of its own.
  for (const { g, drawn } of goals) {
    const band = bands.findLast((b) => g.projects.includes(b.words));
    if (band) band.goals = [...(band.goals ?? []), drawn];
    else if (!t.only) bands.push({ words: g.projects.at(-1), kind: "project", rows: [], goals: [drawn] });
  }
  for (const group of t.lists.groups) {
    const id = group.id.slice("list:".length);
    const rows = t.lists.rows.filter((r) => r.list === id && keep(r)).map((r) => ({ ...r, scope: group.id, after: r.after.filter((a) => t.lists.rows.some((o) => o.list === id && o.ref === a.ref)), note: [r.where, listNoteKind(r)] }));
    if (rows.length > 0) bands.push({ words: group.label, kind: "list", rows });
  }
  if (!t.only) {
    const rows = t.done.filter((d) => inFilter(t, d.project)).map((d) => ({ ...d, title: t.titles[d.ref] ?? null, done: true, scope: "done", after: [], note: fleetDoneNote(t.now, d) }));
    if (rows.length > 0) bands.push({ words: `Done (${ROADMAP_DONE_DAYS} days)`, kind: "done", rows });
  }
  return bands;
}

/** The id of the fold with every link, of the projects one by one, of what is done, and of a central list in time. */
export const LINKS_ID = "wtl-links";
export const ALONE_ID = "wtl-alone";
export const DONE_ID = "wtl-done";
export const LISTS_ID = "wtl-lists";
/** The most tasks of a project the chart draws, of all of them together, and of one project drawn alone; and the most projects and goals. */
export const PROJECT_ROWS = 4;
export const CHART_ROWS = 16;
export const ALONE_ROWS = 12;
export const CHART_PROJECTS = 8;
export const CHART_GOALS = 3;
/** The most requests and goals the two cards under the chart name. */
export const MOVES_ROWS = 5;
export const GOAL_ROWS = 4;

const lower = (text) => `${text.charAt(0).toLowerCase()}${text.slice(1)}`;
/** A task by its title, an operator's; by its short reference to every other reader, and where pi-dispatch keeps none. */
export const nameOf = (t, ref) => (t.operator && typeof t.titles[ref] === "string" && t.titles[ref].trim() !== "" ? t.titles[ref] : t.short(ref));
/** A goal by its name, an operator's; by its day to every other reader. */
const goalName = (t, g) => (t.operator && g.name !== null ? g.name : `The goal on ${goalDays(g, t.now)}`);
/** One that is completed or proven: a viewer reads it by the day it was completed. */
const endedName = (t, g) => (t.operator && g.name !== null ? g.name : `A goal completed on ${dayText(g.goal.steps.completed.at, t.now)}`);
/** Its state behind its mark: the day it is or can be proven, or that it waits for a test. */
const endedWords = ({ goal: { state, steps, proof } }, now) => (state === "proven" ? `proven since ${dayText(steps.proven.at, now)}` : proof === null ? "completed" : proof.due > now ? `completed, proven from ${dayText(proof.due, now)}` : "completed, waits for a test");
/** The longest name that fits over the narrowest chart with a mouse, its day behind it. */
const SAID_NAME = 42;
/** The goal a task is for, as it stands behind its bar while a person points at it: its name and day. Null where the goals were not read. */
function goalSays(t, r, g, leads) {
  if (g === undefined) return null;
  if (g === null && t.forTwo.has(r.ref.toLowerCase())) return "for two goals";
  if (g === null) return leads ? "no goal of its own" : "no goal";
  const day = isDone(g) ? (g.ended !== undefined ? "ended" : g.state) : g.days !== undefined ? g.days.map((d) => dayWords(d, t.today)).join(" or ") : g.day === null ? "no day" : dayWords(g.day, t.today);
  const name = t.operator && g.name !== null ? g.name : "a goal";
  return `${name.length > SAID_NAME ? `${name.slice(0, SAID_NAME - 1).trimEnd()}…` : name}, ${day}`;
}

/** What kind of bar a task has (`BAR_KINDS`), and the words behind it: what it waits for, never a sentence. */
function barOf(t, r) {
  const after = (refs) => `after ${nameOf(t, refs[0])}${refs.length > 1 ? ` and ${refs.length - 1} more` : ""}`;
  if (r.closed) return { kind: "plan", words: "closed on the forge" };
  if (r.status === "parked") return { kind: "you", words: r.parkedBy === "wait" && r.parkedWho !== "you" ? `waits for ${r.parkedWho}` : t.operator ? "needs you" : "needs a person" };
  // Its council looks first: no person's yet, so it is not drawn as one a person holds up.
  if (r.status === "council") return { kind: r.estimated ? "guess" : "plan", words: WITH_COUNCIL };
  if (r.blocked) return { kind: "hold", words: after(r.blockedBy) };
  if (r.status === "running") return { kind: "work", words: null };
  if (r.pull) return { kind: "work", words: "in review" };
  if (r.status === "held") return { kind: r.estimated ? "guess" : "plan", words: Number.isFinite(r.heldUntil) ? `held until ${dayText(r.heldUntil, t.now)}` : "held" };
  const waits = r.after.map((a) => a.ref);
  if (r.afterWaits) return { kind: "hold", words: after([r.afterWaits.ref, ...waits.filter((ref) => ref !== r.afterWaits.ref)]) };
  return { kind: r.estimated ? "guess" : "plan", words: waits.length > 0 ? after(waits) : null };
}

/** A task's row in the chart, `goal` where it is on the way to one of the goals drawn. */
function rowOf(t, r, goal) {
  const { kind, words } = barOf(t, r);
  const title = nameOf(t, r.ref);
  const said = [kind === "you" ? words : [kind === "hold" || kind === "plan" ? null : BAR_KINDS[kind], words].filter(Boolean).join(", ") || BAR_KINDS[kind], `${dayText(r.waiting && Number.isFinite(r.since) ? r.since : r.start, t.now)} to ${dayText(r.end - 1, t.now)}`, goal ? BAR_KINDS.goal : null].filter(Boolean).join(", ");
  const own = t.goalOf(r);
  const says = goalSays(t, r, own, goal);
  return { title, href: roadmapItemHref(r.project, r.ref), kind, words, goal, start: r.start, end: r.end, say: `${title}: ${said}${says === null ? "" : own === null ? `, ${says}` : `, for ${says}`}`, own, says };
}

/** Which tasks of a project come first where not all are drawn: what needs a person, what leads to a goal, what is worked, what waits. */
const RANK = Object.freeze({ you: 0, work: 2, hold: 3 });
const rankOf = (r) => (r.kind === "you" ? 0 : r.goal ? 1 : RANK[r.kind] ?? 4);

/** How a list of `rows` bars takes the reader to the rest of them; null where every one is drawn. */
const moreLink = (n, href) => (n > 0 ? html`<a class="cl-more" href="${href}">${n} more</a>` : null);

/** What the chart draws under the page's filters: `{ win, groups, rows, goals, hidden, bands }`, `rows` every task drawn, `bands` what stands under them. */
export function chartOf(t) {
  const goals = goalsShown(t);
  const onPath = new Set(goals.flatMap((g) => (g.got?.path ?? []).map((row) => row.ref)));
  const all = t.rows.filter((r) => kept(t, r) && Number.isFinite(r.start) && Number.isFinite(r.end));
  const ends = goals.flatMap((g) => goalOnGantt(g, { now: t.now, operator: t.operator }).at);
  const win = ganttWindow([...all, ...ends.map((ms) => ({ start: ms, end: ms + 7 * DAY_MS }))], t.now, t.range);
  const inside = all.filter((r) => r.end > win.from && r.start < win.to);
  const per = new Map(t.shownIds.map((id) => [id, inside.filter((r) => r.project === id).map((r) => rowOf(t, r, onPath.has(r.ref))).map((r, i) => ({ r, i })).sort((a, b) => rankOf(a.r) - rankOf(b.r) || a.i - b.i).map(({ r }) => r)]));
  const totals = new Map(t.shownIds.map((id) => [id, all.filter((r) => r.project === id).length]));
  const busy = t.shownIds.filter((id) => totals.get(id) > 0);
  // Of many projects the ones with something that needs a person or leads to a goal are drawn, in the order they are declared.
  const picked = new Set([...busy].sort((a, b) => rankOf(per.get(a)[0] ?? {}) - rankOf(per.get(b)[0] ?? {})).slice(0, CHART_PROJECTS));
  const drawn = busy.filter((id) => picked.has(id));
  const each = t.project !== null ? ALONE_ROWS : Math.min(PROJECT_ROWS, Math.max(1, Math.floor(CHART_ROWS / Math.max(1, drawn.length))));
  return { win, goals, ended: endedShown(t), ends, all, inside, per, totals, drawn, each, hidden: busy.length - drawn.length };
}

/** The page's filter in a line, with the way out of it; null for none. */
function filterLine(t) {
  if (t.project === null && !t.only) return null;
  const said = t.project === null ? "Only what is blocked or parked" : `Only ${t.project}${t.only ? ", and of it what is blocked or parked" : ""}`;
  return html`<p class="wf-sys__l">${said}. <a class="link" href="${hereHref(t, { project: null, only: null })}">${W.whole}</a></p>`;
}

/** What the chart could not read or leaves out, a sentence each: never an empty chart without a word. */
function missingLines(t, c) {
  const listsRead = t.listsRead;
  return [
    t.unread.length > 0 ? `${t.unread.join(", ")}: the roadmap could not be read.` : null,
    Number.isSafeInteger(t.got.more) && t.got.more > 0 ? `${plural(t.got.more, "more project")} with a roadmap ${t.got.more === 1 ? "is" : "are"} not drawn: the timeline reads the first ${t.got.rows.length}.` : null,
    listsRead?.unreadable ? "The central lists could not be read, so none is drawn." : null,
    t.lists.undecoded.length > 0 ? `${t.lists.undecoded.length === 1 ? "The list" : "The lists"} ${t.lists.undecoded.join(", ")} did not decode, so ${t.lists.undecoded.length === 1 ? "it is" : "they are"} not drawn.` : null,
    t.project !== null && !t.shownIds.includes(t.project) ? `${t.project} keeps no roadmap drawn here: it has none, or its roadmap is off or could not be read.` : null,
    c !== null && c.win.cut ? `The chart ends on ${dayText(c.win.to - DAY_MS, t.now)}, after ${GANTT_WEEKS_MAX} weeks. What is planned later is under ${W.links}.` : null,
  ].filter(Boolean);
}

/**
 * The bars of `c` (`chartOf`) and their key: the goals with a day in these weeks, then each project's tasks; null where neither is there.
 * `goalSaid(g)` the words at a goal's day, `headOf(id)` what stands over a project's tasks and `moreOf(id)` where the rest of them are.
 */
export function chartBody(t, c, { goalSaid = (g) => goalDays(g, t.now), headOf, moreOf, after = null }) {
  const inWeeks = c.goals.filter((g) => goalOnGantt(g, { now: t.now, operator: t.operator }).at.some((ms) => ms >= c.win.from && ms < c.win.to));
  const endedIn = c.ended.filter((g) => g.goal.steps.completed.at >= c.win.from);
  if (c.inside.length === 0 && inWeeks.length + endedIn.length === 0) return null;
  const goals = inWeeks.slice(0, CHART_GOALS);
  const endedDrawn = endedIn.slice(0, CHART_GOALS - goals.length);
  const goalRows = [
    ...goals.map((g) => ({ title: goalName(t, g), href: hrefOf("goal", { id: g.id }), at: goalOnGantt(g, { now: t.now, operator: t.operator }).at, words: goalSaid(g), late: g.got.state === "late" || g.got.state === "past", own: t.goalById.get(g.id) })),
    ...endedDrawn.map((g) => ({ title: endedName(t, g), href: hrefOf("goal", { id: g.id }), at: [g.goal.steps.completed.at], words: endedWords(g, t.now), done: true, own: g.goal })),
  ];
  const groups = [
    ...(goalRows.length === 0 ? [] : [{ head: html`<h3>${W.goals}${moreLink(c.goals.length + c.ended.length - goalRows.length, hrefOf("goals"))}</h3>`, goals: goalRows }]),
    ...c.drawn.map((id) => {
      const rows = c.per.get(id).slice(0, c.each);
      return { head: html`<h3>${headOf(id)}${moreLink(c.totals.get(id) - rows.length, moreOf(id))}</h3>`, rows };
    }),
  ];
  const drawn = groups.flatMap((g) => g.rows ?? []);
  // What stays while a person points at a task or a goal (`HOVER_CSS`, goals-css.mjs): each goal of the chart has a number, and 0 is no goal.
  const numbers = new Map();
  for (const g of [...goalRows, ...drawn].map((r) => r.own)) if (g && !numbers.has(g.id) && numbers.size + 1 < HOVER_GOALS) numbers.set(g.id, numbers.size + 1);
  const point = (r) => ({ over: r.own ? (numbers.has(r.own.id) ? `gof-o${numbers.get(r.own.id)}` : null) : r.own === null ? "gof-o0" : null, stays: `gof-u ${r.own ? goalsNear(r.own, t.goalById, { down: r.says === undefined }).filter((id) => numbers.has(id)).map((id) => `gof-k${numbers.get(id)}`).join(" ") : "gof-k0"}`.trim() });
  return html`${barsHtml({ groups, point, win: c.win, now: t.now, day: (ms) => dayText(ms, t.now).replace(/ \d{4}$/, "") })}${after}${barsKey(drawn, t)}`;
}

/** Why a chart of these weeks has no bar while `c` holds tasks: how many stand outside them. */
export const outsideTheseWeeks = (t, c) => ui.empty({ status: "idle", icon: "clock", title: W.noneInRange, body: `${plural(c.all.length, "task")} ${c.all.length === 1 ? "stands" : "stand"} outside ${dayText(c.win.from, t.now)} to ${dayText(c.win.to - DAY_MS, t.now)}.` });

/**
 * `p-wtlc-chart`: when is what done. The goals with a day, then at most `PROJECT_ROWS` tasks of each project by title, those that need a
 * person or lead to a goal first, each with what it waits for behind its bar, and the way to the rest of them.
 */
export function timelineChart(view) {
  const t = timelineModel(view);
  if (t === null) return card({ title: W.chartTitle, body: note(W.unreadable) });
  const c = chartOf(t);
  const seg = ui.seg(GANTT_RANGES.map((r) => ({ label: r === "all" && c.goals.length > 0 ? W.toGoal : W.ranges[r], href: hereHref(t, { range: r === "all" ? null : r }), on: r === t.range })), { label: W.how });
  const top = html`${filterLine(t)}${missingLines(t, c).map(note)}`;
  const body = chartBody(t, c, {
    headOf: (id) => projectTag(id, view.data?.snapshot),
    moreOf: (id) => (t.project === id ? hrefOf("project-roadmap", { id, view: "timeline" }) : hereHref(t, { project: id })),
    after: c.hidden > 0 ? html`<p class="tl9-n"><a class="cl-more" href="#${ALONE_ID}">${plural(c.hidden, "more project")}</a></p>` : null,
  });
  const empty = () => (c.all.length > 0 ? outsideTheseWeeks(t, c) : t.only && t.rows.length > 0 ? ui.empty({ status: "ok", icon: "done", title: W.noneStuck, body: W.noneStuckBody }) : ui.empty({ status: "idle", icon: "folder", title: W.none, body: W.noneBody }));
  return card({ title: W.chartTitle, end: seg, body: html`${top}${body ?? empty()}` });
}

/** The drawing with every arrow, what it leaves out and how it is drawn, the path to each goal, and the same facts as tables. */
function linksBody(t) {
  const bands = bandsOf(t);
  const label = `Every project's roadmap, ${t.range === "2w" ? "two weeks around today" : "to the end of each"}, with what closed in ${ROADMAP_DONE_DAYS} days`;
  const drawn = fleetGanttSvg({ bands, now: t.now, range: t.range, label });
  // The notes and the tables say what the drawing draws, under the same filters: Only what is blocked or parked holds no Done,
  // and no list item without a bar, which is neither.
  const projectRows = t.rows.filter((r) => kept(t, r));
  const doneRows = t.only ? [] : t.done.filter((d) => inFilter(t, d.project));
  const listed = t.lists.rows.filter((r) => kept(t, r));
  const unbarred = t.only || t.project !== null ? [] : t.lists.unbarred;
  const estimated = projectRows.filter((r) => r.estimated && !r.waiting).length;
  const waiting = projectRows.filter((r) => r.waiting && r.status !== "council").length;
  const council = projectRows.filter((r) => r.waiting && r.status === "council").length;
  const tables = tablesHtml(t, projectRows, doneRows, listed, unbarred);
  if (drawn.svg === null) return html`${showSeg(t)}${tables}`;
  const lines = [...leftWords(t, drawn), ...doneWords(t), [W.stalls, bands.some((b) => b.kind === "list") ? W.listsDrawn : null].filter(Boolean).join(" "), ...(projectRows.some((r) => r.status === "council") ? [W.councilDrawn] : [])];
  const how = [
    estimated > 0 ? `${plural(estimated, "item")} ${estimated === 1 ? "has" : "have"} no forecast yet: drawn as an estimate of ${ROADMAP_ESTIMATE_DAYS} days each, in its roadmap's order, after what ${estimated === 1 ? "it depends" : "each depends"} on.` : null,
    waiting > 0 ? `${plural(waiting, "item")} ${waiting === 1 ? "waits" : "wait"} for a person: drawn from the day ${waiting === 1 ? "it" : "each"} began waiting to ${ROADMAP_ESTIMATE_DAYS} days after today, and what depends on ${waiting === 1 ? "it" : "them"} after that.` : null,
    councilDrawnText(council),
    W.foot,
  ].filter(Boolean);
  const waits = new Set(t.rows.filter((r) => r.status === "parked").map((r) => r.ref));
  const withCouncil = new Set(t.rows.filter((r) => r.status === "council").map((r) => r.ref));
  const paths = goalsShown(t).map((g) => fold(`The path to ${lower(goalName(t, g)) === `the goal on ${goalDays(g, t.now)}` ? lower(goalName(t, g)) : goalName(t, g)}`, null, goalLines(g, { now: t.now, short: t.short, waits, council: withCouncil, operator: t.operator, parts: ROADMAP_PARTS })));
  return html`${showSeg(t)}${drawn.svg}${ganttLegend({ goals: bands.some((b) => (b.goals ?? []).length > 0) })}${lines.map(note)}${fold(W.howDrawn, null, how.map(note))}${paths}${tables}`;
}

/** Each central list's tasks as bars by title, over the weeks of the chart, with its way to the list. */
function listsBody(t, view) {
  const { win } = chartOf(t);
  const groups = t.lists.groups.flatMap((group) => {
    const id = group.id.slice("list:".length);
    const rows = t.lists.rows.filter((r) => r.list === id && kept(t, r) && Number.isFinite(r.start) && Number.isFinite(r.end)).map((r) => ({ ...t.rows.find((o) => o.ref === r.ref && o.project === r.project), ...r }));
    if (rows.length === 0) return [];
    const shown = rows.slice(0, ALONE_ROWS).map((r) => rowOf(t, r, false));
    const more = rows.length - shown.length;
    return [{ head: html`<h3><a class="link" href="${hrefOf("projects-lists", { id })}">${rows[0].listName}</a>${more > 0 ? html`<a class="cl-more" href="${hrefOf("projects-lists", { id })}">${more} more</a>` : null}</h3>`, rows: shown }];
  });
  if (groups.length === 0) return null;
  const off = t.only || t.project !== null ? 0 : t.lists.unbarred.length;
  return { count: t.lists.rows.filter((r) => kept(t, r)).length, name: groups.length === 1 ? t.lists.rows.find((r) => kept(t, r))?.listName ?? null : null, body: html`${barsHtml({ groups, win, now: t.now, day: (ms) => dayText(ms, t.now).replace(/ \d{4}$/, "") })}${off > 0 ? note(`${plural(off, "task")} of ${groups.length === 1 ? "it" : "them"} ${off === 1 ? "is" : "are"} not planned in a project, so ${off === 1 ? "it has" : "they have"} no bar.`) : null}`, view };
}

/** What was done, a line each with how it was closed and when; `end(d)` what stands at its end. */
export const doneList = (t, done, end = () => null) => ui.lineList(done.map((d) => ({ mark: d.reason === "not-planned" ? "cancel" : "done", title: nameOf(t, d.ref), small: `${DONE_WORDS[d.reason] ?? "closed"}, ${dayText(d.end, t.now)}`, href: hrefOf("task", { item: d.ref }), end: end(d) })), { say: true });

/** `p-wtlc-rest`: every link between tasks, each central list in time, what was done in 14 days, and one project alone. */
export function timelineRest(view) {
  const t = timelineModel(view);
  if (t === null || (t.projects.length === 0 && t.lists.rows.length === 0 && t.lists.unbarred.length === 0)) return null;
  const lists = listsBody(t, view);
  const done = t.only ? [] : t.done.filter((d) => inFilter(t, d.project));
  const doneNotes = doneWords(t);
  const links = { icon: "chain", title: W.links, small: W.linksSay, id: LINKS_ID, body: linksBody(t) };
  const alone = t.shownIds.length < 2 ? null : {
    icon: "folder", title: W.alone, small: t.shownIds.length <= 5 ? t.shownIds.join(", ") : `${t.shownIds.length} projects`, id: ALONE_ID,
    body: html`<p class="tk__acts">${t.shownIds.map((id) => projectTag(id, view.data?.snapshot, hereHref(t, { project: id })))}</p>`,
  };
  return card({
    title: ui.REST_TITLE,
    body: ui.ways([
      links,
      lists === null ? null : { icon: "layers", title: lists.name === null ? "The lists, in time" : `The list ${lists.name}, in time`, small: plural(lists.count, "task"), id: LISTS_ID, body: lists.body },
      done.length === 0 && doneNotes.length === 0 ? null : { icon: "done", title: `Done in ${ROADMAP_DONE_DAYS} days`, small: `${done.length}${t.doneCut || t.doneUnread > 0 || t.doneAll.length > t.done.length ? " or more" : ""}`, id: DONE_ID, body: html`${doneList(t, done, (d) => projectTag(d.project, view.data?.snapshot))}${doneNotes.map(note)}` },
      alone,
    ]),
  });
}

const weeksOf = (d) => Math.round((d.to - d.from) / (7 * DAY_MS));

/**
 * What the drawing leaves out, a sentence each, or none: the weeks it draws, where a bar runs on past them (cut at their
 * edge) or an item lies wholly outside them (in the table), and the rows past a band's or the whole's bound. Every part is said
 * whenever it happens, so a bar never ends at the drawing's edge without a word.
 */
function leftWords(t, d) {
  const out = [];
  if (d.clipped > 0 || d.outside > 0) {
    // The weeks by their days: "2 weeks" draws from the Monday a week back to the end of the week two weeks on. Kept under a card
    // line's 160 characters at any count: the table always says where each bar begins and ends.
    const span = t.range === "all" && d.cut ? `${weeksOf(d)} weeks, ${dayText(d.from, t.now)} to ${dayText(d.to, t.now)}` : `the weeks from ${dayText(d.from, t.now)} to ${dayText(d.to, t.now)}`;
    const cut = d.clipped > 0 ? `${plural(d.clipped, "bar")} run${d.clipped === 1 ? "s" : ""} on past them, cut at their edge` : null;
    const lies = d.outside > 0 ? `${plural(d.outside, "item")} outside them ${d.outside === 1 ? "is" : "are"} in the table below` : null;
    const tail = cut !== null && lies !== null ? `${cut}, and ${lies}.` : cut !== null ? `${cut}; the table below says where ${d.clipped === 1 ? "it ends" : "each ends"}.` : `${lies}.`;
    out.push(`The timeline draws ${span}: ${tail}`);
  }
  if (d.goalsOutside > 0) out.push(`${plural(d.goalsOutside, "goal")} ${d.goalsOutside === 1 ? "has its day" : "have their days"} outside the weeks drawn; ${d.goalsOutside === 1 ? "it is" : "they are"} under Will the goals make it?`);
  if (d.left > 0) out.push(`It draws at most ${FLEET_BAND_ROWS} items a band and ${FLEET_ROWS_MAX} in all: ${plural(d.left, "more item")} ${d.left === 1 ? "is" : "are"} in the table below.`);
  return out;
}

/** What Done (14 days) may be missing: the forge's closed lists cut, or not read. */
export function doneWords(t) {
  if (t.only) return [];
  return [
    t.doneCut || t.doneAll.length > t.done.length ? `Done (${ROADMAP_DONE_DAYS} days) holds the ${ROADMAP_DONE_MAX} most recently closed; the forge's closed lists may have been cut, so one closed earlier may be missing.` : null,
    t.doneUnread > 0 ? `The closed lists of ${plural(t.doneUnread, "repository", "repositories")} did not answer at the last read, so what ${t.doneUnread === 1 ? "it" : "they"} closed is not shown.` : null,
  ].filter(Boolean);
}

/** The same facts as the chart, as tables in folds: every project's items and what closed, and each central list's items. */
function tablesHtml(t, rows, done, listed, unbarred) {
  const refs = (list) => (list.length === 0 ? "-" : html`${list.map((a, i) => html`${i ? ", " : null}<span class="code">${a}</span>`)}`);
  const projectLink = (id) => html`<a class="link" href="${hrefOf("project-roadmap", { id, view: "timeline" })}">${id}</a>`;
  const count = rows.length + done.length;
  const table = count === 0 ? null : fold(W.asTable, plural(count, "row"), ui.tbl({
    label: "Every project's roadmap",
    stack: true,
    heads: ["Project", "Item", "Lane", "Now", "From", "Until", "Depends on"],
    rows: [
      ...rows.map((r) => [projectLink(r.project), html`<span class="code">${r.ref}</span>`, laneLabel(r.lane), nowWords(r), fromWords(r), isoDay(r.end), refs(r.edges)]),
      ...done.map((d) => [projectLink(d.project), html`<span class="code">${d.ref}</span>`, `Done (${ROADMAP_DONE_DAYS} days)`, DONE_WORDS[d.reason] ?? "closed", `${isoDay(d.began)}${DONE_FROM_WORDS[d.from] ? ` (${DONE_FROM_WORDS[d.from]})` : ""}`, isoDay(d.end), "-"]),
    ],
  }));
  const listLink = (id, name) => html`<a class="link" href="${hrefOf("projects-lists", { id })}">${name}</a>`;
  const listCount = listed.length + unbarred.length;
  const lists = listCount === 0 ? null : fold(W.listsTable, plural(listCount, "item"), ui.tbl({
    label: "Every central list",
    stack: true,
    heads: ["List", "Item", "Project", "Lane on the list", "Now", "From", "Until"],
    rows: [
      ...listed.map((r) => [listLink(r.list, r.listName), html`<span class="code">${r.ref}</span>`, r.project, laneLabel(r.listLane), nowWords(r), fromWords(r), isoDay(r.end)]),
      ...unbarred.map((u) => [listLink(u.list, u.listName), html`<span class="code">${u.ref}</span>`, "-", laneLabel(u.listLane), "no bar: not on its project's Now, Next or Later", "-", "-"]),
    ],
  }));
  return html`${table}${lists}`;
}

/** Where a person decides what a task waits for: the resident's question, or its task's page; none for the flow's own wait. */
export function decideHref(r, p) {
  if (p.by === "resident") return typeof p.questionId === "string" ? residentQuestionHref(p.resident, p.questionId) : null;
  if (p.by === "wait") return roadmapItemHref(r.project, r.ref);
  return hrefOf("task", { item: r.ref });
}

/** What a task waits for in a few words, for a line whose title is the task's own. */
function waitsWords(t, r, p) {
  if (!t.operator) return "waits for a person";
  if (p.by === "approval") return "waits for your approval";
  if (p.by === "resident") return `${p.resident} asks: ${(p.cueWords ?? "Awaiting input").toLowerCase()}`;
  if (p.by === "wait") return r.parkedWho === "you" || r.parkedWho === undefined ? "waits for you" : `waits for ${r.parkedWho}`;
  return p.todo === true ? "waits for you to do it" : "waits for your answer";
}

/**
 * The requests whose words the page draws, for its load to read: those that park an item on Now, Next or Later of these roadmaps, by the
 * rule that parks its bar (`itemStatuses`), and no other request of the deployment. `{ questions, approvals }`, as `requestTexts` takes them.
 */
export function timelineRequestIds({ snapshot = null, roadmaps = null, residentItems = null, now = null }) {
  const projects = Array.isArray(snapshot?.projects?.projects) ? snapshot.projects.projects : [];
  const waits = Array.isArray(snapshot?.parked) ? snapshot.parked : [];
  const [questions, approvals] = [new Set(), new Set()];
  for (const { project, read } of Array.isArray(roadmaps?.rows) ? roadmaps.rows : []) {
    const lanes = read?.current?.roadmap?.lanes;
    const on = new Set(["now", "next", "later"].flatMap((lane) => (Array.isArray(lanes?.[lane]) ? lanes[lane] : [])));
    if (on.size === 0) continue;
    const statuses = itemStatuses(snapshot, projects.find((p) => p.id === project)?.members ?? [], project, residentItems, now, (ref) => on.has(ref));
    for (const ref of on) for (const p of statuses.get(ref)?.parked ?? []) {
      const q = requestIn(waits, p);
      const id = q === null ? null : holdIdOf(q);
      if (typeof id === "string") (p.by === "approval" ? approvals : questions).add(id);
    }
  }
  return { questions: [...questions], approvals: [...approvals] };
}

/** The request a parked task has in the snapshot: its run's, or the resident's question that names it. */
const requestIn = (waits, p) => waits.find((q) => (p.by === "resident" ? q?.question?.id === p.questionId : typeof p.jobId === "string" && q?.jobId === p.jobId && q.answered !== true)) ?? null;
const requestOf = (view, p) => requestIn(Array.isArray(view.data?.snapshot?.parked) ? view.data.snapshot.parked : [], p);

/** What a request asks in one short sentence, an operator's to read; null where it has none, or its words were not read. */
function askedOf(t, view, request) {
  const id = request === null ? null : holdIdOf(request);
  const texts = t.operator ? view.data?.requestTexts?.texts ?? null : null;
  const text = texts !== null && typeof id === "string" && Object.hasOwn(texts, id) ? texts[id]?.text : null;
  return request === null || isTodo(request.question) ? null : askedIn(text).title;
}

/** The mark of what a task waits for, the same as on every other page. */
export const markFor = (t, p, request) => ui.mark(request === null ? (p.by === "approval" ? "decide" : "ask") : markOfItem({ kind: requestKindOf(request), request }), { you: t.operator });

/**
 * Whether the last day of a goal's path hangs on `ref`: each day it waits is then a day less. It does where its forecast has begun and
 * no room lies between it and the last day: from the task that ends last back over those that end as the next one begins. One that ends
 * before the next one begins, beside a longer one, holds that up and costs the goal nothing yet.
 */
function drives(t, g, ref) {
  const path = g.got?.path ?? [];
  if (path.length === 0 || path.some((row) => row.end === null)) return false;
  const by = new Map(path.map((row) => [row.ref, row]));
  /** The day its forecast begins, by its number: of the forecast its end is from, where two projects hold it. */
  const begins = (row) => {
    const forecast = t.projects.map(({ m }) => m.roadmap?.forecast?.[row.ref]).find((f) => forecastEnd(f) === row.end);
    return forecast === undefined ? null : row.end - forecast.days;
  };
  const own = by.get(ref);
  const from = own === undefined ? null : begins(own);
  if (from === null || from > Math.floor(t.now / DAY_MS)) return false;
  const end = Math.max(...path.map((row) => row.end));
  const seen = new Set();
  const stack = path.filter((row) => row.end === end);
  while (stack.length > 0) {
    const at = stack.pop();
    if (seen.has(at.ref)) continue;
    seen.add(at.ref);
    if (at.ref === ref) return true;
    const start = begins(at);
    if (start !== null) stack.push(...at.after.map((r) => by.get(r)).filter((row) => row !== undefined && row.end >= start));
  }
  return false;
}

/**
 * Every task on these roadmaps that waits for a person, the one that holds up most first (followed down every arrow, across projects), and
 * those with their council, which are no person's yet: `{ rows, council, stalled }`, a row
 * `{ r, p, request, asked, waits, holds, days, drives }`, `drives` whether a day that it waits takes one from a goal.
 */
export function waitsOf(t, view) {
  const seen = new Set();
  const once = (status) => t.rows.filter((r) => r.status === status && inFilter(t, r.project) && !seen.has(r.ref) && seen.add(r.ref));
  const parked = once("parked").map((r) => ({ r, held: t.heldUp(r.ref) }));
  const council = once("council");
  parked.sort((a, b) => b.held.length - a.held.length || (a.r.parkedFrom ?? Infinity) - (b.r.parkedFrom ?? Infinity) || a.r.ref.localeCompare(b.r.ref));
  const holds = (r, held) => {
    const on = goalsShown(t).filter((g) => (g.got?.path ?? []).some((row) => row.ref === r.ref));
    const goal = on.length === 0 ? null : on.length === 1 ? (t.operator && on[0].name !== null ? on[0].name : "a goal") : `${on.length} goals`;
    const tasks = held.length === 0 ? null : held.length === 1 ? nameOf(t, held[0]) : `${held.length} tasks`;
    return tasks === null && goal === null ? "holds up nothing else" : `holds up ${[tasks, goal].filter(Boolean).join(" and ")}`;
  };
  const rows = parked.map(({ r, held }) => {
    const p = r.item?.status?.parked?.[0] ?? { by: "question" };
    const request = requestOf(view, p);
    return { r, p, request, asked: askedOf(t, view, request), waits: waitsWords(t, r, p), holds: holds(r, held), days: r.parkedFrom === null ? 0 : Math.floor((t.now - r.parkedFrom) / DAY_MS), drives: goalsShown(t).some((g) => ["slack", "late"].includes(g.got.state) && drives(t, g, r.ref)) };
  });
  return { rows, council, stalled: new Set(council.flatMap((r) => t.heldUp(r.ref))).size };
}

/** What stands under the tasks that wait: what was not read, how many more there are, and those with their council. */
export function waitsFoot(t, view, { shown, rows, council, stalled }) {
  const unread = Boolean(view.data?.snapshot?.parkedUnreachable);
  return [
    unread ? note(shown === 0 ? W.youUnread : W.youPart) : null,
    rows.length > shown ? html`<p><a class="cl-more" href="${hrefOf("parked")}">${rows.length - shown} more</a></p>` : null,
    council.length > 0 ? html`<p class="wf-sys__l">${plural(council.length, "task")} ${council.length === 1 ? "is" : "are"} with ${council.length === 1 ? "its" : "their"} council first${stalled > 0 ? `, and ${council.length === 1 ? "holds" : "hold"} up ${plural(stalled, "task")}` : ""}. ${itsCouncilLink()}</p>` : null,
    view.data?.snapshot?.councilsUnreachable === true ? note(COUNCILS_UNREAD_TEXT) : null,
  ].filter((line) => line !== null);
}

/**
 * `p-wtlc-you`: each task that waits for a person by what it asks, with what it holds up and for how long; the line opens where it is
 * answered. What is with its council is no person's yet: a line of its own, in no count.
 */
export function timelineYou(view) {
  const t = timelineModel(view);
  if (t === null || t.projects.length === 0) return null;
  const got = waitsOf(t, view);
  const rows = got.rows.slice(0, MOVES_ROWS).map(({ r, p, request, asked, waits, holds, days }) => {
    const says = [asked === null ? waits : null, `${holds}${days > 0 ? `, for ${plural(days, "day")}` : ""}`].filter(Boolean).join(", ");
    return { mark: markFor(t, p, request), title: asked ?? nameOf(t, r.ref), small: says, href: decideHref(r, p), end: projectTag(r.project, view.data?.snapshot) };
  });
  // What waits was not read, or in part: that is said, and never that nothing waits.
  const none = view.data?.snapshot?.parkedUnreachable ? null : note(t.operator ? W.youNone : W.youNoneElse);
  return card({ title: t.operator ? W.youTitle : W.youTitleElse, body: html`${rows.length === 0 ? none : ui.lineList(rows, { say: true })}${waitsFoot(t, view, { ...got, shown: rows.length })}` });
}

/** `p-wtlc-goals`: each goal with its slack, the earliest day first, and what keeps it unknown. A viewer reads no goal's name. */
export function timelineGoals(view) {
  const t = timelineModel(view);
  if (t === null || t.projects.length === 0) return null;
  if (!Array.isArray(view.data?.goals?.goals)) return card({ title: W.goalsTitle, body: note(GOAL_DATE_WORDS.unread) });
  const [goals, ended] = [goalsShown(t), endedShown(t)];
  if (goals.length + ended.length === 0) return card({ title: W.goalsTitle, body: html`<p class="wf-sys__l">${W.goalsNone} <a class="link" href="${hrefOf("goals")}">${W.goals}</a></p>` });
  const shown = goals.slice(0, GOAL_ROWS);
  const done = ended.slice(0, GOAL_ROWS - shown.length);
  const more = goals.length + ended.length - shown.length - done.length;
  const rows = shown.map((g) => {
    const why = g.got.state === "unknown" ? missingWords(g, (ref) => nameOf(t, ref))[0] ?? null : null;
    return { mark: g.got.state === "late" || g.got.state === "past" ? "attention" : "flag", title: why === null ? goalName(t, g) : html`${goalName(t, g)}<small>${why}</small>`, small: slackWords(g), href: hrefOf("goal", { id: g.id }) };
  });
  // One a person holds up, where it is known that the goals end later for it: the last day of each hangs on it.
  const waits = t.rows.filter((r) => r.status === "parked").map((r) => ({ r, moves: shown.filter((g) => ["slack", "late"].includes(g.got.state) && drives(t, g, r.ref)) })).sort((a, b) => b.moves.length - a.moves.length)[0];
  const costs = waits === undefined || waits.moves.length === 0 ? null : `Each day that ${nameOf(t, waits.r.ref)} waits takes one from ${waits.moves.length === shown.length && done.length === 0 ? (shown.length === 1 ? "it" : shown.length === 2 ? "both" : "each of them") : waits.moves.map((g) => (t.operator && g.name !== null ? g.name : lower(goalName(t, g)))).join(" and ")}.`;
  return card({ title: W.goalsTitle, body: html`${ui.lineList([...rows, ...done.map((g) => ({ mark: goalMark(stateOf(g.goal), t.operator), title: endedName(t, g), small: endedWords(g, t.now), href: hrefOf("goal", { id: g.id }) }))])}${more > 0 ? html`<p><a class="cl-more" href="${hrefOf("goals")}">${more} more</a></p>` : null}${costs === null ? null : note(costs)}` });
}
