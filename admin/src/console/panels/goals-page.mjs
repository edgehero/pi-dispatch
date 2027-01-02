/**
 * Goals (`/goals`), the WorkGoals card (issue #1674, `REQ-GOALS`): which goals stand well, what happened to them, and what holds them up. Over time a row for each goal: its
 * bar says what it was from day to day, dashed to its own day, and a mark on it is a thing that happened. Map: which goal helps which.
 *
 * PURE, over `data.goals` (`goalsShown`), `data.goalNews` and the snapshot. A goal helps several others and is counted once: the chips count goals, never rows.
 *
 * WHO SEES WHAT (REQ-CONSOLE-SECURITY). A goal's name, its sentence, a request's line and who did something are an operator's to read. A viewer gets the days, the states, the
 * slack and the counts; the forms are an operator's on a console that takes changes.
 */
import { GOAL_NAME_MAX, GOAL_SUBGOALS_MAX, GOAL_WHY_MAX, isGoalId } from "@edgehero/pi-dispatch/goals";
import { dayNumberOf } from "@edgehero/pi-dispatch/project-goal";
import { GOAL_NEWS_KEPT } from "@edgehero/pi-dispatch/goal-story";
import { partsOf } from "@edgehero/pi-dispatch/project-parts";
import { listed } from "../../words.mjs";
import { hrefOf } from "../addresses.mjs";
import { DAY_MS, STORY_SHOWN, axisOf, axisRow, countedWords, dayCell, dayLine, goalMark, isDone, isLate, lifeSvg, markOf, marksKey, nameOf, stateOf, stateWord, storyList, shortOf } from "../goals-draw.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { changesOffered, count, plural } from "./common.mjs";
import { goalsAskedFor, goalsPiMay, goalsPiProposal, goalsPiTips, organiseButton } from "./goals-pi.mjs";
import { card, line, operatorOf, projectTag } from "./project-list-parts.mjs";
import { note, say } from "./project-parts.mjs";

export const GOALS_WORDS = Object.freeze({
  sub: "What the work is for, and whether it gets there in time.",
  none: "No goals yet. Say what the work is for, and give tasks to it.", noneReader: "No goals yet.",
  unread: "The goals could not be read just now. Load the page again.",
  noneShown: "No goal is in this view.",
  newer: "written by a newer release of pi-dispatch, so not shown here. Upgrade the console.",
  news: "What happened", newsNone: "Nothing yet. A worker looks every 10 minutes and writes down what changed.", newsUnread: "What happened could not be read just now.",
  holds: "What holds them up", holdsNone: "Nothing waits for a person.",
  free: "without a goal", freeSay: "They count for no goal.", freeAct: "Give each one its goal on that goal's page, or say that it needs none.",
  map: "How they hang together", mapNone: "No goal helps another one yet. Open a goal and let it help one.",
  make: "New goal", linked: "A link filled this in. Nothing is made before you confirm.", when: "When a goal moves", whenFoot: "It goes back when a part of it breaks. Its 7 days start again once the part works. A worker looks every 10 minutes.",
});
const W = GOALS_WORDS;
/** The rules of a goal's state, for the page, the docs and the tests. */
export const GOAL_MOVES = Object.freeze([
  ["none", "no task of it has run"], ["work", "a task or a subgoal of it is under way"], ["waits", "a request holds up its next task"], ["late", "its last forecast ends after its day"],
  ["completed", "its tasks are done and its parts work, or a person says so. With subgoals: all of them are completed"],
  ["proven", "it then worked for 7 days, a test passed and nothing broke. With subgoals: all of them are proven"],
]);
/** The chips over the rows: `[key, word]`. Every goal that is not ended is in one of on time, late, no day and not known; the others count beside them. */
export const GOAL_FILTERS = Object.freeze(["you", "late", "ontime", "noday", "unknown", "completed", "proven", "ended"]);
/** The chips over What happened: which marks each shows. */
export const NEWS_FILTERS = Object.freeze({ done: "Completed", reached: "Proven", moved: "Days moved", back: "Went back", you: "Waited for you" });
/** Issue #1912: what a link may fill in of a new goal, beside `helps` and `project`. */
export const GOAL_LINK_FIELDS = Object.freeze(["name", "why", "day", "label"]);
/** The longest label the form takes, and so a link too; a forge may have longer ones. */
export const GOAL_LABEL_TYPED_MAX = 100;
const NEWS_MORE = 200;
/** Which lines each of them shows: a goal that was completed or proven, and never an answer or a task that has the same mark. */
const inNews = { done: (e) => e.k === "completed", reached: (e) => e.k === "proven" || (e.k === "part" && e.to === "proven"), moved: (e) => markOf(e) === "moved", back: (e) => markOf(e) === "back", you: (e) => markOf(e) === "you" };

export const goalsOf = (view) => (Array.isArray(view?.data?.goals?.goals) ? view.data.goals.goals : null);
export const byId = (goals) => new Map(goals.map((g) => [g.id, g]));
export const partNames = (goals) => new Map(goals.flatMap((g) => g.parts.filter((p) => p.name !== null).map((p) => [`${p.project}/${p.part}`, p.name])));
const live = (goals) => goals.filter((g) => g.ended === undefined);
const inFilter = {
  you: (g) => g.ended === undefined && g.state === "waits", late: isLate, completed: (g) => stateOf(g) === "completed", proven: (g) => stateOf(g) === "proven", ended: (g) => g.ended !== undefined,
  ontime: (g) => g.ended === undefined && (isDone(g) || (g.slack.days !== null && g.slack.days >= 0)), noday: (g) => !isDone(g) && g.slack.word === "none",
  unknown: (g) => !isDone(g) && ["unknown", "idle", "dates"].includes(g.slack.word),
};
const FILTER_WORDS = Object.freeze({ you: "Needs you", late: "Late", ontime: "On time", noday: "No day", unknown: "Not known", completed: "Completed", proven: "Proven", ended: "Ended" });
const chipLink = (words, n, href, on) => html`<a class="chip${on ? " chip--on" : ""}" href="${href}"${on ? html` aria-current="true"` : null}>${words}${n === null ? null : ` ${count(n)}`}</a>`;
/** A query of the goals' pages as an address has it: `open` a list, `all` a 1. */
export const goalQuery = (q) => Object.fromEntries(Object.entries({ ...q, ...(Array.isArray(q.open) && { open: q.open.length === 0 ? "none" : q.open.join(",") }), ...(q.all === true && { all: "1" }) }).filter(([, v]) => v !== null && v !== undefined && v !== "" && v !== false));
/** What a link filled in stays in that one address: no tab, filter or Close carries a goal's words on. */
const NO_WORDS = Object.freeze(Object.fromEntries(GOAL_LINK_FIELDS.map((key) => [key, null])));
/** The address of this page with something of its query another. */
const at = (view, more, hash = "") => `${hrefOf("goals", goalQuery({ ...view.query, ...NO_WORDS, ...more }))}${hash}`;
const drawnFor = (view) => { const goals = goalsOf(view) ?? []; return typeof view.query?.project === "string" ? goals.filter((g) => g.projects.includes(view.query.project)) : goals; };

export function goalsHeadEnd(view) {
  return changesOffered(view) && goalsOf(view) !== null ? html`<div class="wf-head__end">${organiseButton(view)}${ui.btn({ href: at(view, { form: "new" }, "#p-wgl-new"), icon: "plus", label: W.make })}</div>` : null;
}
export const goalsTabs = (view) => ui.tabs([{ href: at(view, { view: null }), label: "Over time", icon: "clock", current: view.query?.view !== "map" }, { href: at(view, { view: "map" }), label: "Map", icon: "flows", current: view.query?.view === "map" }], { label: "Goals views" });

// ---- over time ----------------------------------------------------------------------------------------------------------------

/** How many goals that help no other stand on the page before a person asks for all of them. */
const GOALS_DRAWN = 8;
/** The goals as rows, each under the ones it helps where that one is open: `{ g, level, subs, open }`, `more` how many are left out of it. A filter's are one list, whole. */
export function goalRows(view) {
  const all = drawnFor(view);
  const by = byId(goalsOf(view) ?? []);
  const show = view.query?.show;
  if (show !== undefined) return all.filter(inFilter[show]).map((g) => ({ g, level: 0, subs: 0, open: false }));
  const goals = live(all);
  const mine = new Set(goals.map((g) => g.id));
  const top = goals.filter((g) => !g.helps.some((id) => mine.has(id)));
  const subsOf = (g) => g.subgoals.map((id) => by.get(id)).filter((s) => s !== undefined && mine.has(s.id));
  // Opened by its address; the first one with subgoals where the address says nothing, so a page says what a subgoal is.
  const first = top.find((g) => subsOf(g).length > 0);
  const open = new Set(view.query?.open ?? (first === undefined ? [] : [first.id, ...subsOf(first).filter((s) => subsOf(s).length > 0).map((s) => s.id)]));
  const out = [];
  const add = (g, level) => {
    const subs = subsOf(g);
    const is = subs.length > 0 && open.has(g.id);
    out.push({ g, level, subs: subs.length, open: is });
    if (is && level < 2) for (const s of [...subs].sort((a, b) => goals.indexOf(a) - goals.indexOf(b))) add(s, level + 1);
  };
  // What needs somebody, is late or ends first stands on top (`goalOrder`), so the page is as long for forty goals as for ten.
  const cut = view.query?.rows === "all" ? top.length : GOALS_DRAWN;
  for (const g of top.slice(0, cut)) add(g, 0);
  out.more = Math.max(0, top.length - cut);
  // Goals that help each other in a circle stand under none, and are never left out.
  for (const g of goals) if (!out.some((r) => r.g === g) && g.circle) out.push({ g, level: 0, subs: 0, open: false });
  return out;
}

export function goalsTime(view) {
  const read = view?.data?.goals ?? null;
  const goals = goalsOf(view);
  if (goals === null) return ui.card({ title: "Over time", body: line(W.unread) });
  const operator = operatorOf(view);
  const s = view.data.snapshot ?? null;
  const mine = drawnFor(view);
  const newer = read.newer > 0 ? line(`${plural(read.newer, "goal")} ${read.newer === 1 ? "was" : "were"} ${W.newer}`) : null;
  if (goals.length === 0) return card({ title: "Over time", body: html`<p class="wf-say"><span>${changesOffered(view) ? W.none : W.noneReader}</span></p>${newer}` });
  const show = view.query?.show;
  const { today } = read;
  const rows = goalRows(view);
  const opened = new Set(rows.filter((r) => r.open).map((r) => r.g.id));
  const toggled = (id) => { const next = opened.has(id) ? [...opened].filter((x) => x !== id) : [...opened, id]; return next.length === 0 ? "none" : next.join(","); };
  const axis = axisOf(rows.map((r) => r.g), today);
  const events = new Map();
  for (const e of view.data.goalNews?.events ?? []) events.set(e.goal, [...(events.get(e.goal) ?? []), e]);
  const chips = [chipLink("All", live(mine).length, at(view, { show: null }), show === undefined), ...GOAL_FILTERS.map((key) => [key, mine.filter(inFilter[key]).length]).filter(([key, n]) => n > 0 || key === show)
    .map(([key, n]) => chipLink(key === "you" && !operator ? "Needs a person" : FILTER_WORDS[key], n, at(view, { show: key, open: null, rows: null }), show === key))];
  const ids = [...new Set(goals.flatMap((g) => g.projects))].sort();
  const pick = ids.length < 2 ? null : html`<form method="get" action="${hrefOf("goals")}">${show === undefined ? null : html`<input type="hidden" name="show" value="${show}">`}<label class="sr" for="wgl-project">Project</label>${ui.select({ id: "wgl-project", name: "project", value: view.query?.project ?? "", options: [{ value: "", label: "Every project" }, ...ids] })} ${ui.btn({ type: "submit", kind: ["sm", "ghost"], label: "Show" })}</form>`;
  const li = ({ g, level, subs, open }) => {
    const toggle = subs === 0 ? html`<span class="gt-k"></span>` : html`<a class="gt-k" href="${at(view, { open: toggled(g.id) }, "#p-wgl-time")}" aria-label="${`${open ? "Close" : "Open"} ${nameOf(g)}`}" aria-expanded="${open ? "true" : "false"}">${ui.icon(open ? "chev" : "chev-r", { size: "sm" })}</a>`;
    const tags = g.projects.slice(0, 4).map((id) => projectTag(id, s));
    const more = g.projects.length > 4 ? html`<span>${count(g.projects.length - 4)} more</span>` : null;
    const helps = level > 0 && g.helps.length > 1 ? html`<span>also helps ${plural(g.helps.length - 1, "other goal")}</span>` : null;
    return html`<li class="gt-r gt-r--${String(level)}"><div class="gt-g">${toggle}<a class="gt-a" href="${hrefOf("goal", { id: g.id })}">${goalMark(stateOf(g), operator)}<span class="gt-t"><b>${operator && g.name !== null ? g.name : "A goal"}</b><small>${tags}${more}${helps}${subs > 0 && !open ? html`<span>${plural(subs, "subgoal")}</span>` : null}</small></span></a></div>${lifeSvg(g, axis, events.get(g.id) ?? [], operator)}${dayCell(g, today)}</li>`;
  };
  const list = rows.length === 0 ? line(W.noneShown) : html`<ul class="gt">${axisRow(axis)}${rows.map(li)}</ul>${rows.more > 0 ? html`<p><a class="cl-more" href="${at(view, { rows: "all" }, "#p-wgl-time")}">${count(rows.more)} more</a></p>` : null}${marksKey(operator)}`;
  return html`<div class="wf-card"><h2 class="sr">Over time</h2><div class="flt"><div class="gl-pick" role="group" aria-label="Show">${chips}</div>${pick}</div>${list}${newer}</div>`;
}

// ---- what happened ------------------------------------------------------------------------------------------------------------

/** What `eventWords` needs of the page: every goal by its id, the parts' names, and the tasks' titles an operator's load has. */
export const storyCtx = (view, own = false) => {
  const goals = goalsOf(view) ?? [];
  const titles = view.data.goalTitles ?? {};
  return { own, by: byId(goals), parts: partNames(goals), titles, short: shortOf(view.data.snapshot), today: view.data.goals?.today ?? Math.floor(view.data.now / DAY_MS), now: view.data.now, operator: operatorOf(view) };
};
export function goalsNews(view) {
  if (goalsOf(view) === null) return null;
  const got = view.data.goalNews ?? null;
  if (got === null || got.unreadable) return card({ title: W.news, body: line(W.newsUnread) });
  const only = view.query?.news;
  const project = view.query?.project;
  const here = new Set(drawnFor(view).map((g) => g.id));
  const all = got.events.filter((e) => (project === undefined || here.has(e.goal)) && (only === undefined || inNews[only](e)));
  // Beside the map, or what pi suggests, two lines are enough to see that something happened.
  const few = view.query?.view === "map" || goalsPiTips(view) !== null ? 2 : STORY_SHOWN;
  const max = view.query?.all === true ? NEWS_MORE : few;
  const operator = operatorOf(view);
  const chips = html`<div class="gl-pick" role="group" aria-label="Show">${chipLink("All", null, at(view, { news: null }, "#p-wgl-news"), only === undefined)}${Object.entries(NEWS_FILTERS).map(([key, words]) => chipLink(key === "you" && !operator ? "Waited for a person" : words, null, at(view, { news: key }, "#p-wgl-news"), only === key))}</div>`;
  const more = all.length <= max ? null : max === few ? html`<a class="cl-more" href="${at(view, { all: "1" }, "#p-wgl-news")}">Earlier</a>` : line(`The newest ${count(max)} of ${got.events.length >= GOAL_NEWS_KEPT ? "at least " : ""}${count(all.length)}. A goal's own page has its story.`);
  return card({ title: W.news, body: html`${chips}${all.length === 0 ? line(only === undefined ? W.newsNone : "Nothing of that kind yet.") : storyList(all.slice(0, max), storyCtx(view))}${more}` });
}

/** What holds goals up: each request once with how many goals wait behind it, the most first, then the least slack. */
export function holdsOf(goals) {
  const out = new Map();
  for (const g of live(goals)) for (const h of g.holds) {
    const row = out.get(h.id) ?? { ...h, goals: 0, slack: null };
    row.goals += 1;
    if (g.slack.days !== null) row.slack = row.slack === null ? g.slack.days : Math.min(row.slack, g.slack.days);
    out.set(h.id, row);
  }
  return [...out.values()].sort((a, b) => b.goals - a.goals || (a.slack ?? 1e6) - (b.slack ?? 1e6) || a.at - b.at);
}
/** Where a request is answered: on its task. */
export const holdHref = (h) => `${hrefOf("task", { item: h.ref })}#p-wkc-ask`;
export const holdWords = (h, ctx) => h.line ?? ctx.titles[h.ref] ?? ctx.short(h.ref);
export function goalsHolds(view) {
  if (goalsOf(view) === null) return null;
  const rows = holdsOf(drawnFor(view));
  const ctx = storyCtx(view);
  const shown = rows.slice(0, 5);
  const free = view.data.goals.free.filter((t) => view.query?.project === undefined || t.project === view.query.project);
  const freeLine = free.length === 0 || live(goalsOf(view)).length === 0 ? null : line(html`<b>${plural(free.length, "task")} ${W.free}.</b> ${W.freeSay}${changesOffered(view) ? ` ${W.freeAct}` : ""}`);
  // One that fits two goals is for neither until somebody says which, so both are named.
  const by = new Map(goalsOf(view).map((g) => [g.id, g]));
  const both = free.filter((t) => t.two?.length > 1);
  const bothLines = both.slice(0, 3).map((t) => line(html`<b>${ctx.titles[t.ref] ?? ctx.short(t.ref)}</b> ${ctx.operator ? `fits ${listed(t.two.map((id) => by.get(id)?.name ?? "a goal"))}, so it is for none of them.` : `fits ${plural(t.two.length, "goal")}, so it is for none of them.`}`));
  return card({ title: W.holds, body: html`${rows.length === 0 ? line(W.holdsNone) : ui.lineList(shown.map((h) => ({ mark: goalMark("waits", ctx.operator), title: holdWords(h, ctx), small: plural(h.goals, "goal"), href: holdHref(h) })))}${rows.length > shown.length ? html`<a class="cl-more" href="${hrefOf("parked")}">${count(rows.length - shown.length)} more in Needs you</a>` : null}${freeLine}${bothLines}${both.length > 3 ? line(`${plural(both.length - 3, "more task")} ${both.length === 4 ? "fits" : "fit"} two goals or more.`) : null}` });
}

// ---- the map ------------------------------------------------------------------------------------------------------------------

const ROW = 66;
/** The goals that others help on the right, the ones that help them on the left, each once, with a line for each link. On a phone each goal with its subgoals under it. */
export function goalsMap(view) {
  const goals = goalsOf(view);
  if (goals === null) return ui.card({ title: W.map, body: line(W.unread) });
  const operator = operatorOf(view);
  const s = view.data.snapshot ?? null;
  const { today } = view.data.goals;
  const mine = live(drawnFor(view));
  const has = new Set(mine.map((g) => g.id));
  const linked = (g) => g.helps.filter((id) => has.has(id));
  const rights = mine.filter((g) => g.subgoals.some((id) => has.has(id)));
  const lefts = mine.filter((g) => linked(g).length > 0);
  if (lefts.length === 0) return card({ title: W.map, body: line(W.mapNone) });
  const name = (g) => (operator && g.name !== null ? g.name : "A goal");
  // A goal in the middle stands on both sides. The left ones in the order of the goals they help, so lines cross little.
  const order = [...lefts].sort((a, b) => rights.findIndex((g) => g.id === linked(a)[0]) - rights.findIndex((g) => g.id === linked(b)[0]));
  const high = Math.max(order.length * ROW - 10, rights.length * 120);
  // 10 px stand between two boxes, on both sides.
  const [leftY, rightH] = [(i) => (i + 0.5) * ((high + 10) / order.length) - 5, (high + 10) / rights.length];
  const links = order.flatMap((g, i) => linked(g).map((id) => ({ g, i, to: rights.findIndex((r) => r.id === id) })));
  const ends = new Map();
  const y2 = (l) => { const into = links.filter((x) => x.to === l.to); const k = ends.get(l.to) ?? 0; ends.set(l.to, k + 1); return (l.to + (k + 1) / (into.length + 1)) * rightH; };
  const curve = (l) => { const [a, b] = [leftY(l.i), y2(l)].map((v) => ui.svgNum(v, 0, 1e5)); return html`<path class="gm-l gm-l--${{ waits: "you", late: "late", work: "work", completed: "done", proven: "reached", none: "no" }[l.g.state]}" d="M0 ${a} C 50 ${a}, 50 ${b}, 100 ${b}"/>`; };
  const subs = (g) => g.subgoals.map((id) => mine.find((x) => x.id === id)).filter((x) => x !== undefined);
  const box = (g) => html`<a class="gm-g" href="${hrefOf("goal", { id: g.id })}"><b>${name(g)}</b>${g.why === undefined ? null : html`<span class="gm-g__w">${g.why}</span>`}<span>${stateOf(g) === "waits" ? `${stateWord("waits", operator)}. ` : null}${dayLine(g, today)}</span><span>${countedWords(subs(g))}</span></a>`;
  const node = (g, more = null) => html`<a class="gm-n" href="${hrefOf("goal", { id: g.id })}">${goalMark(stateOf(g), operator)}<span><b>${name(g)}</b><small>${dayLine(g, today, { by: "by" })}${more}</small></span>${more === null ? g.projects.slice(0, 2).map((id) => projectTag(id, s)) : null}</a>`;
  const says = order.map((g) => `${name(g)} helps ${linked(g).map((id) => name(mine.find((x) => x.id === id))).join(" and ")}.`).join(" ");
  const phone = html`<ul class="gm-list">${rights.map((g) => html`<li>${box(g)}<ul>${subs(g).map((x) => { const other = linked(x).filter((id) => id !== g.id); return html`<li>${node(x, other.length === 0 ? "" : `, also helps ${other.map((id) => name(mine.find((y) => y.id === id))).join(" and ")}`)}</li>`; })}</ul></li>`)}</ul>`;
  const alone = mine.filter((g) => linked(g).length === 0 && subs(g).length === 0);
  return card({ title: W.map, sub: `${plural(mine.length, "goal")}, each once`, body: html`<div class="gm"><ul class="gm__l">${order.map((g) => html`<li>${node(g)}</li>`)}</ul><svg class="gm__x" viewBox="0 0 100 ${ui.svgNum(high, 0, 1e5, 0)}" height="${ui.svgNum(high, 0, 1e5, 0)}" preserveAspectRatio="none" role="img" aria-label="${says}">${links.map(curve)}</svg><ul class="gm__r">${rights.map((g) => html`<li>${box(g)}</li>`)}</ul></div>${phone}${alone.length === 0 ? null : html`<h3 class="wf-h4">Without a link</h3><ul class="gl-side">${alone.map((g) => html`<li>${node(g)}</li>`)}</ul>`}` });
}

// ---- a goal's form ------------------------------------------------------------------------------------------------------------

const box = (list, value, words, on) => html`<label class="wf-check"><input type="checkbox" data-in-list="${list}" name="${list}" value="${value}"${on ? html` checked` : null}> ${words}</label>`;
const group = (words, hint, boxes) => (boxes.length === 0 ? null : html`<p class="field__l">${words}</p><div class="ae-tools" role="group" aria-label="${words}">${boxes}</div>${hint === null ? null : html`<p class="field__hint">${hint}</p>`}`);
/**
 * What a link filled in of a new goal (issue #1912), `{ name, why, day, label }`, and what of it could not be: a day that has gone by, a goal or a
 * project that is not there, or that could not be read. Said, because a field that is empty or not ticked reads as if the link never named it. `filled` whether it
 * holds a goal's words: the console's own links name a project or a goal alone.
 */
function linked(view, { goals, projects, known, today }) {
  const q = view.query ?? {};
  const past = q.day !== undefined && dayNumberOf(q.day) < today;
  const not = [
    past ? "Its day has gone by, so By is empty. Pick another." : null,
    q.helps !== undefined && !goals.some((g) => g.id === q.helps) ? (view.data.goals.newer > 0 ? "The goal it was to help is not shown here: it is not there, was ended, or a newer release of pi-dispatch wrote it." : "The goal it was to help is not there, or was ended.") : null,
    q.project !== undefined && !projects.some((p) => p.id === q.project) ? (known ? "The project it names is not there." : "The projects could not be read, so the one it names is not ticked.") : null,
  ].filter((words) => words !== null);
  return { name: q.name, why: q.why, label: q.label, own: past ? undefined : q.day, not, filled: GOAL_LINK_FIELDS.some((key) => q[key] !== undefined) };
}
/** The fields of a goal, to make one or to change `g`. Every field is sent, and an empty one goes. */
export function goalForm(view, g = null, { parts: open = false } = {}) {
  const id = g === null ? "wgn" : "wgc";
  const goals = live(goalsOf(view) ?? []);
  const projects = Array.isArray(view.data.snapshot?.projects?.projects) ? view.data.snapshot.projects.projects : [];
  const { today } = view.data.goals;
  const link = g === null ? linked(view, { goals, projects, known: Array.isArray(view.data.snapshot?.projects?.projects), today }) : null;
  const given = g ?? { ...link, helps: [], parts: [], named: typeof view.query?.project === "string" ? [view.query.project] : [], ...(isGoalId(view.query?.helps) && { helps: [view.query.helps] }) };
  const field = (key, label, hint, more) => ui.field({ label, id: `${id}-${key}`, hint, control: ui.input({ id: `${id}-${key}`, name: key, sendsEmpty: true, ...(hint === null ? {} : { describedBy: `${id}-${key}-hint` }), ...more }) });
  const helps = goals.filter((x) => x.id !== g?.id && (g === null || !x.helps.includes(g.id)));
  // A part or a project that is gone from projects.json stays on the goal until a person takes it off.
  const parts = [...projects.flatMap((p) => partsOf(p).map((part) => [`${p.id}/${part.id}`, `${part.name} of ${p.id}`])), ...given.parts.filter((p) => !projects.some((x) => x.id === p.project && partsOf(x).some((y) => y.id === p.part))).map((p) => [`${p.project}/${p.part}`, `${p.part} of ${p.project}, which is gone`])];
  const chosen = new Set(given.parts.map((p) => `${p.project}/${p.part}`));
  const own = g === null ? null : html`<input type="hidden" name="goal" value="${g.id}">`;
  return html`<form class="act wf-cardform" data-action="${g === null ? "goal-make" : "goal-change"}" autocomplete="off">${own}${link === null ? null : html`${link.filled ? note(W.linked) : null}${link.not.map((words) => say(words, "attention", "fix"))}`}${field("name", "Name", null, { value: given.name ?? "", maxlength: GOAL_NAME_MAX, required: true })}${field("why", "What it is for", "One sentence. It stands on the goal's page and on the map.", { value: given.why ?? "", maxlength: GOAL_WHY_MAX })}${field("day", "By", "Leave it empty for a goal with no day.", { type: "date", value: given.own ?? "", min: g === null ? new Date(today * DAY_MS).toISOString().slice(0, 10) : null })}${group("It helps", `A goal can help several others, and has at most ${GOAL_SUBGOALS_MAX} subgoals. Goals go three levels deep.`, helps.map((x) => box("helps", x.id, x.name, given.helps.includes(x.id))))}<details class="wf-fold"${open || given.parts.length > 0 || given.named.length > 0 || given.label !== undefined ? html` open` : null}><summary>${ui.icon("chev-r", { size: "sm" })}<b>What belongs to it</b><span>parts, projects or a label; you can also give it a task yourself</span></summary><div class="wf-fold__b">${group("Parts", "It is completed when each of them works and its tasks are done. A task of a part is for this goal.", parts.map(([key, words]) => box("parts", key, words, chosen.has(key))))}${group("Whole projects", "What is in Now and Next of a project counts for it, until tasks there have a goal of their own.", projects.map((p) => box("projects", p.id, p.id, given.named.includes(p.id))))}${field("label", "Label", "Every open task with this label on the forge is for this goal.", { value: given.label ?? "", maxlength: GOAL_LABEL_TYPED_MAX })}</div></details><div class="tk__acts">${ui.btn({ type: "submit", kind: ["primary", "sm"], icon: "eye", label: g === null ? "Preview the goal" : "Preview the change" })}</div></form>`;
}
export function goalsNew(view) {
  if (view.query?.form !== "new" || goalsOf(view) === null || !changesOffered(view)) return null;
  return card({ title: W.make, end: html`<a class="link" href="${isGoalId(view.query?.helps) ? `${hrefOf("goal", { id: view.query.helps })}#p-wgd-rest` : at(view, { form: null })}">Close</a>`, body: goalForm(view) });
}
export function goalsWhen(view) {
  if (goalsOf(view) === null) return null;
  const operator = operatorOf(view);
  return card({ title: W.when, body: html`<details class="wf-fold"><summary>${ui.icon("chev-r", { size: "sm" })}<b>What each mark means</b></summary><div class="wf-fold__b"><ul class="cl">${GOAL_MOVES.map(([state, words]) => html`<li class="gm-n">${goalMark(state, operator)}<span><b>${stateWord(state, operator)}</b><small>${words}</small></span></li>`)}</ul>${line(W.whenFoot)}</div></details>` });
}

/** The page's own sentence under its title: how many need a person and how many are late. */
export function goalsHeadline(view) {
  const goals = goalsOf(view);
  if (goals === null) return "The goals could not be read.";
  const mine = live(goals);
  if (mine.length === 0) return W.sub;
  const [you, late] = [mine.filter(inFilter.you).length, mine.filter(isLate).length];
  const parts = [you > 0 ? `${count(you)} ${operatorOf(view) ? (you === 1 ? "needs you" : "need you") : you === 1 ? "needs a person" : "need a person"}` : null, late > 0 ? `${count(late)} ${late === 1 ? "is" : "are"} late` : null].filter((w) => w !== null);
  return `${plural(mine.length, "goal")}${parts.length === 0 ? ", none late" : `: ${parts.join(", ")}`}.`;
}
/** With a form open the page has the goals and that form: what happened and what holds them up come back with Close. */
const beside = (draw) => (view) => (view.query?.form !== undefined && [goalsNew, goalsPiProposal, goalsPiMay].some((form) => form(view) !== null) ? null : draw(view));
export const GOALS_PANELS = Object.freeze([["p-wgl-time", (view) => (view.query?.view === "map" ? null : goalsTime(view))], ["p-wgl-map", (view) => (view.query?.view === "map" ? goalsMap(view) : null)], ["p-wgl-new", goalsNew], ["p-wgl-proposal", goalsPiProposal], ["p-wgl-may", goalsPiMay], ["p-wgl-asked", beside(goalsAskedFor)], ["p-wgl-news", beside(goalsNews)], ["p-wgl-holds", beside(goalsHolds)], ["p-wgl-tips", beside(goalsPiTips)], ["p-wgl-when", beside(goalsWhen)]]);
export const GOALS_LAYOUT = Object.freeze(["p-wgl-time", "p-wgl-map", "p-wgl-new", "p-wgl-proposal", "p-wgl-may", "p-wgl-asked", { cls: "gl-2", items: ["p-wgl-news", { cls: "wf-stack", items: ["p-wgl-holds", "p-wgl-tips", "p-wgl-when"] }] }]);
