/**
 * A project's Roadmap by goal, as the WorkRoadmapCalm card draws it (issue #1674, `/projects/<id>/roadmap`): a row for each goal this project works on, the one that ends first on top,
 * with what is for it in Now, Next and Later, and a last row for what has no goal; the move pi suggests; what changed today; and a line for each other part of the page.
 *
 * THE OTHER PARTS are drawn by the files they were in (`roadmap-tab.mjs`, `goal-decisions.mjs`) under the ids they had, and stand on the page only while its address names one: a line of
 * The rest of it opens it, and so does every link and bookmark from before, with or without a script. The timeline has a tab of its own.
 *
 * WHICH GOAL AN ITEM IS FOR is the goals' own (`data.goals`, goals-service.mjs), and nothing here works one out. Where nobody gave a task of this project a goal yet, a goal counts
 * everything in Now and Next (`goalsNow`): one such goal has them in its row and says why, and with several they stand in the last row.
 *
 * WHO SEES WHAT. A viewer reads the rows with their day and slack and each item by its reference: never a goal's name, a title or a move (REQ-CONSOLE-SECURITY).
 */
import { councilFlagged } from "../../council-view.mjs";
import { hrefOf } from "../addresses.mjs";
import { goalsOfProject, newGoalHref } from "../goal-part.mjs";
import { effectsHtml } from "../goal-moves.mjs";
import { dayLine, isLate } from "../goals-draw.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { clockHtml, plural } from "./common.mjs";
import { decisionsOpenOf, roadmapDecisions } from "./goal-decisions.mjs";
import { roadmapPlans } from "./goal.mjs";
import { ROADMAP_LANE_LABELS, roadmapModel } from "./roadmap.mjs";
import {
  ROADMAP_KEEP_MODES, ROADMAP_PARTS, addHtml, changeLines, itemHtml, itemMarkHtml, laneList, movedWords, repoFilter, roadmapChangedTab, roadmapKeep, roadmapPlanTab, roadmapTimelineTab,
  roadmapWaitingTab, statesHtml, workOf,
} from "./roadmap-tab.mjs";

const { card, note } = ROADMAP_PARTS;
export const ROADMAP_GOALS_WORDS = Object.freeze({
  road: "The roadmap by goal", none: "No goal", tip: "pi suggests", changed: "Changed today", all: "All, with Undo", rest: "The rest of it", more: "Beside the lanes",
  still: "Nothing moved today.", idle: "Nothing of it is in Now.",
  noGoals: "Nothing here says yet what it is for. A goal shows what is on time and what a move does to it.",
  counts: "No task here has a goal of its own yet, so all of Now and Next counts for this one.",
  countsAll: "No task here has a goal of its own yet, so each goal of this project counts all of Now and Next.",
  countsFor: (name) => `No task here has a goal of its own yet, so all of Now and Next counts for ${name}.`,
  unread: "The goals could not be read just now, so the items stand without them.",
  timeline: "The timeline has a tab of its own.",
  kept: Object.freeze({ off: "nothing is kept by itself", advise: "each update is a proposal", keep: "pi orders Next and Later", drive: "pi orders it, and says what it would start" }),
});
const W = ROADMAP_GOALS_WORDS;
const LANES = Object.freeze(["now", "next", "later"]);
/** The most goals the page draws, and items of one goal in one lane; the rest are behind a link. */
export const ROWS_DRAWN = 8;
export const CELL_DRAWN = 6;
const CHANGED_DRAWN = 4;
const over = (g) => g.ended !== undefined || g.state === "reached";
const link = (href, words) => html`<a class="link" href="${href}">${words}</a>`;
const goalHref = (g) => hrefOf("goal", { id: g.id });
const goalName = (m, g) => (m.operator && g.name !== null ? g.name : "A goal");

/**
 * The rows: `{ rows: [{ g, items: { now, next, later }, note, foreign }], more, none, unread, goals }`. `g` null for the last. `foreign` the project a goal of another one names first.
 */
export function roadRows(view) {
  const m = roadmapModel(view);
  const read = view?.data?.goals ?? null;
  const goals = Array.isArray(read?.goals) ? read.goals : null;
  const live = (goals ?? []).filter((g) => !over(g));
  const byId = new Map((goals ?? []).map((g) => [g.id, g]));
  const taskOf = new Map(Object.entries(read?.tasks ?? {}).map(([ref, at]) => [ref.toLowerCase(), at]));
  // A pull request that closes an open issue is that issue's work: it stands in the issue's row, and has no goal of its own to change.
  const pulls = new Map((m.facts?.items ?? []).filter((i) => i.kind === "pr" && !taskOf.has(i.ref.toLowerCase())).map((i) => [i.ref, (i.closes ?? []).find((on) => taskOf.has(on.toLowerCase()))]).filter(([, on]) => on !== undefined));
  const goalIdOf = (ref) => taskOf.get((pulls.get(ref) ?? ref).toLowerCase())?.goal ?? null;
  const all = LANES.flatMap((lane) => m.lanes[lane].map((item) => ({ item, lane, goal: goalIdOf(item.ref) })));
  const names = (g) => g.named.includes(m.id);
  // A goal with subgoals is a row only for what is its own here: its subgoals have theirs.
  const rowed = live.filter((g) => all.some((t) => t.goal === g.id) || ((names(g) || g.parts.some((p) => p.project === m.id)) && !g.subgoals.some((id) => byId.has(id) && !over(byId.get(id)))));
  const byDay = (a, b) => (a.day ?? "9999").localeCompare(b.day ?? "9999");
  rowed.sort(byDay);
  // Every goal that counts all of Now and Next, and which of those have a row: one whose subgoals are elsewhere has none.
  const counting = goals === null || (read.sorted ?? []).includes(m.id) ? [] : live.filter(names);
  const counts = counting.filter((g) => rowed.includes(g));
  const only = counts.length === 1 ? counts[0].id : null;
  const cells = (of) => Object.fromEntries(LANES.map((lane) => [lane, all.filter((t) => t.lane === lane && of(t)).map((t) => t.item)]));
  const inRow = (t) => (t.goal !== null && rowed.some((g) => g.id === t.goal) ? t.goal : only !== null && t.goal === null && t.lane !== "later" ? only : null);
  const every = view?.query?.rows === "all";
  // Where they do not all fit, what holds an item here goes before what holds none, so an item is behind the link only where more goals than fit hold one.
  const holds = new Set(all.map(inRow));
  const shown = every || rowed.length <= ROWS_DRAWN ? rowed : [...rowed.filter((g) => holds.has(g.id)), ...rowed.filter((g) => !holds.has(g.id))].slice(0, ROWS_DRAWN).sort(byDay);
  const rows = shown.map((g, n) => {
    const items = cells((t) => inRow(t) === g.id);
    const idle = !counts.includes(g) && items.now.length === 0 && g.subgoals.length === 0 && ((n === 0 && g.day !== null) || isLate(g));
    return { g, items, note: only === g.id ? W.counts : idle ? W.idle : null, foreign: names(g) || g.named.length === 0 ? null : g.named[0] };
  });
  const hidden = new Set(rowed.filter((g) => !shown.includes(g)).map((g) => g.id));
  const none = cells((t) => inRow(t) === null);
  // What was for a goal that is over says so: it stands in the last row until somebody gives it another.
  const was = new Map(all.map((t) => [t.item.ref, byId.get(t.goal ?? taskOf.get(t.item.ref.toLowerCase())?.over)]).filter(([, g]) => g !== undefined && over(g)));
  return { rows, none, was, more: hidden.size, kept: all.filter((t) => hidden.has(inRow(t))).length, unread: read !== null && goals === null, goals: live, noneNote: only !== null || counting.length === 0 ? null : counting.length === 1 ? W.countsFor(goalName(m, counting[0])) : W.countsAll, counting, pulls, every };
}

const at = (m, more, hash = "") => `${hrefOf("project-roadmap", { id: m.id, ...(m.repo ? { repo: m.repo } : {}), ...(m.query.view ? { view: m.query.view } : {}), ...more })}${hash}`;

/** One lane of one row. `goal` the row's as a drop names it. */
function cellHtml(m, lane, items, { goal, goals, was, pulls, every, work }) {
  const list = every ? items : items.slice(0, CELL_DRAWN);
  const more = items.length - list.length;
  const drop = m.act ? html` data-lane="${lane}"${goal === null ? null : html` data-goal="${goal}"`}` : null;
  const from = (item) => { const g = was.get(item.ref); return g === undefined ? null : `was for ${m.operator && g.name !== null ? g.name : "a goal"}, which ${g.ended !== undefined ? "ended" : "is reached"}`; };
  return html`<div class="${`rg-c rm-lane${items.length === 0 ? " rg-c--0" : ""}`}"${drop}><span class="rg-l">${ROADMAP_LANE_LABELS[lane]}</span><ul class="rm-items"${drop}>${list.map((item, n) => itemHtml(m, item, lane, n, work, { list, more: from(item), goal, goals: pulls.has(item.ref) ? [] : goals }))}</ul>${more > 0 ? html`<a class="link rg-m" href="${at(m, { rows: "all" }, "#p-wrc-road")}">and ${String(more)} more</a>` : null}</div>`;
}

/** `p-wrc-road`: the roadmap's states where one has something to say, the filter, then Now, Next and Later with a row for each goal. */
export function roadmapRoad(view) {
  const m = roadmapModel(view);
  const states = statesHtml(view, m);
  if (m.project === null || m.unreadable || m.roadmap === null) {
    const empty = m.project === null || m.unreadable ? null : ui.empty({ status: "idle", icon: "folder", title: "No roadmap kept yet", body: "The lanes appear after the first update is kept." });
    return card({ title: W.road, body: html`${states}${empty}` });
  }
  const got = roadRows(view);
  const work = workOf(m);
  const limit = Number.isSafeInteger(m.settings?.nowLimit) ? m.settings.nowLimit : null;
  const alone = got.rows.length === 0;
  // What an item's menu offers: the rows of the page, which are the goals of this project. Where the goals did not read, none.
  const picks = m.act && !got.unread && !alone ? [...got.rows.map(({ g }) => ({ value: g.id, label: goalName(m, g) })), { value: "none", label: W.none }] : [];
  const cells = (items, goal) => LANES.map((lane) => cellHtml(m, lane, items[lane], { goal, goals: picks, was: got.was, pulls: got.pulls, every: got.every, work }));
  const helps = (g) => { const to = g.helps.map((id) => got.goals.find((x) => x.id === id)).filter((x) => x !== undefined); return to.length === 0 ? null : html`<small class="rg-h">Helps ${to.map((x) => html`<a href="${goalHref(x)}">${goalName(m, x)}</a>`)}</small>`; };
  const { today } = view.data.goals ?? {};
  const rows = got.rows.map(({ g, items, note: words, foreign }) => html`<div class="rg-r"><div class="rg-g"><a href="${goalHref(g)}"><b>${goalName(m, g)}</b></a>${foreign === null ? null : html`<span class="wf-ptag">${foreign}</span>`}<small>${dayLine(g, today, { by: "by" })}</small>${helps(g)}${words === null ? null : html`<small>${words}</small>`}</div>${cells(items, g.id)}</div>`);
  const last = html`<div class="${`rg-r${alone ? " rg-r--all" : ""}`}">${alone ? null : html`<div class="rg-g"><b>${W.none}</b>${got.noneNote === null ? null : html`<small>${got.noneNote}</small>`}</div>`}${cells(got.none, alone ? null : "none")}</div>`;
  const head = html`<div class="${`rg-r rg-r--h${alone ? " rg-r--all" : ""}`}">${alone ? null : html`<span></span>`}<span><b>Now</b> ${limit === null ? String(m.lanes.now.length) : `${m.lanes.now.length} of ${limit}`}</span><span><b>Next</b></span><span><b>Later</b></span></div>`;
  const line = got.unread ? note(W.unread) : alone && got.noneNote !== null ? note(got.noneNote) : got.goals.some((g) => g.projects.includes(m.id)) || !Array.isArray(view.data.goals?.goals) ? null : html`<p class="rg-say">${W.noGoals} ${m.act ? link(newGoalHref(m.id), "New goal") : null}</p>`;
  const more = got.more > 0 ? html`<p class="rg-say">${link(at(m, { rows: "all" }, "#p-wrc-road"), `${plural(got.more, "more goal")}${got.kept > 0 ? `, with ${plural(got.kept, "item")}` : ""}`)}</p>` : null;
  return html`<div class="wf-card"><h2 class="sr">${W.road}</h2>${states}${repoFilter(m)}${line}<div class="rg rm-lanes"${m.act ? html` data-roadmap-board="${m.id}"` : null}>${head}${rows}${last}</div>${more}</div>`;
}

const titleOf = (m, ref) => (m.operator && typeof m.titles[ref] === "string" && m.titles[ref] !== "" ? m.titles[ref] : m.short(ref));

/** `p-wrc-tip`: the one move of what the flow asks that helps the goals most (`roadmap-tip.mjs`), with what it does to them. Nothing where there is none. */
export function roadmapTipPanel(view) {
  const m = roadmapModel(view);
  const tip = m.operator ? view?.data?.roadmapTip ?? null : null;
  if (tip === null || m.project === null || m.unreadable) return null;
  const act = (action, label, kind) => ui.actForm({ action, hidden: [["project", m.id], ["request", String(tip.request)]], label, kind });
  const acts = m.act ? html`<div class="tk__acts">${act("roadmap-apply", "Move it", ["sm"])}${act("roadmap-dismiss", "Not now", ["sm", "ghost"])}</div>` : null;
  const overNow = tip.over === null ? null : html`<p class="ask1__w">Now then holds ${String(tip.over)}, over its ${String(m.settings?.nowLimit)}</p>`;
  return card({ title: W.tip, body: html`<div class="ask1"><p class="ask1__s">Move ${titleOf(m, tip.ref)} ${tip.to === "now" ? "into" : "to"} ${ROADMAP_LANE_LABELS[tip.to]}</p>${overNow}</div>${effectsHtml(tip.effects)}${acts}` });
}

/** `p-wrc-changed`: what moved today, the newest first, each with the goal that needs it. */
export function roadmapChangedToday(view) {
  const m = roadmapModel(view);
  if (m.project === null || m.unreadable) return null;
  const day = (ms) => Math.floor(ms / 86_400_000);
  const lines = m.log.filter((row) => day(Date.parse(row?.at ?? "")) === day(m.now)).flatMap((row) => changeLines(m, row)).filter((l) => l.change === undefined || l.change.outcome === "applied");
  const got = roadRows(view);
  const goals = new Map((view?.data?.goals?.goals ?? []).map((g) => [g.id, g]));
  const tasks = new Map(Object.entries(view?.data?.goals?.tasks ?? {}).map(([ref, x]) => [ref.toLowerCase(), x]));
  const items = new Map(LANES.flatMap((lane) => m.lanes[lane].map((item) => [item.ref, item])));
  const work = workOf(m);
  const why = (l) => {
    if (l.ref === null || got.unread || goals.size === 0) return null;
    // What the update said it was for; without that, what the item is for now.
    const g = goals.get(l.change?.goal ?? tasks.get((got.pulls.get(l.ref) ?? l.ref).toLowerCase())?.goal ?? null);
    // Where no task has a goal yet, those that count all of Now and Next need it as one: the rows say so.
    if (g === undefined && got.counting.length > 0) return null;
    return g === undefined || over(g) ? "no goal needs it" : `${goalName(m, g)} needs it`;
  };
  const row = (l) => {
    const [from, to] = l.change ? [l.change.from, l.change.to] : [l.row?.from, l.row?.to];
    const item = l.ref === null ? undefined : items.get(l.ref);
    const words = l.ref === null || to === undefined ? l.title : from === to ? `${titleOf(m, l.ref)} ${movedWords(from, to)}` : `${titleOf(m, l.ref)} to ${ROADMAP_LANE_LABELS[to] ?? "no lane"}`;
    const small = why(l);
    return html`<li>${item === undefined ? html`<i class="gl-m gl-m--no" aria-hidden="true">${ui.icon(l.icon, { size: "sm" })}</i>` : itemMarkHtml(m, item, work.get(l.ref) ?? null)}<span><b>${words}</b>${small === null ? null : html`<small>${small}</small>`}</span></li>`;
  };
  const more = lines.length > CHANGED_DRAWN ? note(`and ${lines.length - CHANGED_DRAWN} more today`) : null;
  const end = m.log.length === 0 ? null : link("#p-wrm-changed", W.all);
  return card({ title: W.changed, end, body: lines.length === 0 ? note(W.still) : html`<ul class="wf-next">${lines.slice(0, CHANGED_DRAWN).map(row)}</ul>${more}` });
}

/** `p-wrc-rest`: a line for each other part of the page, with what stands in it now. */
export function roadmapRest(view) {
  const m = roadmapModel(view);
  if (m.project === null || m.unreadable) return null;
  const row = (icon, title, text, href) => html`<li><a href="${href}">${ui.icon(icon)}<span><b>${title}</b>${text === null ? null : html`<small>${text}</small>`}</span></a></li>`;
  const mode = ROADMAP_KEEP_MODES.find(([value]) => value === (m.settings?.mode ?? "off"));
  const updated = typeof m.last?.at === "string" ? m.last.at : m.log.find((l) => l?.writer?.kind === "roadmap-job")?.at ?? m.stored?.at ?? null;
  const goals = goalsOfProject(view.data.goals ?? null, m.id);
  const plans = (m.read?.plans ?? []);
  const requests = Array.isArray(m.proposal?.requests) ? m.proposal.requests.length : 0;
  const waits = requests + (m.proposal?.roadmap ? 1 : 0);
  const flagged = (view?.data?.roadmapCouncils?.rows ?? []).filter((c) => councilFlagged(c)).length;
  const open = decisionsOpenOf(view, m.id);
  const done = m.done.length + m.closed.length;
  const left = LANES.reduce((a, lane) => a + m.lanes[lane].filter((i) => !i.closed).length, 0);
  const planned = roadmapPlans(view, m) !== null;
  return card({ title: W.rest, body: html`<ul class="ways">${row("shield", "How this roadmap is kept", mode === undefined ? null : W.kept[mode[0]] ?? mode[1], "#p-wrm-keep")}${updated === null ? null : row("rerun", "Last update", clockHtml(Date.parse(updated)), hrefOf("project-roadmap-update", { id: m.id }))}${row("flag", "Edit goals", goals.length === 0 ? "none yet" : plural(goals.length, "goal"), hrefOf("goals", { project: m.id }))}${row("comment", `What waits for ${m.you}`, waits === 0 ? "nothing the flow asks" : plural(waits, "change"), "#p-wrm-waiting")}${flagged === 0 ? null : row("fleet", "What the council flagged", plural(flagged, "item"), "#p-wrm-waiting")}${roadmapDecisions(view) === null ? null : row("done", "Decisions", open > 0 ? `${open} open` : "none open", "#p-wrm-decisions")}${planned ? row("flows", "Plans", plural(plans.length, "plan"), "#p-wrm-plan") : null}${row("issue", m.act ? "Add an item" : "Not planned", m.act ? `${m.notOn.length} on no lane, ${m.lanes.notPlanned.length} not planned` : plural(m.lanes.notPlanned.length, "item"), "#p-wrc-more")}${row("clock", "Timeline", done + left === 0 ? null : `${done} of ${done + left} closed`, at(m, { view: "timeline" }))}</ul>` });
}

/** `p-wrc-more`: what stands on no lane: Not planned, and for an operator adding, what was asked of the host, what is on no lane, and a new item. */
export function roadmapBeside(view) {
  const m = roadmapModel(view);
  if (m.project === null || m.unreadable || m.roadmap === null) return null;
  return card({ title: W.more, body: html`${m.act ? addHtml(m) : null}${ROADMAP_PARTS.fold("Not planned", String(m.lanes.notPlanned.length), laneList(m, "notPlanned", workOf(m)), { cls: "rm-lane" })}` });
}

/** `p-wrm-timeline`: the timeline on its own tab; on the page by goal the way there, for a link from before. */
export function roadmapTimelinePart(view) {
  const m = roadmapModel(view);
  if (m.timeline) return roadmapTimelineTab(view);
  return m.project === null || m.unreadable ? null : card({ title: "Timeline", body: html`<p class="wf-say"><span>${W.timeline} ${link(at(m, { view: "timeline" }), "Open it")}</span></p>` });
}

export const ROADMAP_PANELS = Object.freeze([
  ["p-wrc-road", roadmapRoad], ["p-wrc-tip", roadmapTipPanel], ["p-wrc-changed", roadmapChangedToday], ["p-wrc-rest", roadmapRest], ["p-wrc-more", roadmapBeside],
  ["p-wrm-decisions", roadmapDecisions], ["p-wrm-plan", roadmapPlanTab], ["p-wrm-waiting", roadmapWaitingTab], ["p-wrm-changed", roadmapChangedTab], ["p-wrm-keep", roadmapKeep], ["p-wrm-timeline", roadmapTimelinePart],
]);
/** The parts a line of The rest of it opens (`.rg-part`, goals-css.mjs). */
const PARTS = Object.freeze({ cls: "rg-part", items: ["p-wrc-more", "p-wrm-waiting", "p-wrm-decisions", "p-wrm-plan", "p-wrm-changed", "p-wrm-keep", "p-wrm-timeline"] });
export const ROADMAP_LAYOUT = Object.freeze([{ cls: "calm", items: ["p-wrc-road", { cls: "wf-cols wf-cols--even rg-two", items: [{ cls: "wf-stack", items: ["p-wrc-tip"] }, { cls: "wf-stack", items: ["p-wrc-changed"] }] }, "p-wrc-rest", PARTS] }]);
/** The timeline's tab: it alone, and every other part while the address names it, as a link or a bookmark to a project whose Roadmap opens on the timeline may. */
export const ROADMAP_TIMELINE_LAYOUT = Object.freeze([{ cls: "calm", items: ["p-wrm-timeline", { cls: "rg-part", items: ["p-wrc-road", "p-wrc-tip", "p-wrc-changed", "p-wrc-rest", ...PARTS.items.filter((id) => id !== "p-wrm-timeline")] }] }]);
export const roadmapLayoutOf = (view) => (roadmapModel(view).timeline ? ROADMAP_TIMELINE_LAYOUT : ROADMAP_LAYOUT);
