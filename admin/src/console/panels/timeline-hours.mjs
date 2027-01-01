/**
 * Home > Timeline (issue #1721, the WorkRunTimelineCalm card): what ran, what runs, and what is next.
 *
 *   p-wrtc-chart  the hours, a line for each run with its task's title on it (`../hours.mjs`), a project or a machine each;
 *   p-wrtc-one    the bar a person picked: what it is, its steps, and the way to its task and its run; empty where none is picked;
 *   p-wrtc-wait   why the next ones wait, in the worker's own reasons (`../wait-words.mjs`); empty where nothing is in line;
 *   p-wrtc-rest   one project alone, a time of a person's own (the browser of every run that is kept, with all its controls), and each run on a
 *                 line of its own.
 *
 * The chart is drawn by the server, so it works with no script. It opens nothing it cannot open again from its address: the length, the
 * grouping, the project, the time and the picked bar are all in the query.
 *
 * WHO READS WHAT. A title is an operator's; everyone else reads the task's number, as on every page. What an agent's copy leaves out of
 * the snapshot is left out here, for it is drawn from that copy.
 */
import { memberRepo } from "@edgehero/pi-dispatch/roadmap-items";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { shortRef } from "../../words.mjs";
import { workItemOfRun } from "../../work-view.mjs";
import { exactTimeHtml, waitHtml } from "../when.mjs";
import { HOURS_ZOOMS, HOURS_ZOOM_WORDS, hoursHtml, hoursKey, hoursModel } from "../hours.mjs";
import { TIMELINE_DEFAULTS, TIMELINE_ROWS, timelineLegend, timelineModel } from "../timeline.mjs";
import { timelineSeed } from "../timeline-data.mjs";
import { libraryTimelineHtml } from "../timeline-view.mjs";
import { historyFrame } from "../history-view.mjs";
import { RUN_ID_RE, count, durText, unaskedQueuesText, waitingFloor, waitingOf } from "./common.mjs";
import { UNREAD, activeUnread, hostsOf, hrefTo, overviewPanel, projectId, projectsByJob, runHref } from "./overview.mjs";
import { partsHtml, waitWhy } from "../wait-words.mjs";
import { rejectionWent, verdictOf } from "../review-part.mjs";
import { note, operatorOf } from "./fleet-parts.mjs";
import { wfCard } from "./automation-page.mjs";
import { ptagOf, progressOf, stepLead, taskStepOf, titleOf } from "./tasks.mjs";

export const HOURS_WORDS = Object.freeze({
  chart: "What ran, what runs, and what is next",
  past: "What ran",
  wait: "Why the next ones wait",
  quiet: "Nothing ran in these hours, and nothing is in line.",
  quietPast: "Nothing ran in these hours.",
  capped: "More is kept than could be read at once, so runs of any of these days may be missing here. A time of your own shows them all.",
  partial: "A machine did not answer, or some runs could not be read, so runs may be missing here.",
  unread: "The older runs could not be read, so only the last day is drawn.",
  unreadPast: "These runs could not be read. The next refresh tries again.",
  parked: "What waits for a person could not be read, so it may be missing.",
  titles: "The titles could not be read, so each bar shows its reference.",
  gone: "That run is not in these hours.",
  ownNoScript: "This needs JavaScript. Earlier and Later above go back in time without it.",
});
/** How many jobs in line say why they wait here; In line has them all. */
export const HOURS_WAITS_MAX = 4;
export const HOURS_PICK_ANCHOR = "p-wrtc-one";
export const HOURS_OWN_ANCHOR = "hr-own";

const DEFAULTS = Object.freeze({ rows: TIMELINE_DEFAULTS.rows, zoom: TIMELINE_DEFAULTS.zoom });

/** The page's query, each value one the chart takes. */
export function hoursQuery(view) {
  const q = view?.query ?? {};
  return {
    rows: TIMELINE_ROWS.includes(q.rows) ? q.rows : DEFAULTS.rows,
    zoom: typeof q.zoom === "string" && Object.hasOwn(HOURS_ZOOMS, q.zoom) ? q.zoom : DEFAULTS.zoom,
    project: projectId(q.project),
    anchor: Number.isSafeInteger(q.anchor) ? q.anchor : null,
    run: RUN_ID_RE.test(String(q.run ?? "")) ? q.run : null,
    // One project's alone: a line for each run of every project is the list of runs.
    every: q.every === true && projectId(q.project) !== null,
  };
}
/** The page's address with some of its query changed; what is as it is by itself is left out, and so is a picked bar the change may not hold. */
const hoursHref = (view, q, over) => {
  const next = { ...q, run: null, ...over };
  return hrefTo(view, "timeline", { rows: next.rows === DEFAULTS.rows ? null : next.rows, zoom: next.zoom === DEFAULTS.zoom ? null : next.zoom, project: next.project, anchor: next.anchor, every: next.every ? "1" : null, run: next.run });
};

/** The window a query asks for, `{ start, end }`, and whether the snapshot's last day holds it. */
export function hoursWindow(q, now) {
  const zoom = Object.hasOwn(HOURS_ZOOMS, q?.zoom ?? "") ? q.zoom : DEFAULTS.zoom, z = HOURS_ZOOMS[zoom], at = Number.isSafeInteger(q?.anchor) ? q.anchor : now;
  const start = at - z.pastMs, end = Math.min(at + z.futureMs, now);
  return { start, end, held: start >= now - 86_400_000 };
}

/** Each job's task by its reference, from the rows that name it. A run from the retained history has no forge of its own: its project's member does. */
function refsOf(s, older) {
  const refs = new Map(), forges = new Map();
  for (const p of Array.isArray(s?.projects?.projects) ? s.projects.projects : []) for (const m of Array.isArray(p?.members) ? p.members : []) { const r = memberRepo(m); if (r !== null) forges.set(r.repo.toLowerCase(), r.kind); }
  const add = (id, item) => { if (typeof id === "string" && typeof item === "string" && !refs.has(id)) refs.set(id, item); };
  const rows = [s?.active, s?.waiting?.rows, s?.parked, s?.runsDay?.runs].flatMap((list) => (Array.isArray(list) ? list : []));
  for (const r of rows) add(r?.jobId, typeof r?.item === "string" ? r.item : workItemOfRun(r));
  // Nor does a review after the checks (issue #1884): it works on no item, and what it looked at is its project's.
  for (const r of [...rows.filter((row) => row?.review === true), ...older]) {
    const target = typeof r.target === "string" ? r.target : r.reviewed;
    const kind = typeof target !== "string" ? null : forges.get(target.replace(/[#!][0-9]+$/, "").toLowerCase()) ?? (target.startsWith("local:") ? "local" : null);
    if (kind !== null) add(r.jobId, workItemOfRun({ kind, target }));
  }
  return refs;
}
const olderOf = (data) => (Array.isArray(data?.hoursWindow?.runs) ? data.hoursWindow.runs : []);

/** The tasks a window names, for the one read of their titles (`pages.mjs`). */
export const hoursItems = (data) => [...new Set(refsOf(data?.snapshot, olderOf(data)).values())];

/** The item a picked review looked at, as the work record's read takes it (`{ kind, target }`), or null: no review was picked, or nothing says of what. */
export function hoursReviewed(data, id) {
  const s = data?.snapshot, older = olderOf(data);
  if (![s?.active, s?.runsDay?.runs, older].some((list) => Array.isArray(list) && list.some((r) => r?.jobId === id && r.review === true))) return null;
  const ref = refsOf(s, older).get(id) ?? null, at = ref === null ? -1 : ref.indexOf(":");
  return at < 0 || ref.startsWith("local:") ? null : { kind: ref.slice(0, at), target: ref.slice(at + 1) };
}

const drawn = new WeakMap();
/** What the page's four panels are drawn from, worked out once for a view. */
function hoursOf(view) {
  if (drawn.has(view)) return drawn.get(view);
  const s = view.data.snapshot, q = hoursQuery(view), now = view.now, older = olderOf(view.data), at = hoursWindow(q, now);
  const day = Array.isArray(s.runsDay?.runs) ? s.runsDay.runs : [];
  // The last day as the snapshot has it, which is newer, and before it what the window's own read found.
  const seen = new Set(day.map((r) => r?.jobId));
  const runs = [...day, ...older.filter((r) => !seen.has(r.jobId))];
  // A parked run's project is its record's (the parked list carries none), as Needs you reads it.
  const projects = projectsByJob(s);
  const parked = (Array.isArray(s.parked) ? s.parked : []).map((p) => ({ ...p, project: projectId(p?.project) ?? projects.get(p?.jobId) ?? null }));
  const active = Array.isArray(s.active) ? s.active : [], refs = refsOf(s, older);
  const nameOf = (item) => {
    const ref = refs.get(item.jobId) ?? null;
    if (ref !== null) return titleOf(view, ref) ?? shortRef(ref);
    return item.scheduled?.scheduler ?? ui.schedulerRunOf(item.jobId)?.scheduler ?? item.target ?? item.jobId;
  };
  const model = hoursModel({ now, anchor: q.anchor, zoom: q.zoom, rows: q.rows, project: q.project, every: q.every, runs, active, hostJobs: hostsOf(s), waiting: s.waiting ?? null, parked, nameOf });
  const out = { s, q, now, at, model, refs, nameOf, parked, active };
  drawn.set(view, out);
  return out;
}

const KIND_SAID = Object.freeze({ run: "at work", parked: "waits for a person", wait: "in line", held: "over, and still holds a slot" });
/** A bar's whole sentence, for a screen reader and on hover. Its times are UTC: words in a drawing are not said again in the reader's zone. */
function saidOf(item, named) {
  const name = item.review !== true ? named : named === item.jobId ? `${named}, a review` : `a review of ${named}`;
  const at = (ms) => new Date(ms).toISOString().slice(0, 16).replace("T", " ");
  const word = KIND_SAID[item.kind] ?? item.word;
  if (item.kind === "wait") return `${name}: ${word}`;
  if (item.kind === "run" || item.kind === "held") return `${name}: ${word}${item.host === null ? "" : ` on ${item.host}`} since ${at(item.startAt)} UTC`;
  if (item.kind === "parked") return `${name}: ${item.recorded ? item.word : word} since ${at(item.endAt)} UTC`;
  return `${name}: ${word}, ${at(item.startAt)} to ${at(item.endAt).slice(11)} UTC`;
}

/** What could not be read, a sentence each: a failed read is said, and never drawn as nothing. */
function notesOf(view, { s, q, at, model }) {
  const dayRead = Array.isArray(s.runsDay?.runs), w = waitingOf(s), older = view.data.hoursWindow ?? null;
  const live = model.current;
  const said = [
    dayRead ? null : UNREAD.runs,
    live && w === null ? UNREAD.waiting : live ? waitingFloor(w)?.text ?? null : null,
    live && activeUnread(s) ? unaskedQueuesText(s) ?? UNREAD.activeTimeline : null,
    live && s.parkedUnreachable ? HOURS_WORDS.parked : null,
    operatorOf(view) && view.data.workTitles?.unreachable === true ? HOURS_WORDS.titles : null,
    dayRead && s.runsDay.partial === true ? UNREAD.runsPartial : null,
    at.held && dayRead && s.runsDay.floor ? UNREAD.runsFloor : null,
    at.held ? null : older === null || older.unread ? (live ? HOURS_WORDS.unread : HOURS_WORDS.unreadPast) : older.capped ? HOURS_WORDS.capped : older.partial ? HOURS_WORDS.partial : null,
  ].filter((x) => x !== null);
  const quiet = said.length === 0 && model.rows.length === 0;
  return quiet ? [q.project !== null ? `Nothing of ${q.project} ${live ? "ran in these hours or is in line" : "ran in these hours"}.` : live ? HOURS_WORDS.quiet : HOURS_WORDS.quietPast] : said;
}

const rowsSeg = (view, q) => ui.seg(TIMELINE_ROWS.map((r) => ({ label: r === "host" ? "Machine" : "Project", href: hoursHref(view, q, { rows: r }), on: q.rows === r })), { label: "A line for each" });
const zoomSeg = (view, q) => ui.seg(Object.keys(HOURS_ZOOMS).map((z) => ({ label: HOURS_ZOOM_WORDS[z], href: hoursHref(view, q, { zoom: z }), on: q.zoom === z })), { label: "How long" });
/** Earlier and Later go by half of what the chart shows of the past, so what stood at the edge is still there. */
function stepBtns(view, { q, now }) {
  const z = HOURS_ZOOMS[q.zoom], by = z.pastMs / 2, at = q.anchor ?? now;
  const later = at + by >= now ? null : at + by;
  const btn = (label, href, on = true) => (on ? ui.btn({ href, label, kind: ["sm", "ghost"] }) : html`<span class="btn btn--sm btn--ghost" aria-disabled="true">${label}</span>`);
  return html`<span>${btn("Earlier", hoursHref(view, q, { anchor: Math.max(z.pastMs, Math.round(at - by)) }))}${q.anchor === null ? html`<span class="btn btn--sm" aria-current="true">Now</span>` : ui.btn({ href: hoursHref(view, q, { anchor: null }), label: "Now", kind: ["sm"] })}${btn("Later", hoursHref(view, q, { anchor: later }), q.anchor !== null)}</span>`;
}

export const hoursChart = overviewPanel(HOURS_WORDS.chart, (s, view) => {
  if (!Number.isFinite(view.now)) return html``;
  const all = hoursOf(view), { q, model } = all;
  const listHref = hrefTo(view, "runs", q.project ? { project: q.project } : null);
  const kept = [q.project === null ? null : html`${ui.ptag(q.project)} alone`, q.every ? "each run on its own line" : null].filter((x) => x !== null);
  const only = kept.length === 0 ? null : html`<p class="wf-say">${kept.map((k, i) => html`${i > 0 ? ", " : null}${k}`)}. <a class="link" href="${hoursHref(view, q, { project: null, every: false })}">Every project</a></p>`;
  const chart = hoursHtml(model, {
    hrefOf: (item) => (RUN_ID_RE.test(item.jobId) ? `${hoursHref(view, q, { run: item.jobId })}#${HOURS_PICK_ANCHOR}` : null),
    saidOf, picked: q.run,
    rowHref: (row) => (row.tag === "project" ? hrefTo(view, "project-home", { id: row.key }) : row.tag === "host" ? hrefTo(view, "host", { name: row.key }) : null),
    moreHref: (row) => (row.tag === "project" ? (q.every ? hrefTo(view, "runs", { project: row.key }) : hoursHref(view, q, { project: row.key, every: true })) : row.tag === "host" ? hrefTo(view, "runs", { host: row.key }) : null),
  });
  const more = model.rowsMore > 0 ? note(`${model.rowsMore} more ${q.rows === "host" ? (model.rowsMore === 1 ? "machine" : "machines") : model.rowsMore === 1 ? "project" : "projects"} had runs in these hours. One project alone shows any project.`) : null;
  return wfCard({
    title: model.current ? HOURS_WORDS.chart : HOURS_WORDS.past,
    sub: q.anchor === null ? null : html`${exactTimeHtml(model.start)} to ${exactTimeHtml(model.end)}`,
    end: listHref === null ? null : html`<a class="link" href="${listHref}">Runs as a list</a>`,
    body: html`<div class="hrl-c">${rowsSeg(view, q)}${zoomSeg(view, q)}${stepBtns(view, all)}</div>${only}${chart}${notesOf(view, all).map((text) => note(text))}${more}${chart === null ? null : html`${hoursKey(model, { you: view.role === "operator" ? "needs you" : "needs a person" })}<p class="wf-sys__l" data-axis-zone>The hours under a chart are UTC.</p>`}`,
  });
});

/** The steps of a run at work as the page says a step anywhere: the ones its skill declares, for everyone; the phases pi named, an operator's. */
const STEP_AS = Object.freeze({ done: "done", now: "now", next: "to" });
function stepsOf(view, item) {
  const step = taskStepOf(progressOf(view, item.jobId), view.role === "operator");
  if (step === null) return null;
  if (!Array.isArray(step.list)) return stepLead(step) === null ? null : html`<p class="wf-say"><span>${stepLead(step)}</span></p>`;
  return ui.stepRow(step.list.map((x) => ({ state: STEP_AS[x.state] ?? "to", title: x.name })));
}
/**
 * What a picked review found, one sentence from its pull request's work record (`data.hoursWork`): its verdict, how many things it asked for and
 * what came of them, never what they were. Null while nothing says it. Every role reads it, as on the run's own page.
 */
export function reviewSaid(read, runId) {
  const record = read?.record ?? null, v = record === null ? null : verdictOf(record, { runId });
  if (v === null) return null;
  if (v.verdict === "approve") return "It approved the change.";
  if (v.verdict !== "reject") return "It gave no verdict.";
  const n = Number.isSafeInteger(v.count) ? v.count : 0, tests = Number.isSafeInteger(v.yours) ? v.yours : 0;
  if (n === 0) return tests > 0 ? `It left ${tests} ${tests === 1 ? "test" : "tests"} for a person.` : "It rejected the change.";
  const verdicts = record.verdicts, next = verdicts.slice(verdicts.indexOf(v) + 1).find((other) => other?.head !== v.head) ?? null;
  const them = n === 1 ? "it" : "them";
  // The commit it looked at next came from another run: pi did it. From the same run: somebody did.
  const byPi = typeof v.of === "string" && typeof next?.of === "string" && next.of !== v.of;
  const then = next?.verdict === "approve" ? (byPi ? `, and pi made ${them}` : n === 1 ? ", and it was made since" : ", and they were made since") : next !== null ? (byPi ? ", and pi changed it since" : ", and it was changed since") : rejectionWent(record.followUps)?.word === "back" ? `, and pi works on ${them}` : "";
  return `It asked for ${count(n)} ${n === 1 ? "change" : "changes"}${then}.`;
}
export const hoursOne = overviewPanel("The bar you picked", (s, view) => {
  const { q, model, refs, nameOf, now } = hoursOf(view);
  if (q.run === null) return html``;
  const item = model.items.find((i) => i.jobId === q.run) ?? null, open = runHref(view, q.run, item !== null && !["run", "held", "wait"].includes(item.kind) && item.host !== view.data.snapshot?.doctorSelf ? item.host : null);
  const runBtn = open === null ? null : ui.btn({ href: open, label: "Open run", kind: ["sm", ...(item === null ? [] : ["ghost"])] });
  if (item === null) return wfCard({ title: "The bar you picked", body: html`<p class="wf-say"><span>${HOURS_WORDS.gone}</span></p><div class="tk__acts">${runBtn}</div>` });
  const ref = refs.get(item.jobId) ?? null, task = ref === null ? null : hrefTo(view, "task", { item: ref });
  const on = item.host === null ? null : `, on ${item.host}`;
  const row = item.kind === "wait" ? (waitingOf(s)?.rows ?? []).find((r) => r?.jobId === item.jobId) ?? null : null;
  const words = item.kind === "run" ? html`at work for ${waitHtml(item.startAt, now)}${on}`
    : item.kind === "wait" ? html`in line${row === null ? null : html`: ${waitSaid(row, nameOf, refs)}`}`
      : item.kind === "parked" ? html`${item.recorded ? item.word : "waits for a person"} since ${exactTimeHtml(item.endAt)}`
        : item.kind === "held" ? html`over, and still holds a slot${on}`
          : html`${item.word}, after ${durText(item.endAt - item.startAt)}${on}, ${exactTimeHtml(item.endAt)}`;
  const found = item.review === true ? reviewSaid(view.data.hoursWork, item.jobId) : null;
  return wfCard({
    title: item.review === true ? `Review of ${nameOf(item)}` : nameOf(item), sub: item.review === true ? "a review you picked" : "the bar you picked",
    end: html`<a class="link" href="${hoursHref(view, q, { run: null })}">Close</a>`,
    body: html`<p class="ask1__w">${item.project === null ? null : ptagOf(item.project, s)}<span>${words}</span></p>${item.kind === "run" ? stepsOf(view, item) : null}${found === null ? null : html`<p class="pg-say">${found}</p>`}<div class="tk__acts">${task === null ? null : ui.btn({ href: task, label: "Open the task", kind: ["sm"], icon: "chev-r" })}${found === null || open === null ? null : ui.btn({ href: `${open}#p-wr-review`, label: "Open the review", kind: ["sm", "ghost"] })}${runBtn}</div>`,
  });
}, { quiet: true });

/** Why a job waits, in the worker's words, with the run it waits for by its task's title where that is known. */
function waitSaid(row, nameOf, refs) {
  const parts = waitWhy(row);
  if (parts === null) return null;
  if (!RUN_ID_RE.test(String(row.holder ?? "")) || !refs.has(row.holder)) return partsHtml(parts);
  // The worker's sentence names a run by its id, on its own or inside its words.
  const name = nameOf({ jobId: row.holder });
  return partsHtml(parts.map((part) => (part.code === row.holder ? { t: name } : typeof part.t === "string" ? { t: part.t.replace(row.holder, () => name) } : part)));
}
const WAIT_ICONS = Object.freeze({ due: "attention", slot: "fleet", run: "chain", retry: "rerun", pause: "pause", paused: "pause", check: "clock", ready: "fleet" });
export const hoursWait = overviewPanel(HOURS_WORDS.wait, (s, view) => {
  const { q, model, nameOf, refs } = hoursOf(view);
  const next = model.items.filter((i) => i.kind === "wait").sort((a, b) => a.startAt - b.startAt || (a.jobId < b.jobId ? -1 : 1));
  if (next.length === 0) return html``;
  const rows = new Map((waitingOf(s)?.rows ?? []).map((r) => [r?.jobId, r]));
  const line = hrefTo(view, "jobs");
  return wfCard({
    title: HOURS_WORDS.wait,
    end: next.length <= HOURS_WAITS_MAX || line === null ? null : html`<a class="link" href="${line}">All ${next.length} in line</a>`,
    body: ui.lineList(next.slice(0, HOURS_WAITS_MAX).map((i) => ({ mark: WAIT_ICONS[i.bucket] ?? "hourglass", title: nameOf(i), small: waitSaid(rows.get(i.jobId) ?? null, nameOf, refs), href: RUN_ID_RE.test(i.jobId) ? `${hoursHref(view, q, { run: i.jobId })}#${HOURS_PICK_ANCHOR}` : null })), { say: true }),
  });
}, { quiet: true });

/** The browser of every run that is kept, as it was the page (issue #737): the script makes it one a person drags and zooms once it is opened. */
function ownBody(view, { s, q, now, parked, active }) {
  const zoom = q.zoom === "7d" ? "24h" : q.zoom;
  const model = timelineModel({ now, anchor: q.anchor ?? now, zoom, rows: q.rows, project: q.project, runs: s.runsDay ?? [], active, hostJobs: hostsOf(s), waiting: s.waiting ?? null, parked });
  const seed = { now, start: model.start, end: model.end, project: q.project, rows: model.by, notes: [], items: timelineSeed({ now, start: model.start, runs: s.runsDay ?? [], active, hostJobs: hostsOf(s), waiting: s.waiting, parked }) };
  if (seed.items.length === 2000) seed.notes = ["The live snapshot reached its 2,000-run limit. Retained history loads separately."];
  return html`${libraryTimelineHtml(seed)}<div data-timeline-fallback>${historyFrame({ model, query: { ...q, zoom }, runHref: (id) => runHref(view, id), note: q.anchor === null ? null : "Reading this window from retained history…" })}${timelineLegend()}<noscript><p class="wf-say">${HOURS_WORDS.ownNoScript}</p></noscript></div>`;
}
export const hoursRest = overviewPanel(ui.REST_TITLE, (s, view) => {
  if (!Number.isFinite(view.now)) return html``;
  const all = hoursOf(view), { q, model } = all;
  const by = [...model.counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  const chip = (href, on, inner) => html`<a href="${href}"${on ? html` aria-current="page"` : null}>${inner}</a>`;
  const chips = html`<div class="projseg" role="group" aria-label="Project">${chip(hoursHref(view, q, { project: null }), q.project === null, html`All<b>${count(model.total)}</b>`)}${by.map(([id, n]) => chip(hoursHref(view, q, { project: id }), q.project === id, html`${ui.ptag(id)}<b>${count(n)}</b>`))}</div>`;
  const runs = (n) => `${count(n)} ${n === 1 ? "run" : "runs"}`;
  return wfCard({ title: ui.REST_TITLE, body: ui.ways([
    by.length === 0 ? null : { icon: "folder", id: "hr-project", title: "One project alone", small: q.project !== null ? `${q.project} now` : `${by[0][0]} has ${count(by[0][1])} of the ${runs(model.total)}`, body: chips },
    { icon: "clock", id: HOURS_OWN_ANCHOR, title: "A time of your own", small: "zoom, or from and until", body: ownBody(view, all) },
    q.every ? { icon: "layers", title: "Runs together on a line again", href: hoursHref(view, q, { every: false }) } : by.length === 0 ? null : { icon: "layers", title: "Each run on its own line", small: `for a full project, ${q.project ?? by[0][0]} now`, href: hoursHref(view, q, { project: q.project ?? by[0][0], every: true }) },
  ]) });
}, { quiet: true });
export const HOURS_PANELS = Object.freeze([["p-wrtc-chart", hoursChart], ["p-wrtc-one", hoursOne], ["p-wrtc-wait", hoursWait], ["p-wrtc-rest", hoursRest]]);
