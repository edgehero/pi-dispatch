/**
 * A project's roadmap as the console reads it (issue #1254): the model every roadmap page draws from (`roadmapModel`), and
 * the parts the projects' Timeline, the central lists and a project's Overview share. A project's own Roadmap tab is drawn by
 * `roadmap-tab.mjs` (issue #1363, the WorkRoadmap card). The roadmap is pi-dispatch's own store (`roadmap-view.mjs`); the
 * settings are projects.json's, read from the snapshot.
 *
 * WHO SEES WHAT. Operators read the flow's one-line reasons and the goals, escaped. Viewers read references, lanes,
 * pins and pi-dispatch's facts: a reason is model text and the goals are the person's (REQ-CONSOLE-SECURITY). The store
 * keeps no issue text (`INT-ROADMAP-STATE`); the titles pi-dispatch keeps of the items it worked on are an operator's
 * (`titles`). Forms are drawn for an operator on a console that takes changes, never on a read-only one. An item a
 * resident's open question names is parked for an operator alone: which item it names is the resident's own words, which
 * only an operator's load reads (`residentQuestionItems`). What was done in the last 14 days is references, closed words
 * and times, every role's.
 */
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { hrefOf } from "../addresses.mjs";
import { councilFlagged } from "../../council-view.mjs";
import { dayText, exactTimeHtml } from "./common.mjs";
import { ROADMAP_DONE_DAYS, ROADMAP_DONE_MAX, doneItems, itemStatuses, scheduleRoadmap, shortRefOf, statusWordOf } from "../roadmap-status.mjs";
import { automationName } from "@edgehero/pi-dispatch/automation-name";
import { tidied } from "@edgehero/pi-dispatch/roadmap-asks";

/** What the worker's journal names an item's own links not read whole by (roadmap-drive.mjs `DRIVE_LINKS_UNREAD`, issue #1310). */
export const DRIVE_LINKS_UNREAD = "its links unread";

export const ROADMAP_LANE_ORDER = Object.freeze(["now", "next", "later", "notPlanned"]);
export const ROADMAP_LANE_LABELS = Object.freeze({ now: "Now", next: "Next", later: "Later", notPlanned: "Not planned" });
/** The most items one lane lists; the rest are counted. */
export const ROADMAP_LANE_ROWS = 60;
const INCOMPLETE = new Set(["unread", "skipped", "no-reader"]);
const MODE_WORDS = Object.freeze({
  off: "off: no update is judged or kept",
  advise: "advise: each update waits for you to apply it",
  keep: "keep: updates apply within what the flow may change alone, and the rest waits for you",
  drive: "drive: as keep, and drive records what it would start for Now (its shadow); it starts nothing until its real starts are on",
});
const ALONE_WORDS = Object.freeze({ reorder: "reorder Next and Later", "next-later": "move between Next and Later", "add-later": "add new items to Later" });

const laneLabel = (lane) => ROADMAP_LANE_LABELS[lane] ?? (lane === null || lane === undefined ? "no lane" : String(lane));

/**
 * A stored wait (`INT-ROADMAP-CONTRACT` `waitsFor`) as the page reads it, `{ who, since, why }` (`since` epoch ms of its
 * day), or null for none or one that is not a wait: the flow's words held to the judge's own shape, never trusted.
 */
function waitOf(raw) {
  if (raw === null || typeof raw !== "object" || typeof raw.who !== "string" || raw.who === "" || raw.who.length > 40 || typeof raw.since !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(raw.since)) return null;
  const since = Date.parse(`${raw.since}T00:00:00Z`);
  return Number.isFinite(since) ? { who: raw.who, since, why: typeof raw.why === "string" && raw.why.length <= 140 ? raw.why : null } : null;
}

/**
 * Whom a wait is for, in the words a role reads: "you" for the owner or a person (an operator reads it as theirs), the
 * flow's own label for an operator (model text, drawn as text), and "a person" for a viewer, who reads no flow text.
 */
export function waitWho(wait, operator) {
  if (wait?.who === "owner" || wait?.who === "person") return operator ? "you" : "a person";
  return operator && typeof wait?.who === "string" ? wait.who : "a person";
}

const models = new WeakMap();

/** Everything the panels draw, worked out once per page. */
export function roadmapModel(view) {
  if (view && models.has(view)) return models.get(view);
  const id = view?.query?.id ?? null;
  const operator = view?.role === "operator";
  const s = view?.data?.snapshot ?? null;
  const projects = Array.isArray(s?.projects?.projects) ? s.projects.projects : null;
  const project = projects?.find((p) => p.id === id) ?? null;
  const settings = project?.roadmap ?? null;
  const triggers = Array.isArray(s?.triggers?.triggers) ? s.triggers.triggers : null;
  const trigger = triggers?.find((t) => t.roadmap === id) ?? null;
  const read = view?.data?.roadmap ?? null;
  const unreadable = read === null || Boolean(read.unreadable);
  const stored = !unreadable && read.current && !read.current.corrupt ? read.current : null;
  const roadmap = stored?.roadmap ?? null;
  const facts = !unreadable && read.facts && !read.facts.corrupt && Array.isArray(read.facts.items) ? read.facts : null;
  const factOf = new Map((facts?.items ?? []).map((i) => [i.ref, i]));
  const complete = facts !== null && facts.cut !== true && !(facts.repos ?? []).some((r) => INCOMPLETE.has(r.state) || r.cut === true);
  const pins = !unreadable && read.pins && typeof read.pins === "object" ? read.pins : {};
  const proposal = !unreadable && read.proposal && !read.proposal.corrupt ? read.proposal : null;
  const last = !unreadable && read.last && !read.last.corrupt ? read.last : null;
  const log = !unreadable && Array.isArray(read.log) ? read.log : [];
  const repo = typeof view?.query?.repo === "string" ? view.query.repo : null;
  const members = (Array.isArray(project?.members) ? project.members : []).map((m) => (typeof m === "string" ? m : m?.label)).filter((m) => typeof m === "string" && /^(github|gitlab|forgejo|azure):/.test(m));
  const memberOf = (ref) => factOf.get(ref)?.member ?? members.find((m) => ref.startsWith(`${m}#`) || ref.startsWith(`${m}!`)) ?? null;
  // Issue #1254: what each item is doing now (running, parked and on what, held), from the snapshot this page reads; an
  // item a resident's open question names, where this load read which (an operator's).
  // Only an operator's: the item a question names is the resident's own words, whatever data the page was handed.
  const residentItems = operator && view?.data?.residentItems && !view.data.residentItems.unreachable ? view.data.residentItems.items ?? null : null;
  const statuses = itemStatuses(s, members, id, residentItems, view.now);
  // What the flow says an item waits for (its update's `waitsFor`): parked as a run is, from the day it began waiting.
  const statusOf = (ref, lane) => {
    const st = statuses.get(ref) ?? null;
    const wait = lane === "notPlanned" ? null : waitOf(roadmap?.waitsFor?.[ref]);
    return wait === null ? st : { running: st?.running ?? [], parked: [...(st?.parked ?? []), { by: "wait", ...wait, jobId: null }], held: st?.held ?? [] };
  };
  const dependsOf = (ref) => (Array.isArray(roadmap?.dependsOn?.[ref]) ? roadmap.dependsOn[ref].filter((r) => typeof r === "string") : []);
  // The open pull request that closes each item, as the last read says (GitHub's closing links, a pi/issue-<n> branch elsewhere).
  const pullOf = new Map();
  for (const i of facts?.items ?? []) if (i.kind === "pr") for (const c of Array.isArray(i.closes) ? i.closes : []) if (!pullOf.has(c)) pullOf.set(c, i.ref);
  // Issue #1242: the items whose waiting request a member of the council flagged. An update keeps one reason for the request and for the
  // item, so what was flagged would stand on the item's lane and on its bar too, with nothing beside it: it is left out there as well.
  // Every project's timeline reads no council of its own and knows how many were flagged: there no item that waits says its reason.
  // Nor does a request on this tab where its own read of them failed: `flagUnread` is how many were, and which is not known.
  const councils = view?.data?.roadmapCouncils ?? null;
  const counted = (Array.isArray(s?.roadmapsWaiting?.rows) ? s.roadmapsWaiting.rows : []).find((r) => r?.project === id)?.flagged;
  const flagUnread = !Array.isArray(councils?.rows) && Number.isSafeInteger(counted) && counted > 0 ? counted : 0;
  const flagged = new Set((Array.isArray(proposal?.requests) ? proposal.requests : []).filter((r, n) => typeof r?.ref === "string" && (flagUnread > 0 || councilFlagged(councils?.rows?.[n]))).map((r) => r.ref));
  const lanes = {};
  for (const lane of ROADMAP_LANE_ORDER) {
    const list = (roadmap?.lanes?.[lane] ?? []).map((e) => (lane === "notPlanned" ? { ref: e.ref, why: e.why } : { ref: e, why: roadmap?.why?.[e] ?? null })).map((e) => (flagged.has(e.ref) ? { ...e, why: null } : e));
    lanes[lane] = list.filter((e) => repo === null || memberOf(e.ref) === repo).map((e) => {
      const fact = factOf.get(e.ref) ?? null;
      const blockers = (fact?.blockedBy ?? []).filter((b) => factOf.has(b));
      const blocks = (fact?.blocks ?? []).filter((b) => factOf.has(b));
      // Issue #1301: what it is a part of on the forge (GitHub's parent issue, a GitLab task's issue, an Azure parent work
      // item), named wherever it is, and its parts that are still open, as the read holds them.
      const parent = typeof fact?.parent === "string" ? fact.parent : null;
      const parts = (Array.isArray(fact?.children) ? fact.children : []).filter((c) => factOf.has(c));
      return { ...e, kind: fact?.kind ?? null, draft: fact?.draft === true, pinned: Object.hasOwn(pins, e.ref) ? pins[e.ref] : null, closed: complete && fact === null, parent, parts, blockers, blocks, dependsOn: dependsOf(e.ref), status: statusOf(e.ref, lane), pull: pullOf.get(e.ref) ?? null, forecast: roadmap?.forecast?.[e.ref] ?? null, ...(lane === "now" && { placer: placerOf(stored, e.ref) }) };
    });
  }
  // What depends on each item: the flow's `dependsOn` read backwards.
  for (const lane of ROADMAP_LANE_ORDER) for (const item of lanes[lane]) item.neededBy = ROADMAP_LANE_ORDER.flatMap((l) => lanes[l]).filter((other) => other.dependsOn.includes(item.ref)).map((other) => other.ref);
  const closed = ROADMAP_LANE_ORDER.flatMap((lane) => lanes[lane].filter((i) => i.closed).map((i) => i.ref));
  // What was done in the last 14 days, from the last read's facts, under the repository filter.
  const now = Number.isFinite(view?.data?.now) ? view.data.now : Date.parse(stored?.at ?? "") || 0;
  // An item a lane still holds is shown there as closed on the forge until the roadmap moves it, so it is not drawn twice.
  const onLanes = new Set(["now", "next", "later"].flatMap((lane) => (Array.isArray(roadmap?.lanes?.[lane]) ? roadmap.lanes[lane] : [])));
  const done = doneItems(facts, { now }).filter((d) => (repo === null || d.member === repo) && !onLanes.has(d.ref));
  const act = operator && view?.readOnly !== true;
  // The view the address names, else the project's default (`roadmap-view`, a person's or an agent's choice).
  const shownDefault = !unreadable && read?.view === "timeline" ? "timeline" : "lanes";
  const timeline = (view?.query?.view ?? shownDefault) === "timeline";
  // Issue #1291: every reference the page draws short, by the project's members (`shortRefOf`), and whole in its title.
  const short = (ref) => shortRefOf(ref, members);
  // Issue #1294: the open items of the last read that no lane holds (Not planned is a lane), under the repository filter,
  // which a person adds from the board; and a person's asks of the host that keeps the roadmap, as they stand at `now`.
  const onAny = new Set(ROADMAP_LANE_ORDER.flatMap((lane) => (roadmap?.lanes?.[lane] ?? []).map((e) => (lane === "notPlanned" ? e?.ref : e))));
  const notOn = (facts?.items ?? []).filter((i) => typeof i?.ref === "string" && !onAny.has(i.ref) && (repo === null || i.member === repo));
  const asks = !unreadable && Array.isArray(read?.asks) ? read.asks.map((a) => (a && typeof a === "object" ? tidied(a, now) : null)).filter(Boolean).sort((a, b) => Date.parse(b.at) - Date.parse(a.at)) : [];
  // Issue #1363: the page's query (its view, range and filter) and, for an operator alone, the titles pi-dispatch keeps of the
  // items it worked on (`roadmapTitles`): a title is a stranger's text, which no viewer's page and no fleet chat's copy holds.
  const query = view?.query ?? {};
  const kept = operator && view?.data?.roadmapTitles && typeof view.data.roadmapTitles.titles === "object" ? view.data.roadmapTitles.titles : null;
  const titles = kept === null ? {} : Object.fromEntries(Object.entries(kept).filter(([, v]) => typeof v === "string"));
  const model = { id, operator, act, s, projects, project, settings, triggers, trigger, read, unreadable, stored, roadmap, facts, complete, pins, proposal, last, log, repo, members, short, lanes, closed, done, now, timeline, shownDefault, notOn, asks, councils, flagUnread, query, titles };
  if (view) models.set(view, model);
  return model;
}

/** Who put an item into Now, when it is not a person (issue #1254, edits by jobs and residents); a person's goes unsaid. */
const PLACER_WORDS = Object.freeze({ agent: "put here by an agent", job: "put here by a job", resident: "put here by a resident", "roadmap-job": "put here by the flow", unknown: "put here by an unknown writer" });
/** Who put `ref` into the stored roadmap's Now: a record kept before edits was a person's in all of its Now. */
function placerOf(stored, ref) {
  if (!stored?.placed || typeof stored.placed !== "object") return "person";
  return typeof stored.placed[ref] === "string" && (stored.placed[ref] === "person" || Object.hasOwn(PLACER_WORDS, stored.placed[ref])) ? stored.placed[ref] : "unknown";
}
/** The chip of an item a job, a resident or the flow put into Now and no person pinned there: drive leaves it. */
const placerMark = (item) => (item.placer && item.placer !== "person" && (item.placer === "agent" || item.pinned !== "now") ? PLACER_WORDS[item.placer] ?? PLACER_WORDS.unknown : null);

/** A resident's question's parked words: its cue's fixed words, lower case after "parked:". */
const residentParkedText = (p) => `parked: ${(p.cueWords ?? "Awaiting input").toLowerCase()}`;

/** What waits on an item, as its chip says it: a run's question or approval, a resident's question, the flow's wait. */
function parkedText(p, operator, now = null) {
  if (p.by === "approval") return `parked: waiting for approval${p.action ? ` of ${p.action}` : ""}`;
  if (p.by === "resident") return residentParkedText(p);
  if (p.by === "wait") return `waits for ${waitWho(p, operator)} since ${dayText(p.since, now)}`;
  return p.todo === true ? "parked: waiting for a person to do it" : "parked: waiting for an answer";
}

/** The chips that say what an item is doing now: parked (and on what), held (and until when), being worked. */
function statusChips(item, operator = false, now = null) {
  const st = item.status;
  if (!st) return [];
  return [
    ...st.parked.map((p) => [parkedText(p, operator, now), { status: "parked" }]),
    ...st.held.slice(0, 1).map((h) => [Number.isFinite(h.until) ? html`held until ${exactTimeHtml(h.until)}` : "held: waiting for its condition", { status: "idle", icon: "hourglass" }]),
    ...(st.running.length > 0 ? [[st.running.length > 1 ? `being worked: ${st.running.length} runs` : "being worked", { status: "running" }]] : []),
  ];
}

/**
 * The chips that say what an item is and what holds it, in the tones the RoadmapPage card draws them (issue #1289): what
 * is doing it (`statusChips`), a pull request or a draft, the open pull request that closes it (ok, the pr glyph), a pin
 * (idle, the flag: a pin is a person's, so an operator reads it as theirs), who put it into Now, closed on the forge
 * (ok), and blocked on the forge (attention, the chain). Not red: failed is a run's word everywhere else in the console,
 * and a blocked item has failed at nothing; and with blocked in the attention tone a pin is grey, so yellow says
 * blocked alone. Every chip says its state in words, so the tone is never the only sign. What holds an item comes first,
 * since a row shows two chips and says the rest in words (`ui.chips`, issue #1325). Lanes and a project's Overview draw the same.
 */
export function markChips(m, item) {
  const blockers = item.blockers.slice(0, 2).map(m.short).join(", ");
  return ui.chips([
    ...statusChips(item, m.operator, m.now),
    item.blockers.length > 0 ? [`blocked by ${blockers}${item.blockers.length > 2 ? " and more" : ""}`, { status: "attention", icon: "chain", title: item.blockers.join(", ") }] : null,
    item.pull ? [`pull request ${m.short(item.pull)} open`, { status: "ok", icon: "pr", title: item.pull }] : null,
    item.closed ? ["closed on the forge", { status: "ok", icon: "done" }] : null,
    item.pinned !== null ? [`pinned by ${m.operator ? "you" : "a person"}`, { status: "idle", icon: "flag" }] : null,
    item.kind === "pr" ? ["pull request"] : null,
    item.draft ? ["draft"] : null,
    placerMark(item) ? [placerMark(item), { status: "idle" }] : null,
  ]);
}

/** A reference as the tab draws it (issue #1291): short where the project's members let it be, whole in its title. */
function refHtml(m, ref) {
  const shown = m.short(ref);
  return shown === ref ? html`<span class="code">${ref}</span>` : html`<span class="code" title="${ref}">${shown}</span>`;
}

/** How an item was closed, as a chip and the table say it (`ROADMAP_DONE_REASONS`). */
export const DONE_WORDS = Object.freeze({ completed: "done", merged: "merged", "not-planned": "closed: not planned", closed: "closed" });
/** Where a done item's bar begins, as the table says it. */
const DONE_FROM_WORDS = Object.freeze({ lane: "entered the roadmap", created: "opened", closed: "" });
const DAY_MS = 86_400_000;
const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);

/**
 * The timeline's rows: each item on Now, Next or Later with a forecast, as references, lanes and dates alone (what the
 * flow wrote and the forge's links), never a reason or any text, so the browser's chart and its fallback table are the
 * same facts for every role. `after` is what the item waits on: the flow's dependencies and the forge's blocked-by.
 */
export function roadmapTimelineRows(m, now) {
  const items = [];
  // An item parked or waiting for a person since a known day is drawn from that day, and takes no Now slot.
  const sinceOf = (st) => {
    const days = (st?.parked ?? []).map((p) => p.since).filter(Number.isFinite);
    return days.length > 0 ? Math.min(...days) : null;
  };
  for (const lane of ["now", "next", "later"]) for (const item of m.lanes[lane]) items.push({ ref: item.ref, lane, forecast: item.forecast, after: [...new Set([...item.dependsOn, ...item.blockers])], item, ...(Number.isFinite(sinceOf(item.status)) && { waitSince: sinceOf(item.status) }) });
  const bars = scheduleRoadmap(items, { now, slots: m.settings?.nowLimit });
  // Whom each parked item waits for, in the reader's words: what an item behind it says it is after.
  const whoOf = new Map(items.filter((i) => (i.item.status?.parked ?? []).length > 0).map((i) => {
    const p = i.item.status.parked[0];
    return [i.ref, p.by === "wait" ? waitWho(p, m.operator) : m.operator ? "you" : "a person"];
  }));
  return bars.map((bar, n) => {
    const item = items[n].item;
    const st = item.status;
    const first = st?.parked[0] ?? null;
    const waitingOn = bar.after.find((r) => whoOf.has(r)) ?? null;
    // Issue #1291: the chart's row label and the references its note may name, short by the project's members, so the
    // browser draws the page's own rule rather than one of its own.
    const named = [...new Set([...bar.after, ...item.blockers, ...(item.pull ? [item.pull] : [])])];
    return {
      ...bar,
      label: m.short(item.ref),
      labels: Object.fromEntries(named.map((r) => [r, m.short(r)]).filter(([r, shown]) => shown !== r)),
      // The day it began waiting, as it is: the bar's start is held to the chart's window, the table says this.
      ...(bar.waiting === true && { since: items[n].waitSince }),
      days: (bar.end - bar.start) / DAY_MS,
      pinned: item.pinned !== null,
      // Whom a pin is by, in the reader's words: a pin is a person's, which an operator reads as theirs.
      ...(item.pinned !== null && { pinnedWho: m.operator ? "you" : "a person" }),
      closed: item.closed,
      status: statusWordOf(st),
      blocked: item.blockers.length > 0,
      blocks: item.blocks,
      neededBy: item.neededBy,
      // What the chart draws beside the bar, by reference and closed word: what blocks it on the forge, what it waits on
      // in the flow's order, how it is parked, when it is held to, and the pull request that closes it.
      blockedBy: item.blockers,
      deps: item.dependsOn,
      parkedBy: first?.by ?? null,
      // A resident's question: its cue's fixed words and the resident's name, drawn beside the bar (an operator's).
      ...(first?.by === "resident" && { parkedWords: residentParkedText(first).slice("parked: ".length), parkedResident: first.resident }),
      // The flow's wait: whom for, in the reader's words, and since when.
      ...(first?.by === "wait" && { parkedWho: waitWho(first, m.operator), parkedSince: first.since }),
      // What it is after that waits for a person: "after api#131 (waits for you)", never "starts when a Now slot frees".
      ...(waitingOn !== null && { afterWaits: { ref: waitingOn, who: whoOf.get(waitingOn) } }),
      heldUntil: st?.held.find((h) => Number.isFinite(h.until))?.until ?? null,
      pull: item.pull,
      // The flow's one-line reason, model text: an operator's to read (drawn as text), never a viewer's.
      ...(m.operator && typeof item.why === "string" && { why: item.why }),
    };
  });
}

/**
 * The timeline's done rows (`m.done`): each a finished bar in the lane `done`, from where the roadmap first held the item
 * (else its creation, held to the chart's window) to its close, never less than half a day, so one opened and closed
 * the same hour still shows. `reason` how it was closed; `began` its real start, which the table says.
 */
export function roadmapDoneRows(m) {
  return m.done.map((d) => ({ ref: d.ref, label: m.short(d.ref), lane: "done", start: Math.min(d.start, d.closedAt - DAY_MS / 2), end: d.closedAt, reason: d.reason, began: d.began, from: d.from, capped: d.capped, kind: d.kind }));
}

/** A bar of the chart's seed: references, lanes, dates and closed words; the flow's reason only where an operator reads it. */
const seedRow = ({ ref, label, labels, lane, start, end, estimated, waiting, after, pinned, pinnedWho, closed, status, blocked, blockedBy, deps, parkedBy, parkedWords, parkedResident, parkedWho, parkedSince, afterWaits, heldUntil, pull, why }) => ({ ref, label, ...(Object.keys(labels).length > 0 && { labels }), lane, start, end, estimated, ...(waiting === true && { waiting }), after, pinned, ...(pinnedWho !== undefined && { pinnedWho }), closed, status, blocked, blockedBy, deps, parkedBy, ...(parkedWords !== undefined && { parkedWords, parkedResident }), ...(parkedWho !== undefined && { parkedWho, parkedSince }), ...(afterWaits !== undefined && { afterWaits }), heldUntil, pull, ...(why !== undefined && { why }) });
/** A done bar of the seed: its reference and its label, its dates, how it was closed and whether its start was held to the window. */
const doneSeedRow = ({ ref, label, start, end, reason, capped }) => ({ ref, label, lane: "done", start, end, done: reason, capped });
/** A done row of a Gantt's table: the same facts in words. */
const doneTableRow = (d, first = []) => [...first, html`<span class="code">${d.ref}</span>`, `Done (${ROADMAP_DONE_DAYS} days)`, DONE_WORDS[d.reason] ?? "closed", `${isoDay(d.began)}${DONE_FROM_WORDS[d.from] ? ` (${DONE_FROM_WORDS[d.from]})` : ""}`, isoDay(d.end), "-"];

/** The words a Gantt's table says of an item's state now. */
const STATUS_WORDS = Object.freeze({ parked: "parked", held: "held", running: "being worked" });
/** The Now column of a Gantt's table: what holds it, whom it waits for, or that it is blocked. */
const nowWords = (r) => (r.parkedWho ? `waits for ${r.parkedWho}` : r.status ? STATUS_WORDS[r.status] : r.blocked ? "blocked" : "-");
/** The From column: the day, and whether it is an estimate or when it began waiting. */
const fromWords = (r) => (r.waiting ? `${isoDay(Number.isFinite(r.since) ? r.since : r.start)} (waiting since)` : `${isoDay(r.start)}${r.estimated ? " (estimated)" : ""}`);
/**
 * What each mark of the chart means (issue #1289), as the RoadmapGantt card's legend says it, for the marks the chart
 * draws: `[class, words]`, each class a swatch drawn by the page's stylesheet as the chart draws its bars and arrows.
 */
export const ROADMAP_LEGEND = Object.freeze([
  ["done", "done"],
  ["running", "being worked"],
  ["parked", "parked, to today"],
  ["waits", "waits for a person, after today"],
  ["held", "held"],
  ["blocked", "blocked"],
  ["forecast", "forecast"],
  ["estimated", "estimate"],
  ["not-planned", "closed: not planned"],
  ["forge", "depends on (forge)"],
  ["flow", "depends on (the flow)"],
]);
/**
 * The legend under a chart, drawn by the server as text and classes (the console's CSP takes no style attribute). It sits
 * inside the chart's app, so it shows with the chart and never on a phone, where the table is the view.
 */
const legendHtml = () => html`<ul class="rm-legend" aria-label="What the chart's marks mean">${ROADMAP_LEGEND.map(([key, words]) => html`<li><span class="rm-key rm-key--${key}" aria-hidden="true"></span>${words}</li>`)}</ul>`;
/**
 * The chart's place on the page: its seed, the line it says while it draws, the chart, and its legend. `move` names the
 * project whose rows an operator may drag within their lane (issue #1294, a project's own Gantt on a console that takes
 * changes), else null.
 */
const chartHtml = (seed, move = null) => html`<div class="rm-chart" data-roadmap-seed="${encodeURIComponent(JSON.stringify(seed))}"${move === null ? null : html` data-roadmap-move="${move}"`}><div data-roadmap-app hidden><p class="muted" data-roadmap-status>Drawing the timeline.</p><div data-roadmap-chart></div>${legendHtml()}</div></div>`;
/** The Done group's line under a Gantt: what it is, and that the forge's lists may have been cut. */
const doneNote = (count, cut, unread = 0) => (count === 0 && !cut && unread === 0 ? null : html`<p class="muted">Done (${ROADMAP_DONE_DAYS} days): ${count} item${count === 1 ? "" : "s"} closed in the last ${ROADMAP_DONE_DAYS} days, each from where the roadmap first held it (else when it was opened) to when it closed${cut ? `; the forge's closed lists were cut at ${ROADMAP_DONE_MAX} items, so one closed earlier may be missing` : ""}${unread > 0 ? `; ${doneUnreadWords(unread)}` : ""}.</p>`);
const doneUnreadWords = (n) => `the closed lists of ${n} repositor${n === 1 ? "y" : "ies"} did not answer at the last read, so what ${n === 1 ? "it" : "they"} closed is not shown`;

/** The fleet's timeline's Done group: its id (no project id holds a colon), and how many done bars it draws at most. */
const FLEET_DONE_GROUP = "done:";
/** A central list's row group on the fleet's timeline: `list:<id>` (no project id holds a colon, nor does a list id). */
const listGroupOf = (id) => `list:${id}`;

/**
 * The fleet timeline's central lists: each declared list a header row of its own, its items of Now, Next and Later drawn
 * as their projects' bars (the bar its project's row draws, the same dates and marks), in the list's order. An item no
 * project's row holds (not in its project's Now, Next or Later, or its project's roadmap is off or unread) has no bar,
 * and is named in the table. `bars` the projects' rows as drawn, each with its project; `read` the page's
 * `centralLists`. Each row's `list` names its list, which keeps its arrows to the list's own items
 * (timeline-client.mjs), and `where` says its project and its lane on the list.
 */
export function listTimelineRows(read, bars) {
  const groups = [];
  const rows = [];
  const unbarred = [];
  const undecoded = [];
  for (const entry of Array.isArray(read?.lists) ? read.lists : []) {
    const l = entry?.list;
    // A list whose declaration or lanes do not decode is named, never drawn as empty.
    if (l?.corrupt || entry?.current?.corrupt) {
      if (typeof entry?.id === "string") undecoded.push(entry.id);
      continue;
    }
    const lanes = entry?.current?.roadmap?.lanes;
    if (!l || !Array.isArray(l.projects) || !lanes) continue;
    const name = typeof l.name === "string" && l.name !== "" ? l.name : entry.id;
    const mine = [];
    for (const lane of ["now", "next", "later"]) {
      for (const ref of Array.isArray(lanes[lane]) ? lanes[lane] : []) {
        if (typeof ref !== "string") continue;
        const bar = bars.find((b) => b.ref === ref && l.projects.includes(b.project));
        if (bar) mine.push({ ...bar, list: entry.id, listName: name, listLane: lane, where: `${bar.project}, ${laneLabel(lane)} on the list` });
        else unbarred.push({ list: entry.id, listName: name, ref, listLane: lane });
      }
    }
    if (mine.length === 0) continue;
    groups.push({ id: listGroupOf(entry.id), label: name, kind: "list" });
    rows.push(...mine);
  }
  return { groups, rows, unbarred, undecoded };
}

/**
 * `p-projects-timeline`: every project's roadmap on one Gantt (the Projects section's Timeline). Each project's items of
 * Now, Next and Later are bars in the project's row, drawn as its own Roadmap tab draws them (a forecast, or an estimate
 * in its order); what each depends on is an arrow, across projects too; what holds it is on the bar. Under them, Done
 * (14 days): every project's items closed in the last 14 days, the most recently closed `ROADMAP_DONE_MAX`. A project
 * whose roadmap could not be read is named, never drawn empty. Between them, each central list a header row of its own,
 * its items drawn as their projects' bars with the arrows between them (`listTimelineRows`), and a table of the same.
 */
export function projectsTimeline(view) {
  const got = view?.data?.roadmaps ?? null;
  const now = Number.isFinite(view?.data?.now) ? view.data.now : 0;
  if (got === null || got.unreadable) return ui.card({ title: "Timeline", body: html`<p class="note">The roadmaps could not be read; nothing is drawn rather than an empty timeline.</p>` });
  const rows = [];
  const doneAll = [];
  const unread = [];
  const shown = [];
  let doneCut = false;
  for (const { project, read } of Array.isArray(got.rows) ? got.rows : []) {
    const m = roadmapModel({ query: { id: project }, role: view?.role, readOnly: true, data: { snapshot: view?.data?.snapshot ?? null, roadmap: read, now, residentItems: view?.data?.residentItems ?? null } });
    if (m.project === null) continue;
    // A roadmap that could not be read, or does not decode, is named: never drawn as one with nothing on it.
    if (m.unreadable || read?.current?.corrupt) {
      unread.push(project);
      continue;
    }
    if (m.roadmap === null) continue;
    for (const d of roadmapDoneRows(m)) doneAll.push({ ...d, project });
    if (m.facts?.doneCut === true) doneCut = true;
    const bars = roadmapTimelineRows(m, now);
    if (bars.length === 0) continue;
    shown.push(project);
    for (const bar of bars) rows.push({ ...bar, project });
  }
  const done = doneAll.sort((a, b) => b.end - a.end).slice(0, ROADMAP_DONE_MAX);
  const lists = listTimelineRows(view?.data?.centralLists ?? null, rows);
  const more = Number.isSafeInteger(got.more) && got.more > 0 ? html`<p class="note">${got.more} more project${got.more === 1 ? "" : "s"} with a roadmap ${got.more === 1 ? "is" : "are"} not drawn: the timeline reads the first ${got.rows.length}.</p>` : null;
  // Central lists that could not be read are said, never drawn as none.
  const listsUnread = view?.data?.centralLists?.unreadable ? html`<p class="note">The central lists could not be read, so none is drawn.</p>` : null;
  const listsUndecoded = lists.undecoded.length > 0 ? html`<p class="note">${lists.undecoded.length === 1 ? "The list" : "The lists"} ${lists.undecoded.join(", ")} did not decode, so ${lists.undecoded.length === 1 ? "it is" : "they are"} not drawn.</p>` : null;
  const unreadNote = unread.length > 0 || more || listsUnread || listsUndecoded ? html`${unread.length > 0 ? html`<p class="note">${unread.join(", ")}: the roadmap could not be read.</p>` : null}${more}${listsUnread}${listsUndecoded}` : null;
  // With no project's bar drawn, a list's items are still named in its table (an item with no bar is never left out).
  if (rows.length + done.length === 0) return ui.card({ title: "Timeline", body: html`${ui.empty({ status: "idle", icon: "folder", title: "Nothing on a roadmap yet", body: "A project's items appear here once its roadmap is on and has kept an update." })}${listsTableHtml(lists)}${unreadNote}` });
  const groups = [...shown.map((id) => ({ id, label: id })), ...lists.groups, ...(done.length > 0 ? [{ id: FLEET_DONE_GROUP, label: `Done (${ROADMAP_DONE_DAYS} days)` }] : [])];
  // A list's row is its project's bar under the list's header; `list` keeps its arrows to the list's own items.
  const listSeed = (r) => ({ id: `${listGroupOf(r.list)} ${r.project} ${r.ref}`, group: listGroupOf(r.list), list: r.list, where: r.where, ...seedRow(r) });
  const seed = { now, groups, rows: [...rows.map((r) => ({ id: `${r.project} ${r.ref}`, group: r.project, ...seedRow(r) })), ...lists.rows.map(listSeed), ...done.map((d) => ({ id: `${FLEET_DONE_GROUP} ${d.project} ${d.ref}`, group: FLEET_DONE_GROUP, project: d.project, ...doneSeedRow(d) }))] };
  const refs = (list) => (list.length === 0 ? "-" : html`${list.map((a, i) => html`${i ? ", " : null}<span class="code">${a}</span>`)}`);
  const projectLink = (id) => html`<a class="link" href="${hrefOf("project-roadmap", { id, view: "timeline" })}">${id}</a>`;
  const table = ui.tbl({
    label: "Every project's roadmap",
    stack: true,
    heads: ["Project", "Item", "Lane", "Now", "From", "Until", "Depends on"],
    rows: [
      ...rows.map((r) => [projectLink(r.project), html`<span class="code">${r.ref}</span>`, laneLabel(r.lane), nowWords(r), fromWords(r), isoDay(r.end), refs(r.after)]),
      ...done.map((d) => doneTableRow(d, [projectLink(d.project)])),
    ],
  });
  const chart = chartHtml(seed);
  const listTable = listsTableHtml(lists);
  const listCount = lists.groups.length;
  return ui.card({ title: "Timeline", sub: `${shown.length} project${shown.length === 1 ? "" : "s"}, ${rows.length} item${rows.length === 1 ? "" : "s"}${listCount > 0 ? `, ${listCount} list${listCount === 1 ? "" : "s"}` : ""}, ${done.length} done in ${ROADMAP_DONE_DAYS} days`, body: html`${chart}${unreadNote}${doneNote(done.length, doneCut || doneAll.length > done.length)}${table}${listTable}<p class="muted">Each project's items as its Roadmap tab draws them: a forecast, or an estimate in its order. Neither is a promise.${listCount > 0 ? " A list's items are drawn as their projects' bars, in the list's order." : ""}</p>` });
}

/**
 * The fleet timeline's lists as a table under the projects' (`listTimelineRows`): each list's items in its order, the
 * project each is of, its lane on the list, and its project's bar in words; an item with no bar says why.
 */
function listsTableHtml(lists) {
  if (lists.rows.length + lists.unbarred.length === 0) return null;
  const listLink = (id, name) => html`<a class="link" href="${hrefOf("projects-lists", { id })}">${name}</a>`;
  return ui.tbl({
    label: "Every central list",
    stack: true,
    heads: ["List", "Item", "Project", "Lane on the list", "Now", "From", "Until"],
    rows: [
      ...lists.rows.map((r) => [listLink(r.list, r.listName), html`<span class="code">${r.ref}</span>`, r.project, laneLabel(r.listLane), nowWords(r), fromWords(r), isoDay(r.end)]),
      ...lists.unbarred.map((u) => [listLink(u.list, u.listName), html`<span class="code">${u.ref}</span>`, "-", laneLabel(u.listLane), "no bar: not on its project's Now, Next or Later", "-", "-"]),
    ],
  });
}

/** `p-roadmap-goals`: the person's goals, which the flow steers by and may only propose a change to. */
export function roadmapGoals(view) {
  const m = roadmapModel(view);
  if (m.project === null || m.settings === null) return null;
  if (!m.operator) return ui.card({ title: "Goals", body: html`<p class="muted">${m.settings.goals ? "This project has goals; they are shown to operators." : "No goals are set."}</p>` });
  const shown = m.settings.goals ? html`<p class="rm-goals">${m.settings.goals}</p>` : html`<p class="muted">No goals are set: the flow keeps the roadmap from the items alone.</p>`;
  const form = m.act ? html`<form class="act config-form rm-goals-form" data-action="roadmap-settings" autocomplete="off"><input type="hidden" name="project" value="${m.id}">${ui.field({ label: "New goals", id: "rm-goals", control: ui.textarea({ id: "rm-goals", name: "goals", value: "", rows: 4, maxlength: 600 }), hint: "Up to 600 characters, in a few lines. Leave it blank to keep them." })}<label class="rm-check"><input type="checkbox" name="clearGoals"> Clear the goals</label>${ui.btn({ type: "submit", kind: ["sm"], label: "Preview" })}</form>` : null;
  return ui.card({ title: "Goals", sub: "yours", body: html`${shown}${form}` });
}

/** `p-roadmap-settings`: the mode, the limits and what the flow may change alone. */
export function roadmapSettings(view) {
  const m = roadmapModel(view);
  if (m.project === null) return null;
  const r = m.settings;
  const alone = Array.isArray(r?.alone) ? r.alone : [];
  const facts = ui.facts([
    ["Mode", r ? MODE_WORDS[r.mode] ?? r.mode : "off: no roadmap block in projects.json"],
    ["Now limit", r ? String(r.nowLimit) : "-"],
    ["Moves an update may make", r ? String(r.movesPerUpdate) : "-"],
    ["The flow may alone", r ? (alone.length === 0 ? "nothing: every change waits for you" : alone.map((k) => ALONE_WORDS[k] ?? k).join(", ")) : "-"],
    ["Kept by", m.trigger ? html`<a class="link" href="${hrefOf("trigger", { index: m.trigger.index })}">${automationName(m.trigger, m.trigger.index, (t, index) => t.id ?? `trigger row ${index + 1}`)}</a>${m.trigger.off === true ? " (switched off)" : null}` : "no trigger"],
  ], { cols: 1 });
  if (!m.act) return ui.card({ title: "Settings", body: facts });
  const mode = r?.mode === "drive" ? "drive" : (r?.mode ?? "off");
  const modes = [{ value: "off", label: "Off" }, { value: "advise", label: "Advise: each update waits for you" }, { value: "keep", label: "Keep: small changes apply alone" }, { value: "drive", label: "Drive: as keep, and a shadow of what it would start" }];
  const box = (key, label) => html`<label class="rm-check"><input type="checkbox" name="alone-${key}"${alone.includes(key) ? html` checked` : null}> ${label}</label>`;
  const form = html`<form class="act config-form rm-settings-form" data-action="roadmap-settings" autocomplete="off"><input type="hidden" name="project" value="${m.id}"><input type="hidden" name="aloneSet" value="1">${ui.field({ label: "Mode", id: "rm-mode", control: ui.select({ id: "rm-mode", name: "mode", options: modes, value: mode }) })}${ui.field({ label: "Now limit", id: "rm-now-limit", control: ui.input({ id: "rm-now-limit", name: "nowLimit", type: "number", value: String(r?.nowLimit ?? 2) }) })}${ui.field({ label: "Moves an update may make", id: "rm-moves", control: ui.input({ id: "rm-moves", name: "movesPerUpdate", type: "number", value: String(r?.movesPerUpdate ?? 3) }) })}<fieldset class="rm-alone"><legend>The flow may alone</legend>${box("reorder", ALONE_WORDS.reorder)}${box("next-later", ALONE_WORDS["next-later"])}${box("add-later", ALONE_WORDS["add-later"])}</fieldset><p class="muted">Into or out of Now, and a drop, always wait for you. Widening what the flow may do needs your confirm. Drive starts nothing until its shadow record is read and its real starts are switched on.</p>${ui.btn({ type: "submit", kind: ["sm"], label: "Preview" })}</form>`;
  return ui.card({ title: "Settings", body: html`${facts}${form}` });
}

const DRIVE_WORDS = Object.freeze({
  "next-in-now": "the next issue in Now that nothing works on",
  "now-empty": "nothing: Now is empty",
  "now-full": "nothing: Now already holds as many items being worked as its limit",
  "nothing-to-start": "nothing: every item in Now is being worked, is a pull request, or was not read",
  "not-placed-by-a-person": "nothing in Now that a person, an agent, a job or a resident put there: an item only the flow's update put there starts once it is pinned to Now",
  "waits-for-blockers": "nothing yet: the first item in Now it could start waits for what blocks it to close",
  "no-trigger": "nothing: no label trigger that is switched on opts in to this project's drive (run.roadmapDrive)",
  "queue-unread": "not known: the queues could not be read",
});
/** What became of drive's real start after the last update (roadmap-drive-start.mjs's closed words). */
const DRIVE_START_WORDS = Object.freeze({
  started: "started",
  off: "not started: real starts are off",
  stopped: "not started: every project's drive is stopped",
  paused: "not started: the queues are paused",
  "no-trigger": "not started: no drive trigger that is switched on serves its repository",
  "not-open": "not started: the item is not open",
  "not-in-now": "not started: the item left Now",
  "not-a-persons": "not started: no person put it in Now",
  blocked: "not started: what blocks it is not closed",
  busy: "not started: it is being worked",
  "now-full": "not started: Now already holds as many items being worked as its limit",
  claimed: "not started: it was started once since it entered Now",
  unrecorded: "not started: the audit file could not be written",
  unread: "not started: the forge or Valkey could not be read",
  refused: "not started",
});
/** The shadow bar a person reads before real starts: of the last ten compared starts, nine matched. */
const DRIVE_BAR = Object.freeze({ compared: 10, same: 9 });

/**
 * `p-roadmap-drive`: drive's shadow, for a project in drive mode: what it would start after the last update, and how
 * its choices compared with the starts people made. It starts nothing.
 */
export function roadmapDrive(view) {
  const m = roadmapModel(view);
  if (m.project === null || m.unreadable || m.settings?.mode !== "drive") return null;
  const journal = Array.isArray(m.read?.drive?.journal) ? m.read.drive.journal : [];
  const compared = (Array.isArray(m.read?.drive?.compared) ? m.read.drive.compared : []).slice(0, DRIVE_BAR.compared);
  const same = compared.filter((c) => c?.same === true).length;
  const met = compared.length >= DRIVE_BAR.compared && same >= DRIVE_BAR.same;
  const real = m.read?.drive?.real ?? null;
  const stopped = m.read?.drive?.stopped ?? null;
  const last = journal[0] ?? null;
  // Issue #1310: which item waits for which, by their references.
  const refsHtml = (refs) => refs.filter((r) => typeof r === "string").slice(0, 8).map((r, i) => html`${i === 0 ? null : ", "}${r.startsWith("unknown:") ? "a task of its plan whose issue is not known" : r === DRIVE_LINKS_UNREAD ? "its own \"blocked by\" links, which could not be read whole" : html`<span class="code">${m.short(r)}</span>`}`);
  const waits = last?.reason === "waits-for-blockers" && typeof last.waits?.ref === "string" && Array.isArray(last.waits.on) ? html`: <span class="code">${m.short(last.waits.ref)}</span> waits for ${refsHtml(last.waits.on)}` : null;
  // A blocker the read could not judge (another repository, a read cut short) is read alone just before a real start.
  const check = typeof last?.would === "string" && Array.isArray(last.check) && last.check.length > 0 ? html`, once ${refsHtml(last.check)} ${last.check.length === 1 ? "reads" : "read"} closed just before it starts` : null;
  const would = last ? html`${typeof last.would === "string" ? html`<span class="code">${last.would}</span>, ` : null}${DRIVE_WORDS[last.reason] ?? "not known"}${waits}${check}` : "nothing yet: no update has been kept in drive mode";
  const rows = compared.length === 0 ? html`<p class="muted">No start with the drive trigger has been compared yet: each one a person starts is compared with what drive would have started just before it.</p>` : html`<ol class="rm-log">${compared.map((c) => html`<li><span class="code">${c.started}</span> started; drive would have started ${typeof c.would === "string" ? html`<span class="code">${c.would}</span>` : "nothing"}: ${c.same ? "the same" : "another"}</li>`)}</ol>`;
  const state = stopped ? `stopped for every project${typeof stopped.by === "string" ? ` by ${stopped.by}` : ""}; a person resumes it` : real ? `on${typeof real.by === "string" ? `, switched on by ${real.by}` : ""}` : "off: drive only records what it would start";
  const lastStart = last && typeof last.start === "string" ? html`${DRIVE_START_WORDS[last.start] ?? last.start}${typeof last.startedJob === "string" ? html`, run <a class="link code" href="${hrefOf("run", { id: last.startedJob })}">${last.startedJob}</a>` : null}` : null;
  const acts = m.act
    ? html`<div class="rm-acts">${real ? ui.actForm({ action: "roadmap-drive-off", hidden: [["project", m.id]], label: "Switch real starts off", kind: ["sm"] }) : met && !stopped ? ui.actForm({ action: "roadmap-drive-on", hidden: [["project", m.id]], label: "Switch real starts on", kind: ["sm"] }) : null}${stopped ? ui.actForm({ action: "roadmap-drive-resume", hidden: [["project", m.id]], label: "Resume drive", kind: ["sm", "ghost"] }) : ui.actForm({ action: "roadmap-drive-stop", hidden: [["project", m.id]], label: "Stop every project's drive", kind: ["sm", "ghost"] })}</div>`
    : null;
  return ui.card({ title: "Drive", sub: real && !stopped ? "real starts on" : "in shadow", body: html`${ui.facts([
    ["Real starts", state],
    ["Would start now", would],
    ...(lastStart ? [["Last start", lastStart]] : []),
    ["Shadow record", `${same} of the last ${compared.length} starts matched (real starts open at ${DRIVE_BAR.same} of ${DRIVE_BAR.compared})${met ? ": met" : ""}`],
  ], { cols: 1 })}${rows}<p class="muted">Drive starts an item a person, an agent, a job or a resident of the project put in Now, or one pinned there; one only the flow's update put there waits for a pin. Anyone of the project may switch real starts on at the bar, or off.</p>${acts}` });
}

/** Who wrote a log row, as What changed says it (a central list's Lists tab says its own rows the same way). */
export const writerText = (row) => {
  const w = row?.writer;
  const run = (id) => (typeof id === "string" ? html`, run <a class="link code" href="${hrefOf("run", { id })}">${id}</a>` : null);
  if (w?.kind === "roadmap-job") return html`the flow${run(w.jobId)}`;
  if (w?.kind === "job") return html`a job${run(w.jobId)}`;
  if (w?.kind === "resident") return html`resident <span class="code">${typeof w.name === "string" ? w.name : "?"}</span>`;
  if (w?.kind === "person") return `${w.by ?? "a person"}`;
  if (w?.kind === "agent") return `agent ${w.by ?? ""}`.trim();
  return "unknown";
};

/** Where a move took an item, as the log says it: from a lane to a lane, or within one (issue #1294, a reorder). */
const moveWords = (from, to) => (from !== null && from !== undefined && from === to ? `moved within ${laneLabel(to)}` : `${laneLabel(from)} to ${laneLabel(to)}`);

/** A log row as What changed says it: `m.short` draws each reference (a list's by its projects' repositories). */
export function rowText(m, row) {
  // Issue #1294: a person's move of several keeps each item's change beside the first's.
  if (row?.kind === "person-move" && Array.isArray(row.changes) && row.changes.length > 1) return html`${row.changes.length} items moved<ul class="rm-choices">${row.changes.slice(0, 8).map((c) => html`<li>${refHtml(m, c.ref)} ${moveWords(c.from, c.to)}</li>`)}${row.changes.length > 8 ? html`<li class="muted">and ${row.changes.length - 8} more</li>` : null}</ul>`;
  // Issue #1294: an item a person added, or made on the forge and added, says so.
  if (row?.kind === "person-move" && (row.ask === "add" || row.ask === "make") && row.from === null) return html`${refHtml(m, row.ref)} ${row.ask === "make" ? "made and added to" : "added to"} ${laneLabel(row.to)}`;
  if (row?.kind === "person-move" || row?.kind === "apply-request") return html`${refHtml(m, row.ref)} ${moveWords(row.from, row.to)}${row.kind === "apply-request" ? " (a request applied)" : ""}`;
  if (row?.kind === "apply-proposal") return `a proposal applied: ${row.applied ?? 0} change${row.applied === 1 ? "" : "s"}`;
  const counts = [Number.isSafeInteger(row?.applied) ? `${row.applied} applied` : null, Number.isSafeInteger(row?.clamped) && row.clamped > 0 ? "clamped" : null, Number.isSafeInteger(row?.requests) && row.requests > 0 ? `${row.requests} waiting for you` : null].filter(Boolean);
  const changes = Array.isArray(row?.changes) ? row.changes.filter((c) => c.ref !== null) : [];
  return html`${counts.length > 0 ? counts.join(", ") : String(row?.outcome ?? "")}${changes.length > 0 ? html`<ul class="rm-choices">${changes.slice(0, 8).map((c) => html`<li>${refHtml(m, c.ref)} ${laneLabel(c.from)} to ${laneLabel(c.to)}: ${c.outcome === "request" ? "waits for you" : c.outcome}</li>`)}${changes.length > 8 ? html`<li class="muted">and ${changes.length - 8} more</li>` : null}</ul>` : null}`;
}

/**
 * `p-project-now`, a project's Overview: its roadmap's Now, each item with its marks, and the way to the roadmap. Not
 * drawn for a project whose roadmap is off.
 */
export function projectNow(view) {
  const m = roadmapModel(view);
  if (m.project === null || m.settings === null || m.settings.mode === "off") return null;
  const open = html`<p><a class="link" href="${hrefOf("project-roadmap", { id: m.id })}">Open its roadmap</a></p>`;
  if (m.unreadable) return ui.card({ title: "Now", body: html`<p class="note">The roadmap could not be read.</p>${open}` });
  const items = m.lanes.now;
  const limit = Number.isSafeInteger(m.settings.nowLimit) ? ` of ${m.settings.nowLimit}` : "";
  // The lanes' own chips, in their tones (issue #1289), and the reference short as the lanes draw it (#1291).
  const body = items.length === 0 ? html`<p class="muted">Nothing is being worked.</p>` : html`<ul class="rows">${items.map((item) => html`<li class="rowpill">${refHtml(m, item.ref)}${markChips(m, item)}</li>`)}</ul>`;
  return ui.card({ title: "Now", sub: `${items.length}${limit}`, body: html`${body}${open}` });
}

/** `p-project-goals`, a project's Overview: the person's goals (an operator's to read), and the way to change them. */
export function projectGoals(view) {
  const m = roadmapModel(view);
  if (m.project === null || m.settings === null || m.settings.mode === "off") return null;
  const text = !m.settings.goals ? html`<p class="muted">No goals are set.</p>` : m.operator ? html`<p class="rm-goals">${m.settings.goals}</p>` : html`<p class="muted">This project has goals; they are shown to operators.</p>`;
  return ui.card({ title: "Goals", sub: "yours", body: html`${text}<p><a class="link" href="${hrefOf("project-roadmap", { id: m.id })}">Change them on its roadmap</a></p>` });
}

/**
 * `p-roadmap-now`, Home and Projects: each project's Now, references alone, for every project whose roadmap is kept.
 * Not drawn when no project keeps one.
 */
export function nowByProject(view) {
  const read = view?.data?.roadmapNow;
  if (read && read.unreadable) return ui.card({ title: "Now, by project", body: html`<p class="note">The roadmaps could not be read.</p>` });
  const rows = Array.isArray(read?.rows) ? read.rows : [];
  if (rows.length === 0) return null;
  // Each project's references short by its own members (issue #1291), read from the snapshot this page holds.
  const projects = Array.isArray(view?.data?.snapshot?.projects?.projects) ? view.data.snapshot.projects.projects : [];
  const membersOf = (id) => (projects.find((p) => p?.id === id)?.members ?? []).map((m) => (typeof m === "string" ? m : m?.label));
  const ref = (project, r) => {
    const shown = shortRefOf(r, membersOf(project));
    return shown === r ? html`<span class="code">${r}</span>` : html`<span class="code" title="${r}">${shown}</span>`;
  };
  return ui.card({ title: "Now, by project", sub: `${rows.length} roadmap${rows.length === 1 ? "" : "s"}`, body: html`<ul class="rows">${rows.map((r) => html`<li class="rowpill">${ui.ptag(r.project)}<span class="muted">${r.now.length === 0 ? "nothing in Now" : html`${r.now.slice(0, 3).map((x, i) => html`${i ? ", " : null}${ref(r.project, x)}`)}${r.now.length > 3 ? ` and ${r.now.length - 3} more` : null}`}</span><a class="link" href="${hrefOf("project-roadmap", { id: r.project })}">Its roadmap</a></li>`)}</ul>` });
}
