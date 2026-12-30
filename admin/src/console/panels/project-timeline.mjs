/**
 * A project's Timeline as the WorkProjectTimelineCalm card draws it (issue #1792, the Roadmap tab with `?view=timeline`): what is done
 * when, and what holds it up? Its bars, its order and what waits for a person are Projects > Timeline's own (`projects-timeline.mjs`),
 * drawn from this project's roadmap alone and with every goal it is part of, so a task never reads otherwise on the two pages.
 *
 * WHAT IS DONE WHEN (`p-wptc-chart`): each goal at its day with its slack, then the tasks by title, those that need a person or lead to a
 * goal first. How a day is worked out stands behind the "?". YOUR ANSWER MOVES THIS (`p-wptc-you`): the task that holds up most, by what it
 * asks; nothing where nobody is waited on. THE REST OF IT (`p-wptc-rest`), a line each: the drawing with every arrow
 * (`p-wrm-timeline`, where an operator also drags a row), the same as a table (`p-wptc-table`), what was done in 14 days, one repository
 * alone, every project, and which tab opens first.
 *
 * WHO SEES WHAT. As the Roadmap tab: an operator reads titles, a goal's name and what a request asks. A viewer reads references, days, bars
 * and "a person". Every panel here is null while the page shows its lanes.
 */
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { hrefOf } from "../addresses.mjs";
import { goalDays, goalsOfProject, slackWords } from "../goal-part.mjs";
import { ROADMAP_DONE_DAYS, ROADMAP_ESTIMATE_DAYS } from "../roadmap-status.mjs";
import { list } from "./fleet-parts.mjs";
import { dayText, plural } from "./common.mjs";
import { wfCard } from "./frame.mjs";
import { DONE_FROM_WORDS, chartBody, chartOf, decideHref, doneList, doneWords, markFor, nameOf, nowWords, outsideTheseWeeks, timelineModel, waitsFoot, waitsOf } from "./projects-timeline.mjs";
import { DONE_WORDS, ROADMAP_LANE_LABELS, roadmapModel } from "./roadmap.mjs";
import { ROADMAP_PARTS, opensOn, repoFilter, roadmapItemHref, timelineSeg } from "./roadmap-tab.mjs";

/** The page's own words, exported for the ledger and the tests. */
export const PROJECT_TIMELINE_WORDS = Object.freeze({
  chart: "What is done when",
  tasks: "Tasks",
  how: "How a day is worked out",
  howSay: (now) => `pi gives a task its days once it planned it. A task without days gets ${ROADMAP_ESTIMATE_DAYS}, in the order of the roadmap, ${now} at a time. None of it is a promise.`,
  unreadable: "The roadmap could not be read, so what is done when is not known.",
  corrupt: "The roadmap that is kept here does not read, so what is done when is not known. No update writes over it: look at the worker's log and the roadmap's audit file.",
  goalsUnread: "The goals could not be read, so none is drawn.",
  none: "No roadmap kept yet",
  noneSay: "Its tasks appear here after the first update.",
  keep: "Keep a roadmap here",
  empty: "Nothing to do and nothing done",
  emptyNext: "Nothing is planned",
  emptyNextSay: "What was done stands under The rest of it.",
  emptySay: "No task stands on Now, Next or Later.",
  you: (n, you) => (n === 0 ? `What waits for ${you ? "you" : "a person"}` : `${you ? "Your" : "A person's"} answer moves ${n === 1 ? "this" : "these"}`),
  others: "What it waits for",
  drives: "each day it waits takes one from a goal",
  arrows: "What waits on what",
  table: "The same, as a table",
  repos: "One repository",
  every: "Every project",
  everySay: "the Timeline of Projects",
  first: "What opens first",
});
const W = PROJECT_TIMELINE_WORDS;
const { note } = ROADMAP_PARTS;
/** The most tasks the second card names. */
const YOU_ROWS = 3;

const models = new WeakMap();
/** This project's part of the model of every project's timeline, with the Roadmap tab's own (`m`); null where the page shows its lanes or there is none to draw. */
function modelOf(view) {
  if (models.has(view)) return models.get(view);
  const m = roadmapModel(view);
  const drawn = m.timeline && m.project !== null && !m.unreadable && m.roadmap !== null;
  const t = drawn ? timelineModel({ ...view, query: { project: m.id, ...(m.repo ? { repo: m.repo } : {}), ...(m.query.range ? { range: m.query.range } : {}) }, data: { ...view.data, roadmaps: { rows: [{ project: m.id, read: m.read }] }, centralLists: null } }) : null;
  const got = t === null || t.projects.length === 0 ? null : { t, m };
  models.set(view, got);
  return got;
}

/** What of the project's repositories the last read did not get whole, in a sentence; null where it did. */
function missingLine(m) {
  if (m.complete) return null;
  const missed = (m.facts?.repos ?? []).filter((r) => ["unread", "skipped", "no-reader"].includes(r.state) || r.cut === true).map((r) => m.short(r.member));
  return missed.length === 0 ? "The forge was not read whole, so what blocks a task may be missing." : `${missed.length <= 2 ? missed.join(" and ") : plural(missed.length, "repository", "repositories")} ${missed.length === 1 ? "was" : "were"} not read whole, so what blocks a task may be missing.`;
}

/** `p-wptc-chart`: the goals at their days with their slack, then the tasks as bars. */
export function projectTimelineChart(view) {
  const m = roadmapModel(view);
  if (!m.timeline || m.project === null) return null;
  if (m.unreadable) return wfCard({ title: W.chart, body: note(W.unreadable) });
  if (m.read?.current?.corrupt) return wfCard({ title: W.chart, body: note(W.corrupt) });
  const got = modelOf(view);
  const goals = goalsOfProject(view.data?.goals ?? null, m.id).length > 0;
  if (got === null) return wfCard({ title: W.chart, body: html`${ui.empty({ status: "idle", icon: "flag", title: W.none, body: W.noneSay })}${m.act && (m.settings === null || m.settings.mode === "off" || m.trigger === null) ? html`<div class="tk__acts">${ui.btn({ label: W.keep, href: "#p-wrm-keep", icon: "flag" })}</div>` : null}` });
  const { t } = got;
  const c = chartOf(t);
  const everyRepo = hrefOf("project-roadmap", { id: m.id, ...(m.query.view ? { view: m.query.view } : {}), ...(m.query.range ? { range: m.query.range } : {}) });
  const top = html`${m.repo === null ? null : html`<p class="wf-sys__l">Only ${m.short(m.repo)}. <a class="link" href="${everyRepo}">Every repository</a></p>`}${[missingLine(m), view.data?.goals?.unreadable ? W.goalsUnread : null].filter(Boolean).map(note)}`;
  const body = chartBody(t, c, { goalSaid: (g) => (t.operator && g.name !== null ? `${goalDays(g, t.now)}, ${slackWords(g)}` : slackWords(g)), headOf: () => W.tasks, moreOf: () => "#p-wptc-table" });
  const nowLimit = Number.isSafeInteger(m.settings?.nowLimit) ? m.settings.nowLimit : 2;
  return wfCard({
    title: W.chart,
    help: { what: W.how, body: W.howSay(nowLimit), docs: "docs/roadmaps.md#the-timeline" },
    end: timelineSeg(m, { goals }),
    body: html`${top}${body ?? (c.all.length > 0 ? outsideTheseWeeks(t, c) : t.done.length + doneWords(t).length > 0 ? ui.empty({ status: "idle", icon: "done", title: W.emptyNext, body: W.emptyNextSay }) : ui.empty({ status: "idle", icon: "done", title: W.empty, body: W.emptySay }))}`,
  });
}

/** What the button of a waiting task does, by what it waits for. */
const actOf = (p) => (p.by === "approval" ? "Decide" : p.by === "wait" || p.todo === true ? "Open" : "Answer");

/** `p-wptc-you`: what waits for a person, the one that holds up most first; nothing where nobody is waited on and all of it was read. */
export function projectTimelineYou(view) {
  const got = modelOf(view);
  if (got === null) return null;
  const { t } = got;
  const waits = waitsOf(t, view);
  const rows = waits.rows.slice(0, YOU_ROWS).map(({ r, p, request, asked, waits: said, holds, days, drives }) => {
    const small = [asked === null ? said : null, `${holds}${days > 0 ? `, for ${plural(days, "day")}` : ""}`, drives ? W.drives : null].filter(Boolean).join(", ");
    return { mark: markFor(t, p, request), title: asked === null ? nameOf(t, r.ref) : html`${nameOf(t, r.ref)}: ${asked}`, small, href: t.operator ? null : decideHref(r, p), button: t.operator ? ui.btn({ kind: "sm", label: actOf(p), href: decideHref(r, p) }) : null };
  });
  const foot = waitsFoot(t, view, { ...waits, shown: rows.length });
  if (rows.length === 0 && foot.length === 0) return null;
  // Where one waits for somebody outside, no answer here moves it, and the title says no more than what holds for each.
  const outside = waits.rows.some(({ p }) => p.by === "wait");
  return wfCard({ title: outside ? W.others : W.you(waits.rows.length, t.operator), body: html`${rows.length === 0 ? null : ui.lineList(rows, { say: true })}${foot}` });
}

/** `p-wptc-rest`: every other way to look at it, a line each. */
export function projectTimelineRest(view) {
  const got = modelOf(view);
  if (got === null) return null;
  const { t, m } = got;
  const waiting = t.rows.filter((r) => r.edges.length > 0).length;
  const done = t.done;
  const notes = doneWords(t);
  const { first, press } = opensOn(m);
  const count = t.rows.length + done.length;
  return wfCard({
    title: ui.REST_TITLE,
    body: ui.ways([
      count === 0 ? null : { icon: "chain", title: W.arrows, small: waiting === 0 ? "no task waits for another" : `${plural(waiting, "task")} ${waiting === 1 ? "waits" : "wait"} for another`, href: "#p-wrm-timeline" },
      count === 0 ? null : { icon: "audit", title: W.table, small: plural(count, "task"), href: "#p-wptc-table" },
      done.length === 0 && notes.length === 0 ? null : { icon: "done", title: `Done in ${ROADMAP_DONE_DAYS} days`, small: done.length === 0 ? "not all of it was read" : `${nameOf(t, done[0].ref)}${done.length > 1 ? `, ${notes.length > 0 ? "at least " : ""}${done.length - 1} more` : ""}`, id: "wptc-done", body: html`${done.length === 0 ? null : doneList(t, done)}${notes.map(note)}` },
      m.members.length < 2 ? null : { icon: "folder", title: W.repos, small: m.repo === null ? m.members.map((member) => m.short(member)).slice(0, 3).join(", ") + (m.members.length > 3 ? `, ${m.members.length - 3} more` : "") : `only ${m.short(m.repo)} now`, id: "wptc-repos", body: repoFilter(m) },
      { icon: "layers", title: W.every, small: W.everySay, href: hrefOf("projects-timeline") },
      { icon: "flag", title: W.first, small: `now it opens on ${first}`, ...(press === null ? {} : { id: "wptc-first", body: press }) },
    ]),
  });
}

/** `p-wptc-table`: the same facts as the chart, for a reader who can't use a drawing. */
export function projectTimelineTable(view) {
  const got = modelOf(view);
  if (got === null) return null;
  const { t, m } = got;
  const day = (ms) => dayText(ms, t.now);
  const task = (ref) => html`<a class="link" href="${roadmapItemHref(m.id, ref)}" title="${ref}">${nameOf(t, ref)}</a>`;
  const personOf = (r) => (r.status !== "parked" ? null : r.parkedBy === "wait" ? r.parkedWho : t.operator ? "you" : "a person");
  // What waits for it, also where the page shows one repository and the other task is in another.
  const planned = new Set(["now", "next", "later"].flatMap((l) => list(m.roadmap?.lanes?.[l]))), facts = new Map(list(m.facts?.items).map((i) => [i.ref, i]));
  const beyond = m.repo === null ? [] : [...planned].map((ref) => ({ ref, on: [...list(m.roadmap?.dependsOn?.[ref]), ...list(facts.get(ref)?.blockedBy)] }));
  const holds = (ref) => [...new Set([...t.rows.filter((o) => o.edges.includes(ref)).map((o) => o.ref), ...beyond.filter((o) => o.ref !== ref && o.on.includes(ref)).map((o) => o.ref)])];
  const lane = (r) => `${ROADMAP_LANE_LABELS[r.lane] ?? "no lane"}${r.pinned ? ", pinned" : ""}`;
  return wfCard({
    title: W.table,
    body: ui.tbl({
      label: W.table,
      stack: true,
      heads: ["Task", "Lane", "Now", "From", "Until", "Waits for", "Holds up"],
      rows: [
        ...t.rows.map((r) => [task(r.ref), lane(r), r.closed ? "closed on the forge" : nowWords(r), r.waiting ? `${day(Number.isFinite(r.since) ? r.since : r.start)} (${r.status === "council" ? "asked" : "waiting since"})` : day(r.start), `${day(r.end)}${r.estimated ? " (estimated)" : ""}`, [personOf(r), ...r.edges.map((ref) => nameOf(t, ref))].filter(Boolean).join(", ") || "-", holds(r.ref).map((ref) => nameOf(t, ref)).join(", ") || "-"]),
        ...t.done.map((d) => [task(d.ref), `Done (${ROADMAP_DONE_DAYS} days)`, DONE_WORDS[d.reason] ?? "closed", `${day(d.began)}${DONE_FROM_WORDS[d.from] ? ` (${DONE_FROM_WORDS[d.from]})` : ""}`, day(d.end), "-", "-"]),
      ],
      empty: W.emptySay,
    }),
  });
}

