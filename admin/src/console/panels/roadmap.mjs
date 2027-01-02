/**
 * A project's roadmap as the console reads it (issue #1254): the model every roadmap page draws from (`roadmapModel`), and
 * the parts the projects' Timeline, the central lists and a project's Overview share. A project's own Roadmap tab is drawn by
 * `roadmap-tab.mjs` (issue #1363, the WorkRoadmapCalm card), every project's timeline by `projects-timeline.mjs` (the WorkTimelineCalm card). The roadmap is pi-dispatch's own store (`roadmap-view.mjs`); the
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
import { hrefOf } from "../addresses.mjs";
import { councilFlagged } from "../../council-view.mjs";
import { doneItems, itemStatuses, scheduleRoadmap, shortRefOf, statusWordOf } from "../roadmap-status.mjs";
import { youOf } from "./project-list-parts.mjs";
import { ROADMAP_COMMAND_RE } from "@edgehero/pi-dispatch/projects";
import { tidied } from "@edgehero/pi-dispatch/roadmap-asks";

/** What the worker's journal names an item's own links not read whole by (roadmap-drive.mjs `DRIVE_LINKS_UNREAD`, issue #1310). */
export const DRIVE_LINKS_UNREAD = "its links unread";

export const ROADMAP_LANE_ORDER = Object.freeze(["now", "next", "later", "notPlanned"]);
export const ROADMAP_LANE_LABELS = Object.freeze({ now: "Now", next: "Next", later: "Later", notPlanned: "Not planned" });
/** The most items one lane lists; the rest are counted. */
export const ROADMAP_LANE_ROWS = 60;
const INCOMPLETE = new Set(["unread", "skipped", "no-reader"]);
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
  const held = new Set(ROADMAP_LANE_ORDER.flatMap((lane) => (roadmap?.lanes?.[lane] ?? []).map((e) => (lane === "notPlanned" ? e?.ref : e))));
  const statuses = itemStatuses(s, members, id, residentItems, view.now, (ref) => held.has(ref));
  // What the flow says an item waits for (its update's `waitsFor`): parked as a run is, from the day it began waiting.
  const statusOf = (ref, lane) => {
    const st = statuses.get(ref) ?? null;
    const wait = lane === "notPlanned" ? null : waitOf(roadmap?.waitsFor?.[ref]);
    return wait === null ? st : { running: st?.running ?? [], parked: [...(st?.parked ?? []), { by: "wait", ...wait, jobId: null }], council: st?.council ?? [], held: st?.held ?? [] };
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
      return { ...e, kind: fact?.kind ?? null, draft: fact?.draft === true, pinned: Object.hasOwn(pins, e.ref) ? pins[e.ref] : null, closed: complete && fact === null, parent, parts, blockers, blocks, dependsOn: dependsOf(e.ref), status: statusOf(e.ref, lane), pull: pullOf.get(e.ref) ?? null, forecast: roadmap?.forecast?.[e.ref] ?? null, ...(lane === "now" && { placer: placerOf(stored, e.ref, settings?.alone) }) };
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
  const notOn = (facts?.items ?? []).filter((i) => typeof i?.ref === "string" && !held.has(i.ref) && (repo === null || i.member === repo));
  const asks = !unreadable && Array.isArray(read?.asks) ? read.asks.map((a) => (a && typeof a === "object" ? tidied(a, now) : null)).filter(Boolean).sort((a, b) => Date.parse(b.at) - Date.parse(a.at)) : [];
  // Issue #1363: the page's query (its view, range and filter) and, for an operator alone, the titles pi-dispatch keeps of the
  // items it worked on (`roadmapTitles`): a title is a stranger's text, which no viewer's page and no fleet chat's copy holds.
  const query = view?.query ?? {};
  const kept = operator && view?.data?.roadmapTitles && typeof view.data.roadmapTitles.titles === "object" ? view.data.roadmapTitles.titles : null;
  const titles = kept === null ? {} : Object.fromEntries(Object.entries(kept).filter(([, v]) => typeof v === "string"));
  // `you` is whom a wait or a choice is for in the reader's words: "you", and "a person" to anyone who is not an operator.
  const model = { id, operator, you: youOf(view), act, s, projects, project, settings, triggers, trigger, read, unreadable, stored, roadmap, facts, complete, pins, proposal, last, log, repo, members, short, lanes, closed, done, now, timeline, shownDefault, notOn, asks, councils, flagUnread, query, titles };
  if (view) models.set(view, model);
  return model;
}

/** Who put an item into Now, when it is not a person (issue #1254, edits by jobs and residents); a person's goes unsaid. */
const PLACER_WORDS = Object.freeze({ agent: "put here by an agent", job: "put here by a job", resident: "put here by a resident", "roadmap-job": "put here by the flow", unknown: "put here by an unknown writer", unrecorded: "put here before it was recorded by whom" });
/**
 * Who put `ref` into the stored roadmap's Now. What stood there before any of this was recorded was a person's, as only a person could
 * fill Now then; once the flow may move items into Now alone (`alone`, issue #1363) that says nothing, and drive leaves it, as the
 * store counts it (`personsNow`).
 */
function placerOf(stored, ref, alone) {
  const none = Array.isArray(alone) && alone.includes("into-now") ? "unrecorded" : "person";
  if (!stored?.placed || typeof stored.placed !== "object" || stored.placed[ref] === "unrecorded") return none;
  return typeof stored.placed[ref] === "string" && (stored.placed[ref] === "person" || Object.hasOwn(PLACER_WORDS, stored.placed[ref])) ? stored.placed[ref] : "unknown";
}

/** A resident's question's parked words: its cue's fixed words, lower case after "parked:". */
const residentParkedText = (p) => `parked: ${(p.cueWords ?? "Awaiting input").toLowerCase()}`;

/** How an item was closed, as a chip and the table say it (`ROADMAP_DONE_REASONS`). */
export const DONE_WORDS = Object.freeze({ completed: "done", merged: "merged", "not-planned": "closed: not planned", closed: "closed" });
const DAY_MS = 86_400_000;

/**
 * The timeline's rows: each item on Now, Next or Later with a forecast, as references, lanes and dates alone (what the
 * flow wrote and the forge's links), never a reason or any text, so the browser's chart and its fallback table are the
 * same facts for every role. `after` is what the item waits on: the flow's dependencies and the forge's blocked-by.
 */
export function roadmapTimelineRows(m, now) {
  const items = [];
  // An item parked or waiting for a person since a known day is drawn from that day, and takes no Now slot; so is one with its council,
  // whose run is parked too.
  const sinceOf = (st) => {
    const days = (st?.parked?.length > 0 ? st.parked : st?.council ?? []).map((p) => p.since).filter(Number.isFinite);
    return days.length > 0 ? Math.min(...days) : null;
  };
  for (const lane of ["now", "next", "later"]) for (const item of m.lanes[lane]) items.push({ ref: item.ref, lane, forecast: item.forecast, after: [...new Set([...item.dependsOn, ...item.blockers])], item, ...(Number.isFinite(sinceOf(item.status)) && { waitSince: sinceOf(item.status) }) });
  const bars = scheduleRoadmap(items, { now, slots: m.settings?.nowLimit });
  // Whom each parked item waits for, in the reader's words: what an item behind it says it is after.
  const whoOf = new Map(items.filter((i) => (i.item.status?.parked ?? []).length > 0).map((i) => {
    const p = i.item.status.parked[0];
    return [i.ref, p.by === "wait" ? waitWho(p, m.operator) : m.operator ? "you" : "a person"];
  }));
  const withCouncil = new Set(items.filter((i) => statusWordOf(i.item.status) === "council").map((i) => i.ref));
  return bars.map((bar, n) => {
    const item = items[n].item;
    const st = item.status;
    const first = st?.parked[0] ?? null;
    const waitingOn = bar.after.find((r) => whoOf.has(r)) ?? null;
    const councilOn = waitingOn === null ? bar.after.find((r) => withCouncil.has(r)) ?? null : null;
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
      // Or what it is after is with its council, which no person has to decide yet: "after web#520 (with its council)".
      ...(councilOn !== null && { afterCouncil: councilOn }),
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

/** A central list's row group on the fleet's timeline: `list:<id>` (no project id holds a colon, nor does a list id). */
const listGroupOf = (id) => `list:${id}`;

/**
 * The fleet timeline's central lists: each declared list a header row of its own, its items of Now, Next and Later drawn
 * as their projects' bars (the bar its project's row draws, the same dates and marks), in the list's order. An item no
 * project's row holds (not in its project's Now, Next or Later, or its project's roadmap is off or unread) has no bar,
 * and is named in the table. `bars` the projects' rows as drawn, each with its project; `read` the page's
 * `centralLists`. Each row's `list` names its list, which keeps its arrows to the list's own items
 * (`projects-timeline.mjs` draws them), and `where` says its project and its lane on the list.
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

/** The command that wrote an update (issue #1848), from a log row's writer or the last update; null for a flow. */
export const updateCommand = (w) => (typeof w?.command === "string" && ROADMAP_COMMAND_RE.test(w.command) ? w.command : null);

/** Who wrote a log row, as What changed says it (a central list's Lists tab says its own rows the same way). */
export const writerText = (row) => {
  const w = row?.writer;
  const run = (id) => (typeof id === "string" ? html`, run <a class="link code" href="${hrefOf("run", { id })}">${id}</a>` : null);
  if (w?.kind === "roadmap-job") return updateCommand(w) !== null ? html`the command <span class="code">${updateCommand(w)}</span>${run(w.jobId)}` : html`the flow${run(w.jobId)}`;
  if (w?.kind === "job") return html`a job${run(w.jobId)}`;
  if (w?.kind === "resident") return html`resident <span class="code">${typeof w.name === "string" ? w.name : "?"}</span>`;
  if (w?.kind === "person") return `${w.by ?? "a person"}`;
  if (w?.kind === "agent") return `agent ${w.by ?? ""}`.trim();
  return "unknown";
};
