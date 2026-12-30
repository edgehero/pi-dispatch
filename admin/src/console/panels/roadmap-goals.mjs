/**
 * A project's Roadmap by goal, as the WorkRoadmapCalm card draws it (issue #1674, `/projects/<id>/roadmap`): a row for each goal this project works on, the one that ends first on top,
 * under the goal it helps, with what is for it in Now, Next and Later and the days it is completed and proven (issue #1723), and a last row for what has no goal; the move pi suggests; what changed today; and a line for each other part of the page.
 *
 * THE OTHER PARTS are drawn by the files they were in (`roadmap-tab.mjs`, `goal-decisions.mjs`) under the ids they had, and stand on the page only while its address names one: a line of
 * The rest of it opens it, and so does every link and bookmark from before, with or without a script. The timeline has a tab of its own.
 *
 * WHICH GOAL AN ITEM IS FOR is the goals' own (`data.goals`, goals-service.mjs), and nothing here works one out. Where nobody gave a task of this project a goal yet, a goal counts
 * everything in Now and Next (`goalsNow`): one such goal has them in its row and says why, and with several they stand in the last row.
 *
 * A GOAL STAYS until it and everything it helps are proven: a subgoal that is proven keeps its row under a goal that is not. After that it is counted in the line at the foot.
 *
 * WHICH GOAL A TASK IS FOR also shows with the mouse or the keyboard on it: every goal of the page has a number, what a person points at `gof-o` and its number, and what stays `gof-k` and
 * each number it stays for, so a few rules do it and no script (goals-css.mjs). Nothing stands only there: the goal is the row of the task.
 *
 * WHO SEES WHAT. A viewer reads the rows with their day and slack and each item by its reference: never a goal's name, a title or a move (REQ-CONSOLE-SECURITY).
 */
import { councilFlagged } from "../../council-view.mjs";
import { hrefOf } from "../addresses.mjs";
import { dayWords, goalSlackWords, goalsOfProject, newGoalHref } from "../goal-part.mjs";
import { effectsHtml } from "../goal-moves.mjs";
import { DAY_MS, countedWords, dayLine, earlyWords, goalEnds, goalMark, isDone, isLate, stateOf } from "../goals-draw.mjs";
import { HOVER_GOALS } from "../goals-css.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { clockHtml, count, plural } from "./common.mjs";
import { mainOf, partsToProve } from "./goal-page.mjs";
import { testNow } from "./main-check.mjs";
import { dayText } from "../when.mjs";
import { decisionsOpenOf, roadmapDecisions } from "./goal-decisions.mjs";
import { roadmapPlans } from "./goal.mjs";
import { projectTimelineChart, projectTimelineRest, projectTimelineTable, projectTimelineYou } from "./project-timeline.mjs";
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
const over = isDone;
/** Whether a goal has left the roadmap: it was ended, or it is proven and so is all that it helps. */
function gone(g, byId, seen = new Set()) {
  if (g.ended !== undefined) return true;
  if (g.state !== "proven" || seen.has(g.id)) return g.state === "proven";
  seen.add(g.id);
  return g.helps.every((id) => !byId.has(id) || gone(byId.get(id), byId, seen));
}
/** The goal that ends first goes first; the ones that are completed after those that are not. */
const byDay = (a, b) => over(a) - over(b) || (a.day ?? "9999").localeCompare(b.day ?? "9999");
const link = (href, words) => html`<a class="link" href="${href}">${words}</a>`;
const goalHref = (g) => hrefOf("goal", { id: g.id });
const dayWordsOf = (g, m) => dayWords(g.day, m.today);
const goalName = (m, g) => (m.operator && g.name !== null ? g.name : "A goal");

/**
 * The rows: `{ rows: [{ g, items: { now, next, later }, note, foreign }], groups: [{ head, rows }], proven, more, none, unread, goals }`. `foreign` the project a goal of another one names first. `groups` the same rows, each
 * under the goal it helps (`head`, null for one that helps none here), and `proven` how many goals of this project are proven and gone from the rows.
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
  const alone = (g) => !g.subgoals.some((id) => byId.has(id) && byId.get(id).ended === undefined);
  const rowed = (goals ?? []).filter((g) => (over(g) ? !gone(g, byId) && g.projects.includes(m.id) && alone(g) : all.some((t) => t.goal === g.id) || ((names(g) || g.parts.some((p) => p.project === m.id)) && alone(g))));
  rowed.sort(byDay);
  // Every goal that counts all of Now and Next, and which of those have a row: one whose subgoals are elsewhere has none.
  const counting = goals === null || (read.sorted ?? []).includes(m.id) ? [] : live.filter(names);
  const counts = counting.filter((g) => rowed.includes(g));
  const only = counts.length === 1 ? counts[0].id : null;
  const cells = (of) => Object.fromEntries(LANES.map((lane) => [lane, all.filter((t) => t.lane === lane && of(t)).map((t) => t.item)]));
  // A person who says that a goal is completed says that what it still had in Next or Later is not needed for it: that stands in the last row, by the name of its goal.
  const left = (t) => t.lane !== "now" && over(byId.get(t.goal)) && byId.get(t.goal).steps?.completed.said === true;
  const inRow = (t) => (t.goal !== null && rowed.some((g) => g.id === t.goal) ? (left(t) ? null : t.goal) : only !== null && t.goal === null && t.lane !== "later" ? only : null);
  const every = view?.query?.rows === "all";
  // Where they do not all fit, what holds an item here goes before what holds none, so an item is behind the link only where more goals than fit hold one.
  const holds = new Set(all.map(inRow));
  const shown = every || rowed.length <= ROWS_DRAWN ? rowed : [...rowed.filter((g) => holds.has(g.id)), ...rowed.filter((g) => !holds.has(g.id))].slice(0, ROWS_DRAWN).sort(byDay);
  const rows = shown.map((g, n) => {
    const items = cells((t) => inRow(t) === g.id);
    const idle = !over(g) && !counts.includes(g) && items.now.length === 0 && g.subgoals.length === 0 && ((n === 0 && g.day !== null) || isLate(g));
    return { g, items, note: only === g.id ? W.counts : idle ? W.idle : null, foreign: names(g) || g.named.length === 0 ? null : g.named[0] };
  });
  // Each under the goal it helps, the one of those that ends first; a goal that has rows under it is their head, and what is its own stands first there.
  const parentOf = (g) => g.helps.map((id) => byId.get(id)).filter((x) => x !== undefined && !gone(x, byId) && x.id !== g.id).sort(byDay)[0] ?? null;
  const heads = new Set(rows.map(({ g }) => parentOf(g)?.id).filter((id) => id !== undefined));
  const under = new Map();
  for (const row of rows) {
    const own = heads.has(row.g.id);
    const head = own ? row.g : parentOf(row.g);
    const at = under.get(head?.id ?? row.g.id) ?? { head, first: head ?? row.g, rows: [] };
    if (own) { if (row.note !== null || LANES.some((lane) => row.items[lane].length > 0)) at.rows.unshift({ ...row, own }); } else at.rows.push(row);
    under.set(head?.id ?? row.g.id, at);
  }
  const groups = [...under.values()].sort((a, b) => byDay(a.first, b.first)).map(({ head, rows: mine }) => ({ head, rows: mine }));
  const proven = (goals ?? []).filter((g) => g.ended === undefined && gone(g, byId) && g.projects.includes(m.id)).length;
  const hidden = new Set(rowed.filter((g) => !shown.includes(g)).map((g) => g.id));
  const none = cells((t) => inRow(t) === null);
  // What is for a goal that has no row any more says so: it stands in the last row until somebody gives it another. A completed one keeps its row, and what it got since stands there, unless a person said that it is completed.
  const was = new Map(all.filter((t) => inRow(t) === null).map((t) => [t.item.ref, byId.get(t.goal ?? taskOf.get(t.item.ref.toLowerCase())?.over)]).filter(([, g]) => g !== undefined && over(g)));
  return { rows, groups, proven, byId, none, was, more: hidden.size, kept: all.filter((t) => hidden.has(inRow(t))).length, unread: read !== null && goals === null, goals: live, noneNote: only !== null || counting.length === 0 ? null : counting.length === 1 ? W.countsFor(goalName(m, counting[0])) : W.countsAll, counting, pulls, every };
}

const at = (m, more, hash = "") => `${hrefOf("project-roadmap", { id: m.id, ...(m.repo ? { repo: m.repo } : {}), ...(m.query.view ? { view: m.query.view } : {}), ...more })}${hash}`;

/** One lane of one row. `goal` the row's as a drop names it. */
function cellHtml(m, lane, items, { goal, goals, was, pulls, every, work, hover = null }) {
  const list = every ? items : items.slice(0, CELL_DRAWN);
  const more = items.length - list.length;
  const drop = m.act ? html` data-lane="${lane}"${goal === null ? null : html` data-goal="${goal}"`}` : null;
  const from = (item) => { const g = was.get(item.ref); return g === undefined ? null : `${g.ended !== undefined ? "was " : ""}for ${m.operator && g.name !== null ? g.name : "a goal"}, which ${g.ended !== undefined ? "ended" : `is ${g.state}`}`; };
  return html`<div class="${`rg-c rm-lane${items.length === 0 ? " rg-c--0" : ""}`}"${drop}><span class="rg-l">${ROADMAP_LANE_LABELS[lane]}</span><ul class="rm-items"${drop}>${list.map((item, n) => itemHtml(m, item, lane, n, work, { list, more: from(item), goal, goals: pulls.has(item.ref) ? [] : goals, ...(hover === null ? {} : { cls: hover.cls, tip: hover.tip(item) }) }))}</ul>${more > 0 ? html`<a class="link rg-more" href="${at(m, { rows: "all" }, "#p-wrc-road")}">and ${String(more)} more</a>` : null}</div>`;
}

/** What a goal's slack says under its name: its day stands at the end of the row. */
const slackLine = (g) => (g.ended !== undefined ? "ended" : over(g) ? earlyWords(g) : g.slack.word === "none" ? null : goalSlackWords(g.slack));
/** The sheet beside a task that a person points at: its goal, the day of it, and what that one helps. One that stands in the last row since its goal has no row for it any more has that goal's. */
function goalTip(m, g, by) {
  if (g === null) return html`<span class="gtip" aria-hidden="true"><b>No goal yet</b>${m.act ? html`<small>Drag it to a goal's row, or pick one in its menu.</small>` : null}</span>`;
  const helps = g.helps.map((id) => by.get(id)).filter((x) => x !== undefined && x.ended === undefined);
  const slack = slackLine(g);
  return html`<span class="gtip" aria-hidden="true"><b>${goalMark(stateOf(g), m.operator)}${goalName(m, g)}</b><small>${over(g) || g.ended !== undefined ? dayLine(g, m.today) : `${g.day === null ? "It has no day" : `Completed by ${dayWordsOf(g, m)}`}${slack === null ? "" : `, ${slack}`}`}</small>${helps.length === 0 ? null : html`<small>Helps ${m.operator ? helps.map((x) => goalName(m, x)).join(" and ") : plural(helps.length, "goal")}</small>`}</span>`;
}

/** The most of these lines the card has: what is behind them stands on each goal's own page. */
const STATES_DRAWN = 3;
/** What a goal of the lanes needs before it goes on, a line each with its button: a part that broke, and seven days without a test. */
export function goalStates(view, m, got) {
  const { today } = view.data.goals ?? {};
  const shown = [...new Set(got.groups.flatMap(({ head, rows }) => [...(head === null ? [] : [head]), ...rows.map((r) => r.g)]))];
  const once = new Set();
  const broke = shown.flatMap((g) => g.parts.filter((p) => p.state === "broke" && !once.has(`${p.project}/${p.part}`) && once.add(`${p.project}/${p.part}`)).map((p) => ({
    mark: ui.mark("fix"), title: `${p.name ?? "A part"} broke${Number.isSafeInteger(p.since) ? ` on ${dayText(p.since, today * DAY_MS)}` : ""}`,
    small: g.spans.some(([state]) => state === "completed" || state === "proven") ? `${goalName(m, g)} is open again, and its days start again` : `${goalName(m, g)} waits for it`,
    href: goalHref(g), button: ui.btn({ href: hrefOf("project-progress", { id: p.project }), kind: ["sm"], label: "Open the part" }),
  })));
  const waits = shown.filter((g) => g.state === "completed" && g.subgoals.length === 0 && g.proof !== null && g.proof.days >= g.proof.of && g.proof.tested === null).map((g) => {
    const rows = mainOf(view, [...new Set(partsToProve(view, g).map((p) => p.project))]) ?? [];
    return { mark: ui.mark("fix"), title: `${count(g.proof.of)} days, and no test passed`, small: `${goalName(m, g)} waits for a test of main. Nothing else is missing`, href: goalHref(g), button: rows.length === 1 ? testNow(rows[0], view, "Test main now") : null };
  });
  return ui.lineList([...broke, ...waits].slice(0, STATES_DRAWN));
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
  const { today } = view.data.goals ?? {};
  // The number each goal has on this page, for what stays while a person points at it: 0 is no goal, and past the last one nothing is said.
  const numbers = new Map();
  for (const { head, rows } of got.groups) for (const g of [head, ...rows.map((r) => r.g)]) if (g !== null && !numbers.has(g.id) && numbers.size + 1 < HOVER_GOALS) numbers.set(g.id, numbers.size + 1);
  const pointed = (id) => (id === null ? "gof-o0" : numbers.has(id) ? `gof-o${numbers.get(id)}` : "");
  const stays = (ids) => `gof-u ${ids.filter((id) => numbers.has(id)).map((id) => `gof-k${numbers.get(id)}`).join(" ")}`.trim();
  // Everything it helps and everything that helps it, however many levels away.
  const near = (g) => {
    const reach = (from, next) => { const seen = new Set([from.id]); for (const id of seen) for (const on of next(got.byId.get(id) ?? from)) seen.add(on); return seen; };
    return [...new Set([...reach(g, (x) => x.helps), ...reach(g, (x) => x.subgoals)])];
  };
  const cells = (items, g, goal) => LANES.map((lane) => cellHtml(m, lane, items[lane], { goal, goals: picks, was: got.was, pulls: got.pulls, every: got.every, work, hover: alone ? null : { cls: pointed(g?.id ?? null), tip: (item) => goalTip({ ...m, today }, g ?? got.was.get(item.ref) ?? null, got.byId) } }));
  const said = (words) => (words === null ? null : html`<small>${words}</small>`);
  const named = (g) => html`<a class="${pointed(g.id)}" href="${goalHref(g)}">${goalMark(stateOf(g), m.operator)}<b>${goalName(m, g)}</b></a>`;
  // The goals one helps beside the one it stands under.
  const helps = (g, head) => { const to = g.helps.filter((id) => id !== head?.id).map((id) => got.byId.get(id)).filter((x) => x !== undefined && x.ended === undefined); return to.length === 0 ? null : html`<small class="rg-h">${head === null ? "Helps" : "Also helps"} ${to.map((x) => html`<a href="${goalHref(x)}">${goalName(m, x)}</a>`)}</small>`; };
  const rowHtml = ({ g, items, note: words, foreign, own = false }, head) => {
    const mid = over(g) && LANES.every((lane) => items[lane].length === 0) ? html`<div class="rg-c rg-c--all"><a href="${goalHref(g)}#p-wgd-story">${plural(g.done, "task")} done</a></div>` : cells(items, g, g.id);
    return html`<div class="rg-r ${stays(near(g))}"><div class="rg-g">${own ? html`<b>Its own tasks</b>` : named(g)}${foreign === null ? null : html`<span class="wf-ptag">${foreign}</span>`}${own ? null : said(slackLine(g))}${own ? null : helps(g, head)}${said(words)}</div>${mid}${own ? html`<span class="rg-w"></span>` : goalEnds(g, today)}</div>`;
  };
  const headHtml = (g, mine) => {
    const subs = g.subgoals.map((id) => got.byId.get(id)).filter((x) => x !== undefined && x.ended === undefined);
    const rest = subs.filter((x) => !mine.some((r) => r.g.id === x.id));
    const beside = rest.filter((x) => got.rows.some((r) => r.g.id === x.id) || got.groups.some((at) => at.head?.id === x.id));
    const away = rest.filter((x) => !beside.includes(x));
    const places = [...new Set(away.flatMap((x) => x.projects))].filter((id) => id !== m.id);
    const more = [...beside.map((x) => html`<span><a href="${goalHref(x)}">${goalName(m, x)}</a> too</span>`), away.length === 0 ? null : html`<a href="${goalHref(g)}">${String(away.length)} ${places.length === 0 ? "more" : `in ${places.length > 2 ? `${places.length} other projects` : places.join(" and ")}`}</a>`];
    return html`<div class="rg-h1 ${stays(near(g))}"><div class="rg-n">${named(g)}${said(slackLine(g))}${helps(g, null)}</div><div class="rg-m"><span class="gl-ms">${subs.map((x) => goalMark(stateOf(x), m.operator))}</span><span>${countedWords(subs)}</span>${more}</div>${goalEnds(g, today)}</div>`;
  };
  const groups = got.groups.map(({ head, rows }) => html`<div class="rg-t" role="group" aria-label="${goalName(m, head ?? rows[0].g)}">${head === null ? null : headHtml(head, rows)}${rows.map((row) => rowHtml(row, head))}</div>`);
  const lastRow = html`<div class="${`rg-r${alone ? " rg-r--all" : " gof-u gof-k0"}`}">${alone ? null : html`<div class="rg-g"><b>${W.none}</b>${said(got.noneNote)}</div>`}${cells(got.none, null, alone ? null : "none")}${alone ? null : html`<span class="rg-w"></span>`}</div>`;
  const last = alone ? lastRow : html`<div class="rg-t" role="group" aria-label="${W.none}">${lastRow}</div>`;
  const head = html`<div class="${`rg-r rg-r--h${alone ? " rg-r--all" : ""}`}">${alone ? null : html`<span></span>`}<span><b>Now</b> ${limit === null ? String(m.lanes.now.length) : `${m.lanes.now.length} of ${limit}`}</span><span><b>Next</b></span><span><b>Later</b></span>${alone ? null : html`<span class="rg-w"><b>When</b></span>`}</div>`;
  const line = got.unread ? note(W.unread) : alone && got.noneNote !== null ? note(got.noneNote) : got.goals.some((g) => g.projects.includes(m.id)) || !Array.isArray(view.data.goals?.goals) ? null : html`<p class="rg-say">${W.noGoals} ${m.act ? link(newGoalHref(m.id), "New goal") : null}</p>`;
  const more = got.more > 0 ? html`<p class="rg-say">${link(at(m, { rows: "all" }, "#p-wrc-road"), `${plural(got.more, "more goal")}${got.kept > 0 ? `, with ${plural(got.kept, "item")}` : ""}`)}</p>` : null;
  const proven = got.proven === 0 ? null : html`<a class="cl-more" href="${hrefOf("goals", { show: "proven", project: m.id })}">${plural(got.proven, "proven goal")}</a>`;
  return html`<div class="wf-card"><h2 class="sr">${W.road}</h2>${states}${goalStates(view, m, got)}${repoFilter(m)}${line}<div class="rg rm-lanes gof"${m.act ? html` data-roadmap-board="${m.id}"` : null}>${head}${groups}${last}</div>${more}${proven}</div>`;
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
  const row = (icon, title, text, href) => ({ icon, title, small: text, href });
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
  return card({ title: W.rest, body: ui.ways([row("shield", "How this roadmap is kept", mode === undefined ? null : W.kept[mode[0]] ?? mode[1], "#p-wrm-keep"), updated === null ? null : row("rerun", "Last update", clockHtml(Date.parse(updated)), hrefOf("project-roadmap-update", { id: m.id })), row("flag", "Edit goals", goals.length === 0 ? "none yet" : plural(goals.length, "goal"), hrefOf("goals", { project: m.id })), row("comment", `What waits for ${m.you}`, waits === 0 ? "nothing the flow asks" : plural(waits, "change"), "#p-wrm-waiting"), flagged === 0 ? null : row("fleet", "What the council flagged", plural(flagged, "item"), "#p-wrm-waiting"), roadmapDecisions(view) === null ? null : row("done", "Decisions", open > 0 ? `${open} open` : "none open", "#p-wrm-decisions"), planned ? row("flows", "Plans", plural(plans.length, "plan"), "#p-wrm-plan") : null, row("issue", m.act ? "Add an item" : "Not planned", m.act ? `${m.notOn.length} on no lane, ${m.lanes.notPlanned.length} not planned` : plural(m.lanes.notPlanned.length, "item"), "#p-wrc-more"), row("clock", "Timeline", done + left === 0 ? null : `${done} of ${done + left} closed`, at(m, { view: "timeline" }))]) });
}

/** `p-wrc-more`: what stands on no lane: Not planned, and for an operator adding, what was asked of the host, what is on no lane, and a new item. */
export function roadmapBeside(view) {
  const m = roadmapModel(view);
  if (m.project === null || m.unreadable || m.roadmap === null) return null;
  return card({ title: W.more, body: html`${m.act ? addHtml(m) : null}${ROADMAP_PARTS.fold("Not planned", String(m.lanes.notPlanned.length), laneList(m, "notPlanned", workOf(m)), { cls: "rm-lane" })}` });
}

/** `p-wrm-timeline`: the drawing with every arrow behind its line on the Timeline tab; on the page by goal the way there, for a link from before. */
export function roadmapTimelinePart(view) {
  const m = roadmapModel(view);
  if (m.timeline) return roadmapTimelineTab(view);
  return m.project === null || m.unreadable ? null : card({ title: "Timeline", body: html`<p class="wf-say"><span>${W.timeline} ${link(at(m, { view: "timeline" }), "Open it")}</span></p>` });
}

export const ROADMAP_PANELS = Object.freeze([
  ["p-wrc-road", roadmapRoad], ["p-wrc-tip", roadmapTipPanel], ["p-wrc-changed", roadmapChangedToday], ["p-wrc-rest", roadmapRest], ["p-wrc-more", roadmapBeside],
  ["p-wrm-decisions", roadmapDecisions], ["p-wrm-plan", roadmapPlanTab], ["p-wrm-waiting", roadmapWaitingTab], ["p-wrm-changed", roadmapChangedTab], ["p-wrm-keep", roadmapKeep], ["p-wptc-chart", projectTimelineChart], ["p-wptc-you", projectTimelineYou], ["p-wptc-rest", projectTimelineRest], ["p-wrm-timeline", roadmapTimelinePart], ["p-wptc-table", projectTimelineTable],
]);
/** The timeline's own cards (`project-timeline.mjs`), which draw nothing while the page shows its lanes. */
const TIMELINE_CARDS = Object.freeze(["p-wptc-chart", "p-wptc-you", "p-wptc-rest", "p-wptc-table"]);
/** The parts a line of The rest of it opens (`.rg-part`, goals-css.mjs). */
const PARTS = Object.freeze({ cls: "rg-part", items: ["p-wrc-more", "p-wrm-waiting", "p-wrm-decisions", "p-wrm-plan", "p-wrm-changed", "p-wrm-keep", "p-wrm-timeline", ...TIMELINE_CARDS] });
export const ROADMAP_LAYOUT = Object.freeze(["p-wrc-road", { cls: "wf-cols wf-cols--even rg-two", items: [{ cls: "wf-stack", items: ["p-wrc-tip"] }, { cls: "wf-stack", items: ["p-wrc-changed"] }] }, "p-wrc-rest", PARTS]);
/** The timeline's tab: its own cards, and every other part while the address names it, as a link or a bookmark to a project whose Roadmap opens on the timeline may. */
export const ROADMAP_TIMELINE_LAYOUT = Object.freeze(["p-wptc-chart", "p-wptc-you", "p-wptc-rest", { cls: "rg-part", items: ["p-wrm-timeline", "p-wptc-table", "p-wrc-road", "p-wrc-tip", "p-wrc-changed", "p-wrc-rest", ...PARTS.items.filter((id) => id !== "p-wrm-timeline" && !TIMELINE_CARDS.includes(id))] }]);
export const roadmapLayoutOf = (view) => (roadmapModel(view).timeline ? ROADMAP_TIMELINE_LAYOUT : ROADMAP_LAYOUT);
