/**
 * Projects > Timeline as the WorkTimeline card draws it (issue #1363, `/projects/timeline`): every project on one timeline with
 * what waits on what across projects, the path to a goal, what needs a person and what each holds up, and what is blocked and for
 * how long. Every read is the page's from before (issue #1254): each project's roadmap from pi-dispatch's store, the central
 * lists, what each item is doing from the snapshot, and for an operator a resident's question that names an item and the titles
 * pi-dispatch keeps of the items it worked on.
 *
 * THE CHART (`p-wtl-chart`) is drawn by the server (`roadmap-gantt.mjs` `fleetGanttSvg`), in the marks a project's own Roadmap
 * tab draws: a band a project with its Now, Next and Later, each central list's band under them with its items drawn again as
 * their projects' bars, and Done (14 days) at the foot, every project's items closed in the last 14 days with a check, or a cross
 * where one was closed as not planned. An arrow runs from what an item waits on, across projects too: solid from the forge's
 * blocked-by, dashed where only a roadmap's flow named it, in the attention tone from an item that is stuck. Over it the project
 * filter and Only what is blocked or parked (`?project=`, `?only=stuck`), each a link, so nothing needs a script; under it the
 * legend, what was left to the table, and the same facts as a table, folded, with the central lists' own.
 *
 * WHAT IT HOLDS UP. An item a person is waited on for (a run's question, approval or To do, a resident's question, the flow's
 * wait for you) holds up everything that waits on it, however far down and in whichever project: the page follows every arrow
 * from it (`heldUp`), and Needs you lists the one that holds up most first, with Decide where the console takes the answer.
 * Blocked is what the forge says is blocked by an open item, in any project, and how long the person it waits on has waited, up
 * the chain of what it waits on (`waitedSince`): blocked by an item that is itself behind a parked one waits as long as that.
 *
 * THE GOALS (`goal-part.mjs`): each goal the projects name in projects.json, one for every name they share, as a diamond at its day
 * under the last of its projects, the bars on its path outlined, and beside it its slack: the days between the last forecast on
 * its path and its day, or that it is not known and which item keeps it so. `p-wtl-path` says each goal's path in words, and
 * Needs you whether a parked item is on one. An estimate the drawing makes is never counted.
 *
 * WHO SEES WHAT. As the Roadmap tab: an operator reads the titles pi-dispatch keeps and whom the flow says an item waits for in
 * its words, and a resident's question parks its item for an operator alone; a viewer reads references, bars, arrows and
 * "a person". Decide is an operator's, on a console that takes changes.
 */
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { hrefOf } from "../addresses.mjs";
import { dayText, residentQuestionHref } from "./common.mjs";
import { ROADMAP_DONE_DAYS, ROADMAP_DONE_MAX, ROADMAP_ESTIMATE_DAYS, WITH_COUNCIL } from "../roadmap-status.mjs";
import { DONE_WORDS, ROADMAP_LANE_LABELS, listTimelineRows, roadmapDoneRows, roadmapModel, roadmapTimelineRows } from "./roadmap.mjs";
import { FLEET_BAND_ROWS, FLEET_ROWS_MAX, GANTT_RANGES, GANTT_TO_GOAL, GANTT_WEEKS_MAX, councilDrawnText, fleetDoneNote, fleetGanttSvg, fleetNote, ganttLegend } from "./roadmap-gantt.mjs";
import { ROADMAP_PARTS } from "./roadmap-tab.mjs";
import { NOT_YET, itsCouncilLink, youOf } from "./project-list-parts.mjs";
import { COUNCILS_UNREAD_TEXT } from "./overview.mjs";
import { datedGoals, goalLines, goalLink, goalOnGantt, goalDays, goalSaid } from "../goal-part.mjs";
import { fromPlanTag } from "./goal.mjs";

/** The page's own words, exported for the ledger and the tests. */
export const TIMELINE_WORDS = Object.freeze({
  title: "Projects",
  sub: "Every project on one timeline: what waits on what, across projects.",
  chartTitle: "Every project",
  ranges: Object.freeze({ "2w": "2 weeks", all: "To the end" }),
  everyProject: (count) => `All ${count} project${count === 1 ? "" : "s"}`,
  everything: "Every item",
  onlyStuck: "Only what is blocked or parked",
  unreadable: "The roadmaps could not be read; nothing is drawn rather than an empty timeline.",
  none: "Nothing on a roadmap yet",
  noneBody: "A project's items appear here once its roadmap is on and has kept an update.",
  noneStuck: "Nothing is blocked or parked",
  noneStuckBody: "No item on these roadmaps waits for a person, for its council or for an open item the forge says blocks it.",
  noneInRange: (range, weeks) => (range === "2w" ? "Nothing in these weeks" : `Nothing in the ${weeks} weeks drawn`),
  howDrawn: "How the bars are drawn",
  stalls: "A parked task stalls everything after it until it is answered: its arrows turn amber.",
  councilDrawn: "An item with its council is no person's yet, so its bar is grey. Until the council settles it, it is not finished and may hold up others.",
  listsDrawn: "A central list's items are drawn again under the list, with the arrows between them.",
  foot: "Each project's items as its Roadmap tab draws them: a forecast, or an estimate in its order. Neither is a promise.",
  asTable: "The same, as a table",
  listsTable: "The central lists, as a table",
  pathTitle: "The path to a goal",
  pathsTitle: "The paths to the goals",
  pathNone: "No project here has a goal with a day. One is set on a project's Roadmap, under Goal.",
  parkedTitle: (you) => `${you === "you" ? "Needs you" : "Needs a person"}, and what each holds up`,
  parkedNone: "Nothing on these roadmaps waits for a person.",
  decide: "Decide",
  blockedTitle: "Blocked",
  blockedNone: "Nothing on these roadmaps is blocked.",
});
const W = TIMELINE_WORDS;

const DAY_MS = 86_400_000;
const laneLabel = (lane) => ROADMAP_LANE_LABELS[lane] ?? (lane === null || lane === undefined ? "no lane" : String(lane));
const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);
// The card's parts as the roadmap's other pages draw them (row C's tab, an item's and an update's pages), one way for all.
const { card, note, fold, nextRow } = ROADMAP_PARTS;
const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
/** A list of references in words, the first three and how many more. */
const refsWords = (refs) => (refs.length <= 3 ? refs.join(", ") : `${refs.slice(0, 3).join(", ")} and ${refs.length - 3} more`);

const STATUS_WORDS = Object.freeze({ parked: "parked", council: WITH_COUNCIL, held: "held", running: "being worked" });
const nowWords = (r) => (r.parkedWho ? `waits for ${r.parkedWho}` : r.status ? STATUS_WORDS[r.status] : r.blocked ? "blocked" : "-");
const fromWords = (r) => (r.waiting ? `${isoDay(Number.isFinite(r.since) ? r.since : r.start)} (${r.status === "council" ? "asked" : "waiting since"})` : `${isoDay(r.start)}${r.estimated ? " (estimated)" : ""}`);
const DONE_FROM_WORDS = Object.freeze({ lane: "entered the roadmap", created: "opened", closed: "" });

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
    const m = roadmapModel({ query: { id: project }, role: view?.role, readOnly: true, now: Number.isFinite(view?.now) ? view.now : now, data: { snapshot: view?.data?.snapshot ?? null, roadmap: read, now, residentItems: view?.data?.residentItems ?? null, ...(kept === null ? {} : { roadmapTitles: { titles } }) } });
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
      rows.push({ ...bar, project, m, item, blocked: blockedBy.length > 0, blockedBy, after, edges: after.map((a) => a.ref), parkedFrom: since.length > 0 ? Math.min(...since) : null, title: titles[bar.ref] ?? null });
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
  // How long a person has been waited on, up the chain of what an item waits on: the earliest day an item above it began to wait.
  const rowsOf = new Map();
  for (const r of rows) rowsOf.set(r.ref, [...(rowsOf.get(r.ref) ?? []), r]);
  const waitedSince = (refs) => {
    const seen = new Set();
    const stack = [...refs];
    let from = null;
    while (stack.length > 0) {
      const ref = stack.pop();
      if (seen.has(ref)) continue;
      seen.add(ref);
      for (const o of rowsOf.get(ref) ?? []) {
        if (o.status === "parked" && Number.isFinite(o.parkedFrom)) from = from === null ? o.parkedFrom : Math.min(from, o.parkedFrom);
        stack.push(...o.edges);
      }
    }
    return from;
  };
  // Whether one of `refs`, or what those wait on, is with its council: what waits on it waits on no person yet.
  const councilAbove = (refs) => {
    const seen = new Set();
    const stack = [...refs];
    while (stack.length > 0) {
      const ref = stack.pop();
      if (seen.has(ref)) continue;
      seen.add(ref);
      for (const o of rowsOf.get(ref) ?? []) {
        if (o.status === "council") return true;
        stack.push(...o.edges);
      }
    }
    return false;
  };
  const done = doneAll.sort((a, b) => b.end - a.end).slice(0, ROADMAP_DONE_MAX);
  const reads = new Map((Array.isArray(got.rows) ? got.rows : []).map((r) => [r.project, r.read]));
  const goals = datedGoals({ projects: view?.data?.snapshot?.projects?.projects, reads, now });
  const lists = listTimelineRows(view?.data?.centralLists ?? null, rows);
  const shownIds = projects.map((p) => p.project);
  const query = view?.query ?? {};
  const project = typeof query.project === "string" ? query.project : null;
  const only = query.only === "stuck";
  const range = GANTT_RANGES.includes(query.range) ? query.range : "all";
  const model = { operator, act: operator && view?.readOnly !== true, now, got, projects, shownIds, unread, rows, done, doneAll, doneCut, doneUnread, lists, goals, heldUp, waitedSince, councilAbove, short, project, only, range, titles, listsRead: view?.data?.centralLists ?? null };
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

/** The project filter and Only what is blocked or parked, each a choice of links (the Runs page's Only problems is drawn so). */
function toolsHtml(t) {
  const projects = t.shownIds.length > 1 || (t.project !== null && !t.shownIds.includes(t.project)) ? ui.seg([{ label: W.everyProject(t.shownIds.length), href: hereHref(t, { project: null }), on: t.project === null }, ...t.shownIds.map((id) => ({ label: id, href: hereHref(t, { project: id }), on: t.project === id }))], { label: "Projects" }) : null;
  const show = ui.seg([{ label: W.everything, href: hereHref(t, { only: null }), on: !t.only }, { label: W.onlyStuck, href: hereHref(t, { only: "stuck" }), on: t.only }], { label: "Show" });
  return html`<div class="wf-tools"><div class="wf-tools__f">${projects}${show}</div></div>`;
}

/** A row's note on a central list's band: its project and its lane on the list, in the tone of its bar. */
const listNoteKind = (r) => (r.closed ? "fin" : r.status === "parked" ? "parked" : r.status === "council" ? "council" : r.blocked ? "blocked" : r.status === "running" ? "now" : "plan");

/** Whether a row of a project or a list stands under the page's filters: its project, and what is blocked or parked alone. */
const kept = (t, r) => inFilter(t, r.project) && (!t.only || stuck(r));

/** The goals the page draws under its project filter: with one project chosen, the ones it is part of. */
const goalsShown = (t) => t.goals.filter((g) => t.project === null || g.projects.includes(t.project));
/** The most goals the path panel says in words; the rest are counted. */
export const GOALS_SAID_MAX = 6;

/** The bands the chart draws, under the page's filters: a project each, each central list, then Done (14 days). */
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

/**
 * `p-wtl-chart`: every project on one timeline, what waits on what across projects, each central list's band and Done (14 days),
 * with the project filter, Only what is blocked or parked and the range over it, and the legend, what was left out and the same
 * facts as tables under it.
 */
export function timelineChart(view) {
  const t = timelineModel(view);
  if (t === null) return card({ title: W.chartTitle, body: note(W.unreadable) });
  const seg = ui.seg(GANTT_RANGES.map((r) => ({ label: r === "all" && goalsShown(t).length > 0 ? GANTT_TO_GOAL : W.ranges[r], href: hereHref(t, { range: r === "all" ? null : r }), on: r === t.range })), { label: "Range" });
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
  const more = Number.isSafeInteger(t.got.more) && t.got.more > 0 ? `${plural(t.got.more, "more project")} with a roadmap ${t.got.more === 1 ? "is" : "are"} not drawn: the timeline reads the first ${t.got.rows.length}.` : null;
  const listsRead = t.listsRead;
  const notes = [
    t.unread.length > 0 ? `${t.unread.join(", ")}: the roadmap could not be read.` : null,
    more,
    listsRead?.unreadable ? "The central lists could not be read, so none is drawn." : null,
    t.lists.undecoded.length > 0 ? `${t.lists.undecoded.length === 1 ? "The list" : "The lists"} ${t.lists.undecoded.join(", ")} did not decode, so ${t.lists.undecoded.length === 1 ? "it is" : "they are"} not drawn.` : null,
    t.project !== null && !t.shownIds.includes(t.project) ? `${t.project} keeps no roadmap drawn here: it has none, or its roadmap is off or could not be read.` : null,
  ].filter(Boolean);
  const tables = tablesHtml(t, projectRows, doneRows, listed, unbarred);
  if (drawn.svg === null) {
    // Rows to draw, every one outside the weeks drawn: the range is named, and where they are; never "nothing on a roadmap".
    const outOfRange = bands.length > 0 ? ui.empty({ status: "idle", icon: "clock", title: W.noneInRange(t.range, weeksOf(drawn)), body: `${plural(drawn.outside, "item")} ${drawn.outside === 1 ? "lies" : "lie"} outside ${t.range === "2w" ? "them" : "the weeks drawn"}, ${dayText(drawn.from, t.now)} to ${dayText(drawn.to, t.now)}, and ${drawn.outside === 1 ? "is" : "are"} in the table below${t.range === "2w" ? "; To the end draws every roadmap whole" : ""}.` }) : null;
    const empty = outOfRange ?? (t.only && t.rows.length > 0 ? ui.empty({ status: "ok", icon: "done", title: W.noneStuck, body: W.noneStuckBody }) : ui.empty({ status: "idle", icon: "folder", title: W.none, body: W.noneBody }));
    return card({ title: W.chartTitle, end: seg, body: html`${toolsHtml(t)}${empty}${notes.map(note)}${tables}` });
  }
  // Under the legend the card's one line, what its arrows and a list's band say, after what the drawing leaves out whenever it does
  // (each part a line of its own, said every time). How an estimate and a wait are drawn, and that neither is a promise, fold under it.
  const lines = [...leftWords(t, drawn), ...doneWords(t), [W.stalls, bands.some((b) => b.kind === "list") ? W.listsDrawn : null].filter(Boolean).join(" "), ...(projectRows.some((r) => r.status === "council") ? [W.councilDrawn] : [])];
  const how = [
    estimated > 0 ? `${plural(estimated, "item")} ${estimated === 1 ? "has" : "have"} no forecast yet: drawn as an estimate of ${ROADMAP_ESTIMATE_DAYS} days each, in its roadmap's order, after what ${estimated === 1 ? "it depends" : "each depends"} on.` : null,
    waiting > 0 ? `${plural(waiting, "item")} ${waiting === 1 ? "waits" : "wait"} for a person: drawn from the day ${waiting === 1 ? "it" : "each"} began waiting to ${ROADMAP_ESTIMATE_DAYS} days after today, and what depends on ${waiting === 1 ? "it" : "them"} after that.` : null,
    councilDrawnText(council),
    W.foot,
  ].filter(Boolean);
  return card({ title: W.chartTitle, end: seg, body: html`${toolsHtml(t)}${drawn.svg}${ganttLegend({ goals: bands.some((b) => (b.goals ?? []).length > 0) })}${notes.map(note)}${lines.map(note)}${fold(W.howDrawn, null, how.map(note))}${tables}` });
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
  if (d.goalsOutside > 0) out.push(`${plural(d.goalsOutside, "goal")} ${d.goalsOutside === 1 ? "has its day" : "have their days"} outside the weeks drawn; ${d.goalsOutside === 1 ? "it is" : "they are"} under the path below.`);
  if (d.left > 0) out.push(`It draws at most ${FLEET_BAND_ROWS} items a band and ${FLEET_ROWS_MAX} in all: ${plural(d.left, "more item")} ${d.left === 1 ? "is" : "are"} in the table below.`);
  return out;
}

/** What Done (14 days) may be missing: the forge's closed lists cut, or not read. */
function doneWords(t) {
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

/**
 * `p-wtl-path`: each goal's path and its slack, the earliest day first: how many days are left between the last forecast on the
 * path and its day, how many it is late, or that this is not known and which item keeps it so. A viewer reads no goal's name.
 */
export function timelinePath(view) {
  const t = timelineModel(view);
  if (t === null) return null;
  const goals = goalsShown(t);
  if (goals.length === 0) return card({ title: W.pathTitle, body: note(W.pathNone) });
  const waits = new Set(t.rows.filter((r) => r.status === "parked").map((r) => r.ref));
  const council = new Set(t.rows.filter((r) => r.status === "council").map((r) => r.ref));
  const lines = (g) => goalLines(g, { now: t.now, short: t.short, waits, council, operator: t.operator, then: true, parts: ROADMAP_PARTS });
  const named = (g) => (t.operator && g.name !== null ? g.name : `the goal on ${goalDays(g, t.now)}`);
  if (goals.length === 1) return card({ title: `The path to ${named(goals[0])}`, body: lines(goals[0]) });
  const said = goals.slice(0, GOALS_SAID_MAX);
  const more = goals.length - said.length;
  return card({ title: W.pathsTitle, sub: String(goals.length), body: html`${said.map((g) => html`<h3 class="wf-h4">${named(g).replace(/^the goal/, "The goal")}</h3>${lines(g)}`)}${more > 0 ? note(`and ${plural(more, "more goal")}, each on its project's Roadmap.`) : null}` });
}

/** The goals whose path an item is on, as Needs you says it: "the path to Billing launch"; a viewer reads no name. */
function pathsOf(t, ref) {
  const on = goalsShown(t).filter((g) => (g.got?.path ?? []).some((row) => row.ref === ref));
  if (on.length === 0) return null;
  return on.length === 1 ? `the path to ${goalSaid(on[0], t)}` : `the paths to ${on.length} goals`;
}

/** What a parked item waits for, in the reader's words: whose answer, approval or hand, a resident's question, the flow's wait. */
function waitsWords(t, r, p) {
  if (!t.operator) return "waits for a person";
  if (p.by === "approval") return `waits for your approval${p.action ? ` of ${p.action}` : ""}`;
  if (p.by === "resident") return `${p.resident} asks: ${(p.cueWords ?? "Awaiting input").toLowerCase()}`;
  if (p.by === "wait") return `waits for ${r.parkedWho ?? "you"} since ${dayText(p.since, t.now)}`;
  return p.todo === true ? "waits for you to do it" : "waits for your answer";
}

/** Where a person decides what an item waits for: its task's page, or the resident's question; none for the flow's own wait. */
function decideHref(r, p) {
  if (p.by === "resident") return typeof p.questionId === "string" ? residentQuestionHref(p.resident, p.questionId) : null;
  if (p.by === "wait") return null;
  return hrefOf("task", { item: r.ref });
}

/**
 * `p-wtl-parked`: every item on these roadmaps that waits for a person, the one that holds up most first, each with what it holds
 * up (followed down every arrow, across projects) and Decide where the console takes the answer. The items with their council come after,
 * in no count, with no Decide: what each holds up is said, and that no person has to decide it yet.
 */
export function timelineParked(view) {
  const t = timelineModel(view);
  if (t === null) return null;
  const seen = new Set();
  const parked = t.rows.filter((r) => r.status === "parked" && inFilter(t, r.project) && !seen.has(r.ref) && seen.add(r.ref)).map((r) => ({ r, held: t.heldUp(r.ref) }));
  const council = t.rows.filter((r) => r.status === "council" && inFilter(t, r.project) && !seen.has(r.ref) && seen.add(r.ref)).map((r) => ({ r, held: t.heldUp(r.ref) }));
  const most = (a, b) => b.held.length - a.held.length || (a.r.parkedFrom ?? Infinity) - (b.r.parkedFrom ?? Infinity) || a.r.ref.localeCompare(b.r.ref);
  const holds = (r, held) => {
    const path = pathsOf(t, r.ref);
    const held3 = held.length === 0 ? null : refsWords(held.map(t.short));
    // A goal without its name has no path worked out (an agent's copy), so whether this item is on it is not known.
    const unknown = goalsShown(t).some((g) => g.got === null && g.projects.includes(r.project)) ? "; whether its goal waits on it is not known" : "";
    return `${held3 === null && path === null ? "holds up nothing" : `holds up ${[held3, path].filter(Boolean).join(", and ")}`}${unknown}`;
  };
  const later = council.length === 0 ? null : html`<ul class="wf-next">${council.sort(most).map(({ r, held }) => nextRow("fleet", `${r.label}: ${WITH_COUNCIL}`, html`${holds(r, held)}. ${NOT_YET} ${itsCouncilLink()}`))}</ul>`;
  if (parked.length === 0) return card({ title: W.parkedTitle(youOf(view)), body: html`${note(W.parkedNone)}${later}` });
  parked.sort(most);
  const rows = parked.map(({ r, held }) => {
    const p = r.item?.status?.parked?.[0] ?? { by: "question" };
    const href = t.act ? decideHref(r, p) : null;
    const small = holds(r, held);
    const act = href === null ? null : html`<span class="tk__acts">${ui.btn({ href, label: W.decide, kind: ["sm"], icon: "parked" })}</span>`;
    return nextRow("parked", `${r.label}: ${waitsWords(t, r, p)}`, small, act);
  });
  return card({ title: W.parkedTitle(youOf(view)), sub: rows.length === 1 && council.length === 0 ? null : String(rows.length), body: html`<ul class="wf-next">${rows}</ul>${later}${view.data?.snapshot?.councilsUnreachable === true ? note(COUNCILS_UNREAD_TEXT) : null}` });
}

/**
 * `p-wtl-blocked`: every item the forge says is blocked by an open item, in any project, by what, and how long the person its
 * blocker waits on has waited; the longest first. Where none has and something up its chain is with its council, that is said in its place.
 */
export function timelineBlocked(view) {
  const t = timelineModel(view);
  if (t === null) return null;
  const seen = new Set();
  const blocked = t.rows.filter((r) => r.blocked && inFilter(t, r.project) && !seen.has(r.ref) && seen.add(r.ref));
  if (blocked.length === 0) return card({ title: W.blockedTitle, body: note(W.blockedNone) });
  const rows = blocked.map((r) => {
    const from = t.waitedSince(r.blockedBy);
    return { r, days: from === null ? null : Math.max(0, Math.floor((t.now - from) / DAY_MS)) };
  });
  rows.sort((a, b) => (b.days ?? -1) - (a.days ?? -1) || a.r.ref.localeCompare(b.r.ref));
  const list = rows.map(({ r, days }) => nextRow("attention", r.label, `by ${refsWords(r.blockedBy.map(t.short))}${days !== null ? `, waiting ${plural(days, "day")}` : t.councilAbove(r.blockedBy) ? `, ${WITH_COUNCIL}` : ""}`));
  return card({ title: W.blockedTitle, sub: rows.length === 1 ? null : String(rows.length), body: html`<ul class="wf-next">${list}</ul>` });
}
