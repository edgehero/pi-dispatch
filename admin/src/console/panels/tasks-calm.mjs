/**
 * Tasks (issue #1706, the WorkTasksCalm card): what needs a person over the board of everything else pi works on. The board's own rules are
 * `task-board.mjs`'s and the words of a task `tasks.mjs`'s, which an automation's Tasks tab draws its six lanes with; here are the calm
 * lanes, how the tasks stand by goal, the row of tabs, the filters, and the task open beside the board.
 *
 * WHAT A CARD SAYS: its project, what it waits for or since when, its title, what pi does now, its goal and how far it is, and the one button
 * a person may press. Its number is on hover, and in place of the title for a reader who gets none. All else is on its task.
 *
 * WHAT A ROLE SEES is `tasks.mjs`'s rule: a viewer reads the lanes, the counts and the references, no title, no words of pi's, no goal's
 * name and no button.
 */
import { WORK_LANES } from "@edgehero/pi-dispatch/work-lanes";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { hrefOf } from "../addresses.mjs";
import { listed, shortRef, wholeRef } from "../../words.mjs";
import { leversHtml } from "../wait-words.mjs";
import { noStepLine } from "../../read-model.mjs";
import { whenShort } from "../../when-done.mjs";
import { SEARCH_MAX, SEARCH_PATH, TASK_SEARCH, TASK_SEARCH_VIEWER, projectsNamed, runsTake, taskMatcher } from "../search.mjs";
import { boardOf, cardOf, goalKeeps, goalsOfTask } from "../task-board.mjs";
import { SET_WORDS, setName, setRepos, setSay } from "../set-part.mjs";
import { setsOnBoard } from "../../work-set-view.mjs";
import { HOME_LANES } from "./frame.mjs";
import { count, plural, snapshotMissingText } from "./common.mjs";
import { TASK_OPEN_ANCHOR, hrefTo } from "./overview.mjs";
import { GOALS_UNREAD, NEED_ANCHOR, needKeyOf, needTaskOf, queueOf, rowTitle } from "./needs.mjs";
import { storyHtml } from "./task.mjs";
import { folderSaid } from "./folder-task.mjs";
import { FIX_MARK, NO_MARK, TASK_WORDS, actsOf, checksWords, closedWhileWorking, currentVerdict, doingWords, followUpOf, laneTime, listSay, mergeActs, progressOf, ptagOf, rejectionSaid, reviewSetFor, sayOf, stepWords, storyOf, taskStepOf, tasksBoard, titleOf, waitLine } from "./tasks.mjs";

/** The page's own words, exported for the ledger and the tests. */
export const CALM_TASK_WORDS = Object.freeze({
  board: "The board",
  byGoal: "On the board, by goal",
  goals: "Goals",
  noGoal: "No goal",
  allGoals: "All goals",
  allProjects: "All projects",
  open: "Open the task",
  asks: "It needs you",
  asksViewer: "It waits for a person",
  answer: "Answer it",
  read: "Read it",
});
/** How many goals the filter and the bars name; a page of Goals has them all. */
const GOALS_NAMED = 5;
const GOALS_PICKED = 3;
/** How many lines of what happened the open task tells here. */
const BESIDE_LINES = 5;
/** The lanes of the board, and the tone each has on a goal's bar. */
const CARD_TITLE = 90;
const LANES = Object.freeze(["line", "work", "review", "merge"]);

const operatorOf = (view) => view?.role === "operator";
const note = (body) => html`<p class="wf-sys__l">${body}</p>`;

/** This page's address with `over` put over what it was asked with. */
function calmHref(view, over = {}) {
  const { pick: _pick, do: _do, ...rest } = view?.query ?? {};
  return hrefTo(view, "tasks", { ...rest, ...over }) ?? hrefOf("tasks");
}
/** Where a card's task opens: beside the board, whose panel is named so that a phone goes to it. */
const openHref = (view, item) => `${calmHref(view, { open: item })}#${TASK_OPEN_ANCHOR}`;

/**
 * A change across repositories for this board, which has no lane for what needs a person (that stands in Needs you, each request as a row): one with
 * a part that does stands where the first of its other parts is, and says which part waits. With no other part in a lane it is no card, so that
 * what is merged of it is still in Done.
 */
const besideNeeds = (set) => {
  if (set.lane !== "you") return [set];
  const its = set.cards.map((card) => card.lane);
  const lane = LANES.find((l) => its.includes(l));
  return lane === undefined ? [] : [{ ...set, lane }];
};

/** What the calm board is asked with: the page's query, its goals, the changes across repositories, and the search by the reader's own rule. */
export function calmQuery(view) {
  const q = view.query ?? {};
  const sets = q.view === "list" ? [] : setsOnBoard(view.data?.workSets ?? null, view.data?.snapshot ?? null).flatMap(besideNeeds);
  const keep = typeof q.q === "string" ? { keep: taskMatcher(q.q, operatorOf(view) ? view.data?.workTitles?.titles ?? null : null) } : {};
  return { ...q, now: view.now, calm: q.view !== "list", goals: view.data?.goals ?? null, sets, ...keep };
}

// ---- the lanes ---------------------------------------------------------------------------------------------------------------------

/** The open goals by id that this reader may name: an operator's, since a goal's name is a person's words. */
const goalsBy = (view) => new Map((operatorOf(view) && Array.isArray(view.data?.goals?.goals) ? view.data.goals.goals : []).filter((g) => typeof g.name === "string" && g.ended === undefined).map((g) => [g.id, g]));
/** The goal a card names: the one that ends first, where a task is for more. */
function goalTag(view, item) {
  const by = goalsBy(view);
  const its = goalsOfTask(view.data?.goals ?? null, item).map((id) => by.get(id)).filter((g) => g !== undefined).sort((a, b) => ((a.day ?? "9999") < (b.day ?? "9999") ? -1 : 1));
  return its.length === 0 ? null : html`<span class="gtg">${ui.icon("flag", { size: "sm" })}${its[0].name}${its.length > 1 ? html` and ${count(its.length - 1)} more` : null}</span>`;
}

/** How far a running task is, as a thin bar with its words for a reader who does not see it. */
const barHtml = ({ at, of, words }) => html`<svg class="tcp" height="5" role="img" aria-label="${words}"><rect class="tcp__b" width="100%" height="5" rx="2.5"/><rect class="tcp__f" width="${(Math.min(1, at / of) * 100).toFixed(0)}%" height="5" rx="2.5"/></svg>`;

/** What a card says of a run at work: `{ small, now, bar }`. */
function workSays(card, view) {
  const operator = operatorOf(view);
  const p = progressOf(view, card.jobs[0]);
  const step = taskStepOf(p, operator);
  const back = followUpOf(card, view);
  const closed = closedWhileWorking(card);
  const idle = noStepLine(p, view.now);
  const now = closed ?? (back !== null ? (operator ? back.text : back.tries) : operator ? doingWords(p, step) : step === null ? null : stepWords(step));
  // How long it still goes on, where enough like it are done to say (issue #1699); else how long it has.
  const when = idle !== null ? null : whenShort(view.data?.taskTimes?.byItem?.[card.item] ?? null, "goes", view.now);
  return { small: idle ?? when ?? laneTime(card, view), now, late: closed !== null || idle !== null, bar: back !== null ? { at: back.f.try, of: back.f.of, words: back.tries } : step?.at ? { at: step.at, of: step.of, words: stepWords(step) } : null };
}

/** How a task in review stands, in a few words: what its pull request waits for, or what is wrong with it. Its task says the rest. */
function reviewSays(card, view) {
  if (card.folder) return folderSaid(card)?.text ?? null;
  if (card.pr === null) return "not looked at yet";
  const rejected = rejectionSaid(card, view);
  const says = rejected.length > 0 && card.review === "none" ? rejected[0]
    : card.pr.draft === true ? "a draft"
      : card.checks?.state === "pending" ? "checks running"
        : card.checks?.state === "failed" ? "checks failed"
          : currentVerdict(card) === null && card.checks?.state === "passed" && card.pr.ours === true && reviewSetFor(card, view) !== null ? "its review is next"
            : card.measured === false || card.review === "unknown" ? "its review is not known"
              : card.review === "approved" ? "approved" : card.review === "changes-requested" ? "changes requested" : "review pending";
  return card.pr.ours === false ? `a person's, ${says}` : says;
}
/** Why a task is ready to merge, in a few words: what a person chose, its gate's word, or its checks. */
const mergeSays = (card) => card.followUp?.word === "stopped" && card.followUp.end?.choice === "merge" ? TASK_WORDS.asItIs : card.gate?.outcome === "waiting" ? "merges by itself" : card.checks?.state === "passed" ? "checks passed" : card.review === "approved" ? "approved" : checksWords(card.checks);

/** A title on a card: at most `CARD_TITLE` characters, for its task has it whole. */
const cardTitle = (text) => ([...text].length <= CARD_TITLE ? text : `${[...text].slice(0, CARD_TITLE).join("").trimEnd()}…`);

/** One card of the calm board. */
function cardHtml(card, view, lane) {
  const s = view.data.snapshot;
  const title = titleOf(view, card.item);
  const ref = shortRef(card.item);
  let small = null;
  let more = null;
  let now = null;
  let bar = null;
  let acts = null;
  let mark = null;
  if (lane === "work") {
    const got = workSays(card, view);
    ({ small, bar } = got);
    now = got.now === null ? null : html`<small class="tc__n${got.late ? " tc__n--late" : ""}">${got.now}</small>`;
  } else {
    const say = sayOf(card, view, { solid: false, note: false });
    small = lane === "review" ? reviewSays(card, view) : lane === "merge" ? mergeSays(card) : say.text;
    more = say.under ?? null;
    acts = say.tail ?? say.acts ?? null;
    mark = say.mark === FIX_MARK ? FIX_MARK : null;
  }
  return html`<li${acts === null ? null : html` data-slot-here`}><a class="tc-c${view.query?.open === card.item ? " tc-c--open" : ""}" href="${openHref(view, card.item)}" title="${wholeRef(card.item)}${title !== null && cardTitle(title) !== title ? `: ${title}` : ""}"><span class="tc__t">${mark}${ptagOf(card.project, s)}${small === null ? null : html`<small>${small}</small>`}</span><b>${title === null ? ref : cardTitle(title)}</b>${more === null ? null : html`<small>${more}</small>`}${now}${goalTag(view, card.item)}${bar === null ? null : barHtml(bar)}</a>${acts === null ? null : html`<div class="tc__a">${acts}</div>`}</li>`;
}

/** A change across repositories as its one card (issue #1319): how many parts, how the whole stands; each part is on its task. */
function setCard(set, view) {
  const say = setSay(set, { operator: operatorOf(view) });
  const title = set.parts.map((p) => (p.ref === null ? null : titleOf(view, p.ref.toLowerCase()))).find((t) => t !== null) ?? null;
  const first = set.cards[0];
  const open = set.cards.some((card) => card.item === view.query?.open);
  // That some parts are ready and some are not is its number; a sentence stands here for what a person has to know.
  const waits = set.asks.length === 0 ? null : `${listed(set.asks.map(shortRef))} ${set.asks.length === 1 ? "needs" : "need"} ${operatorOf(view) ? "you" : "a person"}`;
  const plain = set.why === null && set.state !== "partly" && !set.all && !set.parts.some((p) => p.word === "closed");
  return html`<li><a class="tc-c${open ? " tc-c--open" : ""}" href="${openHref(view, first.item)}" title="${set.parts.map((p) => (p.ref === null ? "a part" : shortRef(p.ref))).join(", ")}"><span class="tc__t">${say.tone === "failed" ? FIX_MARK : null}${ptagOf(set.project, view.data.snapshot)}<small>${plural(set.parts.length, "part")}, ${count(set.ready)} ready</small></span><b>${title === null ? setName(set) : `${cardTitle(title)}, in ${listed(setRepos(set))}`}</b>${waits === null ? null : html`<small>${waits}</small>`}${plain ? null : html`<small${say.tone === "failed" ? html` class="tc__n tc__n--late"` : null}>${say.text}</small>`}${goalTag(view, first.item)}</a></li>`;
}

/** One lane: its name and number, its first cards and how many more. On a phone it folds to its name, and Working is open. */
function laneHtml(lane, board, view) {
  const l = board.lanes[lane];
  const w = HOME_LANES[lane];
  const cards = [...(l.sets ?? []).map((set) => setCard(set, view)), ...l.cards.map((card) => cardHtml(card, view, lane))];
  const all = view.query?.all === lane;
  const at = (over) => `${calmHref(view, { ...over, open: null })}#lane-${lane}`;
  const more = all ? html`${l.more > 0 ? note(`And ${count(l.more)} more. Pick a project to see them.`) : null}<a class="cl-more" href="${at({ all: null })}">Show fewer</a>` : l.more > 0 ? html`<a class="cl-more" href="${at({ all: lane })}">${count(l.more)} more</a>` : null;
  const apart = (l.apart ?? []).map((a) => html`<small>${count(a.n)} ${a.n === 1 ? "is" : "are"} on a card in ${HOME_LANES[a.lane].name}</small>`);
  const head = html`${ui.icon(w.icon, { size: "sm" })}${w.name}<b>${count(l.total)}</b>`;
  const list = cards.length === 0 ? null : html`<ul>${cards}</ul>`;
  // The box folds the lane on a phone and does nothing on a wide window, where every lane stands open; it works with no script.
  return html`<section class="tln${lane === "done" ? " tln--flat" : ""}${all ? " tln--all" : ""}" id="lane-${lane}" aria-label="${w.name}, ${count(l.total)}"><h3 class="tln__h tone-${w.tone}">${head}</h3><label class="tln__x"><input type="checkbox" data-fold="${lane}"${lane === "work" || all ? html` checked` : null}><span class="sr">Show ${w.name}</span>${ui.icon("chev", { size: "sm" })}</label><div class="tln__b">${apart}${list}${more}</div></section>`;
}

/** `p-wtc-board`: the lanes beside Needs you, and Done flat under them; or every task as a list (`?view=list`). */
export function calmBoard(view) {
  const s = view?.data?.snapshot ?? null;
  const box = (body) => html`<div class="wf-card"><div class="wf-card__h"><h2>${CALM_TASK_WORDS.board}</h2></div>${body}</div>`;
  if (s === null) return box(note(snapshotMissingText(view)));
  if (view.query?.view === "list") return tasksBoard({ ...view, query: calmQuery(view) });
  const board = boardOf(s, calmQuery(view));
  if (board === null) return box(note(TASK_WORDS.unread));
  const q = view.query ?? {};
  const words = typeof q.q === "string" ? q.q : null;
  const byTitle = operatorOf(view) && Boolean(view.data?.workTitles?.titles);
  const filtered = typeof q.project === "string" || typeof q.who === "string" || typeof q.goal === "string";
  const notes = [
    board.read === "partial" ? TASK_WORDS.partial : null,
    operatorOf(view) && view.data?.workTitles?.unreachable === true ? (words === null ? TASK_WORDS.titlesUnread : TASK_WORDS.searchTitlesUnread) : null,
    view.data?.workSets?.state === "unread" ? SET_WORDS.unread : null,
  ].filter((x) => x !== null).map(note);
  // Nor where the page is asked for one goal and the goals were not read: which tasks are its own is then not known.
  if (typeof q.goal === "string" && !Array.isArray(view.data?.goals?.goals)) return box(html`${notes}${note(GOALS_UNREAD)}`);
  // Over lanes read in part there is no "no task": the part that was not read may hold some.
  if (board.total === 0 && board.read !== "partial") {
    const every = html` <a class="link" href="${calmHref(view, { project: null, goal: null, who: null, q: null, all: null, open: null })}">${TASK_WORDS.showEvery}</a>`;
    const [title, text] = board.of === 0 ? [TASK_WORDS.emptyTitle, TASK_WORDS.emptyText] : words === null ? [TASK_WORDS.filteredTitle, html`${TASK_WORDS.filteredText}${every}`] : [TASK_WORDS.searchedTitle, html`${TASK_WORDS[`${byTitle ? "searchedText" : "searchedNumber"}${filtered ? "In" : ""}`]}${every}`];
    return box(html`${notes}<article class="stt">${NO_MARK}<div><b>${title}</b><p>${text}</p></div></article>`);
  }
  return box(html`${notes}<div class="lns" data-slot-above>${LANES.map((lane) => laneHtml(lane, board, view))}</div>${board.lanes.done.total === 0 ? null : laneHtml("done", board, view)}`);
}

// ---- by goal -------------------------------------------------------------------------------------------------------------------------

/** How many tasks of each lane before Done stand for each goal, the ones the filters leave: `[{ goal, lanes, total }]`, the most first, `goal` null for none. */
function byGoal(view) {
  const cards = view.data?.snapshot?.work?.cards ?? null;
  const by = goalsBy(view);
  if (cards === null || by.size === 0) return [];
  const { project = null, goal = null, q = null } = view.query ?? {};
  const named = typeof q === "string" ? taskMatcher(q, view.data?.workTitles?.titles ?? null) : null;
  const rows = new Map();
  for (const lane of WORK_LANES.filter((l) => l !== "done")) for (const card of Array.isArray(cards[lane]) ? cards[lane] : []) {
    const ids = goalsOfTask(view.data.goals, card.item);
    if ((project !== null && card.project !== project) || !goalKeeps(goal, ids) || (named !== null && !named(card))) continue;
    for (const id of ids.length === 0 ? [null] : ids) {
      const row = rows.get(id) ?? { goal: by.get(id) ?? null, lanes: {}, total: 0 };
      row.lanes[lane] = (row.lanes[lane] ?? 0) + 1;
      row.total += 1;
      rows.set(id, row);
    }
  }
  const goals = [...rows.values()].filter((r) => r.goal !== null).sort((a, b) => b.total - a.total || ((a.goal.day ?? "9999") < (b.goal.day ?? "9999") ? -1 : 1));
  return goals.length === 0 ? [] : [...goals, ...(rows.has(null) ? [rows.get(null)] : [])];
}

/** `p-wtc-goals`: one bar for each goal, split by lane in the lanes' own colours. Empty where nobody named a goal, or for a reader who gets no name. */
export function boardGoals(view) {
  if (view.query?.view === "list") return html``;
  const rows = byGoal(view);
  if (rows.length === 0) return html``;
  const goals = rows.filter((r) => r.goal !== null);
  const drawn = [...goals.slice(0, GOALS_NAMED), ...rows.filter((r) => r.goal === null)];
  const most = Math.max(...drawn.map((r) => r.total));
  const bar = ({ goal, lanes, total }) => {
    const name = goal === null ? CALM_TASK_WORDS.noGoal : goal.name;
    let x = 0;
    const parts = ["you", ...LANES].filter((lane) => lanes[lane] > 0);
    const rects = parts.map((lane) => {
      const w = (lanes[lane] / most) * 100;
      const at = x;
      x += w;
      return html`<rect class="hb-s tone-${HOME_LANES[lane].tone}" x="${at.toFixed(1)}%" width="${Math.max(0.6, w - 0.6).toFixed(1)}%" height="14" rx="4"><title>${HOME_LANES[lane].name}: ${count(lanes[lane])}</title></rect>`;
    });
    return html`<li><span>${goal === null ? name : html`<a href="${calmHref(view, { goal: goal.id, open: null })}">${name}</a>`}</span><svg height="14" role="img" aria-label="${name}: ${parts.map((lane) => `${count(lanes[lane])} ${HOME_LANES[lane].name.toLowerCase()}`).join(", ")}">${rects}</svg><b>${count(total)}</b></li>`;
  };
  return html`<div class="wf-card"><div class="wf-card__h"><h2>${CALM_TASK_WORDS.byGoal}</h2><span class="wf-card__end"><a class="link" href="${hrefOf("goals")}">${goals.length > GOALS_NAMED ? `All ${count(goals.length)} goals` : CALM_TASK_WORDS.goals}</a></span></div><ul class="hb hb--wide">${drawn.map(bar)}</ul></div>`;
}

// ---- above the board ----------------------------------------------------------------------------------------------------------------

/** The one row of tabs: Board, Needs you, List and Timeline, each keeping the project and the goal that are picked. */
export function taskViews(view) {
  const q = view?.query ?? {};
  const kept = view.page === "tasks" || view.page === "parked" ? { project: q.project ?? null, goal: q.goal ?? null, q: q.q ?? null } : {};
  // Who works on a task narrows the board and the list; what needs a person has no such filter.
  const board = { ...kept, who: view.page === "tasks" ? q.who ?? null : null };
  const tab = (href, icon, label, on) => html`<a href="${href}"${on ? html` aria-current="page"` : null}>${icon === null ? null : ui.icon(icon, { size: "sm" })}${label}</a>`;
  const at = view.page === "tasks" ? (q.view === "list" ? "list" : "board") : ["parked", "answer-rules", "fault"].includes(view.page) ? "needs" : null;
  return html`<nav class="wf-views" aria-label="Task views">${tab(hrefTo(view, "tasks", board) ?? hrefOf("tasks"), "layers", TASK_WORDS.board, at === "board")}${tab(hrefTo(view, "parked", kept) ?? hrefOf("parked"), null, HOME_LANES.you.name, at === "needs")}${tab(hrefTo(view, "tasks", { ...board, view: "list" }) ?? hrefOf("tasks"), "runs", TASK_WORDS.list, at === "list")}${tab(hrefTo(view, "projects-timeline") ?? hrefOf("projects-timeline"), "clock", TASK_WORDS.timeline, false)}</nav>`;
}

/** The goals the filter offers: the ones with a task on the board, the first to end first, and the one that is picked. */
function goalPicks(view) {
  const by = goalsBy(view);
  const cards = view.data?.snapshot?.work?.cards ?? null;
  if (by.size === 0 || cards === null) return [];
  const seen = new Set(WORK_LANES.flatMap((lane) => (Array.isArray(cards[lane]) ? cards[lane] : [])).flatMap((card) => goalsOfTask(view.data.goals, card.item)));
  const all = [...by.values()].filter((g) => seen.has(g.id) || g.id === view.query?.goal).sort((a, b) => ((a.day ?? "9999") < (b.day ?? "9999") ? -1 : 1));
  const first = all.slice(0, GOALS_PICKED);
  const picked = all.find((g) => g.id === view.query?.goal) ?? null;
  return picked === null || first.includes(picked) ? first : [...first, picked];
}

/**
 * What a search on this page (issue #1449) finds elsewhere, one line: the projects its words name, and the same search on Runs where that
 * page takes the words. Null where there is neither.
 */
function elsewhere(view, words) {
  const named = projectsNamed(view.data?.snapshot ?? null, words);
  const projects = named.slice(0, 5).map(({ id, name }, i) => html`${i === 0 ? "" : ", "}<a class="link" href="${hrefTo(view, "project-home", { id })}">${id}</a>${name === null || name === id ? "" : ` (${name})`}`);
  const runs = runsTake(words) ? html`<a class="link" href="${hrefTo(view, "runs", { q: words })}">Search runs for the same words</a>` : null;
  return projects.length === 0 && runs === null ? null : note(html`${projects.length === 0 ? null : html`Projects: ${projects}${named.length > 5 ? html` and <a class="link" href="${hrefTo(view, "projects")}">${count(named.length - 5)} more</a>` : null}${runs === null ? "" : ". "}`}${runs}`);
}

/** Under the title: the tabs, then one row that narrows the board and Needs you alike, each a link. Who works on it is the board's and the list's. */
export function calmTools(view) {
  const q = view?.query ?? {};
  const s = view?.data?.snapshot ?? null;
  const page = view.page === "parked" ? "parked" : "tasks";
  const at = (over) => { const { pick: _p, open: _o, do: _d, part: _n, kind: _k, all: _a, ...rest } = q; return hrefTo(view, page, { ...rest, ...over }) ?? hrefOf(page); };
  const declared = Array.isArray(s?.projects?.projects) ? s.projects.projects.map((p) => p?.id).filter((id) => typeof id === "string") : [];
  const seen = boardOf(s, {})?.projects ?? [];
  const names = [...declared, ...seen.filter((id) => !declared.includes(id)).sort()];
  const projects = names.length === 0 ? null : ui.seg([{ label: CALM_TASK_WORDS.allProjects, href: at({ project: null }), on: !q.project }, ...names.map((id) => ({ label: id, href: at({ project: id }), on: q.project === id }))], { label: "Project" });
  const chip = (label, href, on) => html`<a class="chip${on ? " chip--on" : ""}" href="${href}"${on ? html` aria-current="true"` : null}>${label}</a>`;
  const picks = goalPicks(view);
  const goals = picks.length === 0 && !q.goal ? null : html`<div class="gl-pick" role="group" aria-label="Goal">${chip(CALM_TASK_WORDS.allGoals, at({ goal: null }), !q.goal)}${picks.map((g) => chip(g.name, at({ goal: g.id }), q.goal === g.id))}${chip(CALM_TASK_WORDS.noGoal, at({ goal: "none" }), q.goal === "none")}</div>`;
  const who = page !== "tasks" ? null : ui.seg([{ label: TASK_WORDS.everyone, href: at({ who: null }), on: !q.who }, { label: TASK_WORDS.pi, href: at({ who: "pi" }), on: q.who === "pi" }, { label: TASK_WORDS.people, href: at({ who: "people" }), on: q.who === "people" }], { label: "Who works on it" });
  const searched = typeof q.q !== "string" ? null : html`<p class="flt-q">${ui.fchip({ label: "Search", value: q.q, href: at({ q: null }) })}</p>`;
  const search = ui.searchForm({ action: SEARCH_PATH, max: SEARCH_MAX, ...(view.role === "operator" ? TASK_SEARCH : TASK_SEARCH_VIEWER), value: q.q ?? null, cls: "flt-s" });
  return html`${search}<div class="wf-stack flt-w" data-narrow>${taskViews(view)}${projects === null && goals === null && who === null ? null : html`<div class="flt">${projects}${goals}${who}</div>`}${searched}${typeof q.q === "string" && page === "tasks" ? elsewhere(view, q.q) : null}</div>`;
}

// ---- the task open beside the board -------------------------------------------------------------------------------------------------------

/** What stands in Needs you for a task, or null: then it is read there, and nothing opens beside the board for it. */
export function needOfOpen(view) {
  const open = view?.query?.open ?? null;
  if (open === null || view.query?.view === "list" || !view.data?.snapshot) return null;
  const got = queueOf(view);
  return got === null ? null : [...got.items, ...got.council].find((it) => needTaskOf(view, it) === open) ?? null;
}

const STEP_LOOK = Object.freeze({ done: ["done", "done"], now: ["now", "running"], next: ["to", "clock"] });
/** `p-wtc-one`: one task beside the board: where it stands, its steps, what happened last, and its buttons; its own page has the rest. */
export function taskBeside(view) {
  const item = view?.query?.open ?? null;
  if (item === null || needOfOpen(view) !== null) return html``;
  const s = view.data?.snapshot ?? null;
  const operator = operatorOf(view);
  const card = cardOf(s, item);
  const task = view.data?.task ?? null;
  const record = task?.work?.record ?? null;
  const project = card?.project ?? record?.project ?? null;
  const close = html`<a class="roundbtn wf-x" href="${calmHref(view, { open: null })}" aria-label="Close">${ui.icon("failed", { size: "sm" })}</a>`;
  const title = titleOf(view, item);
  const top = html`<div class="wf-panel__top" id="${TASK_OPEN_ANCHOR}">${ptagOf(project, s)}${goalTag(view, item)}${title === null ? null : html`<span class="tk__ref" title="${wholeRef(item)}">${shortRef(item)}</span>`}${close}</div><h2 class="wf-panel__t"${title === null ? html` title="${wholeRef(item)}"` : null}>${title ?? shortRef(item)}</h2>`;
  const page = ui.btn({ href: hrefTo(view, "task", { item }), kind: ["sm", "ghost"], icon: "chev-r", label: CALM_TASK_WORDS.open });
  const need = queueOf(view)?.items.find((it) => needTaskOf(view, it) === item) ?? null;
  if (card === null && record === null && need === null) return html`${top}${note(s === null ? snapshotMissingText(view) : task?.work?.unread ? TASK_WORDS.recordUnread : s.work?.read === "whole" ? "This task is not on the board: nothing runs, waits or asks on it, and no pull request of it is open or ended in the last 24 hours." : TASK_WORDS.unread)}<div class="wf-panel__acts">${page}</div>`;
  const lane = need !== null ? HOME_LANES.you : card === null ? null : HOME_LANES[card.lane];
  const time = card === null ? null : laneTime(card, view);
  const said = need !== null ? html`<b>${operator ? CALM_TASK_WORDS.asks : CALM_TASK_WORDS.asksViewer}</b>${operator ? html`: ${rowTitle(view, need)}` : null}`
    : card === null ? html`<b>${s?.work?.read === "whole" ? "Not on the board" : "Not known: the board was not read whole"}</b>`
      : card.lane === "work" ? html`<b>${workSays(card, view).now ?? HOME_LANES.work.name}</b>${time === null ? null : ` · ${time}`}`
        : card.lane === "line" ? html`<b>${waitLine(card, view).text}</b>${time === null ? null : ` · ${time}`}`
          // In Needs you though nothing waits for a person now: its question was answered a moment ago, or was not read.
          : card.lane === "you" ? html`${listSay(card, view, queueOf(view)?.items ?? []).text}`
          : html`<b>${sayOf(card, view, { solid: false }).text}</b>${time === null || card.lane === "done" ? null : ` · ${time}`}`;
  const now = said === null ? null : html`<p class="wf-now tone-${lane?.tone ?? "idle"}">${ui.icon(lane?.icon ?? "layers", { size: "sm" })}<span>${said}</span></p>`;
  const p = card?.lane === "work" ? progressOf(view, card.jobs[0]) : null;
  const step = p === null ? null : taskStepOf(p, operator);
  const steps = !Array.isArray(step?.list) ? null : html`<ol class="sp sp--down">${step.list.map((x) => { const [cls, icon] = STEP_LOOK[x.state]; return html`<li class="sp__s${cls === "done" ? "" : ` sp__s--${cls}`}"${x.state === "now" ? html` aria-current="step"` : null}><i>${ui.icon(icon, { size: "sm" })}</i><b>${x.state === "done" ? html`<span class="sr">done: </span>` : null}${x.name}</b></li>`; })}</ol>`;
  const lines = storyOf(card, record, view, { max: BESIDE_LINES });
  const answer = need === null ? null : ui.btn({ href: `${calmHref(view, { open: null, view: null, pick: needKeyOf(need) })}#${NEED_ANCHOR}`, kind: operator ? ["sm", "answer"] : ["sm"], icon: "comment", label: operator ? CALM_TASK_WORDS.answer : CALM_TASK_WORDS.read });
  const acts = card === null || need !== null ? [] : actsOf(card, view);
  const idle = p === null ? null : noStepLine(p, view.now);
  // What a person can do about the wait, where the card has no button for it.
  const levers = card?.lane !== "line" || need !== null ? null : leversHtml(waitLine(card, view).ex?.levers?.filter((l) => l.kind === "page") ?? [], { href: (name, query) => hrefTo(view, name, query), operator });
  return html`${top}${now}${levers === null ? null : note(levers)}${idle === null ? null : note(idle)}${steps}${task?.work?.unread ? note(TASK_WORDS.recordUnread) : null}${lines.length === 0 ? null : storyHtml(lines, view)}${card?.lane === "merge" ? mergeActs(card, view, false) : null}<div class="wf-panel__acts" data-slot-here>${answer}${acts}${page}</div>`;
}
