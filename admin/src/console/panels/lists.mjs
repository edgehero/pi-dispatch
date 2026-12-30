/**
 * Projects > Lists (`/projects/lists`) as the WorkListsCalm card draws it (issue #1720): what comes first over several projects.
 * A central list (`INT-ROADMAP-STATE` "Central lists", the worker's roadmap-lists.mjs) is a roadmap that is no one project's, such
 * as "Launch" across web, api and billing.
 *
 * WHAT IT DRAWS, in the card's panels and order. The list the address names (`?id=`, else the first) as its four lanes
 * (`p-wlc-board`), each task by its title with its project and its marks, a switch to the other lists above them; what changed
 * (`p-wlc-changed`), each line with its Undo, beside who may move its tasks (`p-wlc-who`); and The rest of it (`p-wlc-rest`): what is
 * not on the list, every list as a table, and the list's own facts with Delete. Add a list stands in the page's head and Change in
 * the head of Who may move its tasks, each the summary of the fold that holds its form, so each is one control.
 *
 * A TASK BY ITS TITLE. A list holds references alone and the roadmap store keeps no issue text, so an operator's load reads the
 * title of each task the page names from where pi-dispatch keeps them (`listTitles`, `workTitles`). A task it never worked on has none
 * there, and stands by its reference. No title reaches a viewer, an agent's token or the Assistant: it is a stranger's text.
 *
 * WHO SEES WHAT (REQ-CONSOLE-SECURITY). As on a project's roadmap, the goals are a person's own words, an operator's to read; a
 * viewer reads that a list has some. An agent's token reads its copy of the data (`agentListOf`), which holds neither a list's
 * name nor its goals, so its page names each list by its id. The forms, the Move menus and the board's drag are an operator's on
 * a console that takes changes; a viewer and a read-only console get the same lanes and none of them. A phone gets each task's
 * Move menu and no drag, as on a project's board (script.mjs loads the drag above 760 px alone).
 *
 * WHO MOVES ITS TASKS (issue #1346). People, operators' agents and the fleet chat always do; its projects' jobs and always-on
 * automations (residents) do unless its declaration says `projectEdits: false`: the switch on the page, and the checkbox of the Add
 * and Change forms (a hidden false before it, so a form always sends it, as the goals' hidden field does).
 *
 * WRITES, each the action this page had before. Declaring, changing and deleting a list (`list-add`, `list-edit`, `list-delete`)
 * preview and confirm in the slot. A move on the board (a drop, a Move menu's button, an Add to a lane under Not on the list) is
 * the project board's: `list-move` previewed and confirmed by the page at once, the board drawn again in place
 * (`GET /api/roadmap/list-board`) with one line and its Undo, and the slot first only past the list's Now limit. A pin, and the
 * Undo of a line under What changed, preview in the slot.
 *
 * A LONG LANE shows its first `LIST_LANE_SHOWN` and a line that opens the rest (`.ll-more`): the stylesheet hides them and the page
 * still holds every row, so a drop at the end of what is seen lands right there, above the first hidden one.
 *
 * A GET WRITES NOTHING. The page reads with the service's default (`keep: false`): a project projects.json no longer names is left
 * out of the list and its note is drawn, and the drop is stored by the next confirm on that list.
 */
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { hrefOf } from "../addresses.mjs";
import { dayText, plural, snapshotMissingText, timeHtml } from "./common.mjs";
import { WITH_COUNCIL, itemStatuses, shortRefOf } from "../roadmap-status.mjs";
import { withItsCouncil, youOf } from "./project-list-parts.mjs";
import { ROADMAP_LANE_LABELS, ROADMAP_LANE_ORDER, ROADMAP_LANE_ROWS, writerText } from "./roadmap.mjs";
import { ROADMAP_PARTS, changeLines } from "./roadmap-tab.mjs";
import { wordsLoad } from "../project-pages-load.mjs";
import { projectSlot } from "./overview.mjs";
import { ROADMAP_GOALS_MAX } from "@edgehero/pi-dispatch/roadmap-plan";
import { ROADMAP_LIST_NAME_MAX, ROADMAP_LIST_NOW_LIMIT_MAX, ROADMAP_LIST_PROJECTS_MAX } from "@edgehero/pi-dispatch/roadmap-lists";

/** The page's own words, exported for the ledger and the tests (the WorkListsCalm card's, where it has them). */
export const LISTS_WORDS = Object.freeze({
  title: "Lists",
  sub: "One plan over several projects.",
  addList: "Add a list",
  which: "Which list",
  allTitle: "Every list",
  laneEmpty: "Empty.",
  move: "Move",
  undo: "Undo",
  noscript: "Moving and pinning need JavaScript, as every change on the console does.",
  notOn: "Not on the list",
  notOnSay: "Open tasks of its projects that no lane holds, as each project's last read has them. A project whose roadmap is off has none.",
  notOnNone: "Every open task of its projects is on a lane, or their roadmaps have not read any yet.",
  about: "About this list",
  aboutSub: "its id and goals",
  aboutSubAct: "its id, its goals, and Delete",
  aboutHow: "Its lanes are its own: no project's roadmap changes, and its Now starts nothing.",
  aboutMove: "Drag a task to move it, or use its round button.",
  deleteSay: "Deleting it takes its lanes, pins and log with it; the roadmap's audit file keeps what it was. No project's roadmap changes.",
  changedTitle: "What changed",
  changedNone: "Nothing has moved yet.",
  whoTitle: "Who may move its tasks",
  whoRow: "The projects' own automations",
  whoOn: "what you pinned stays until you unpin it",
  whoOnElse: "what a person pinned stays until it is unpinned",
  whoOff: "people, their agents and the Assistant still can",
  nowRow: "In Now at once",
  nowNone: "no limit",
  projectsRow: "Projects",
  change: "Change",
  noSuchList: "No such list",
  noChanges: "This console takes no changes",
  noChangesSay: "lists are changed on one that does",
});
const W = LISTS_WORDS;

/** What the Lists card says with no list declared, by who reads it (the No list yet state). */
export const LISTS_EMPTY_WORDS = Object.freeze({
  act: "A list is a roadmap across projects, such as Launch across web, api and billing. Declare one under Add a list: an id, a name and up to 10 projects.",
  readOnly: "A list is a roadmap across projects, such as Launch across web, api and billing. Lists are declared on a console that takes changes.",
  viewer: "A list is a roadmap across projects, such as Launch across web, api and billing. An operator declares one on this tab.",
});
/** What a viewer and an agent's token read in place of a list's goals. */
export const LIST_GOALS_HIDDEN = "This list has goals; they are shown to operators.";
/** The most tasks a lane shows before its line that opens the rest, and the most changes; a list, the most the switch above the lanes names. */
export const LIST_LANE_SHOWN = 4;
export const LIST_CHANGES_SHOWN = 3;
const LIST_SWITCH_MAX = 3;
const LIST_SWITCH_CHARS = 48;
/** Issue #1346: the forms' checkbox for `projectEdits`, its hint, and the note on a list's row when it is off. */
export const LIST_PROJECT_EDITS_LABEL = "Its projects' jobs and always-on automations may move and pin its items";
export const LIST_PROJECT_EDITS_HINT = "People, operators' agents and the Assistant always can.";
export const LIST_PROJECT_EDITS_OFF_NOTE = "its projects' jobs and always-on automations may not move its items";
/** The ids of Add a list's and Change's folds, which a link opens too (script.mjs, `openNamedFold`). */
export const LIST_ADD_ID = "wl-add";
export const LIST_CHANGE_ID = "wl-change";
export const LIST_ALL_ID = "wl-all";

const laneLabel = (lane) => ROADMAP_LANE_LABELS[lane] ?? (lane === null || lane === undefined ? "no lane" : String(lane));
const memberLabels = (project) => (Array.isArray(project?.members) ? project.members : []).map((m) => (typeof m === "string" ? m : m?.label)).filter((m) => typeof m === "string" && /^(github|gitlab|forgejo|azure):/.test(m));
// The roadmap's own parts (`ROADMAP_PARTS`, the Roadmap tab's), so a list's cards draw them one way with a project's: a card, a
// line the card says (`say`, its bold lead first, none here), a note and facts.
const { card, say, note, props } = ROADMAP_PARTS;
/** A control that opens its own form under it (bundle.css `.wl-open`): a fold whose summary is the button, or the head's link. */
const opens = (id, label, body, cls = "btn btn--sm") => html`<details class="wl-open" id="${id}"><summary class="${cls}">${label}</summary>${body}</details>`;
/** A mark under an item, the lanes' `wf-tag`, as the Roadmap tab draws its own (whose helper it does not export). */
const tag = (icon, words, title = null) => html`<span class="wf-tag"${title === null ? null : html` title="${title}"`}>${icon === null ? null : ui.icon(icon, { size: "sm" })}${words}</span>`;

const models = new WeakMap();

/** Everything the panels draw, worked out once per page. */
export function listsModel(view) {
  if (view && models.has(view)) return models.get(view);
  const operator = view?.role === "operator";
  const act = operator && view?.readOnly !== true;
  const s = view?.data?.snapshot ?? null;
  const pv = s?.projects ?? null;
  const projects = pv && !pv.unreadable && !pv.invalid && Array.isArray(pv.projects) ? pv.projects : null;
  const read = view?.data?.centralLists ?? null;
  const unreadable = read === null || Boolean(read.unreadable);
  const lists = !unreadable && Array.isArray(read.lists) ? read.lists : [];
  const chosen = view?.data?.listBoard ?? null;
  const id = typeof chosen?.id === "string" ? chosen.id : null;
  const board = chosen?.read ?? null;
  const list = board && !board.unreadable && !board.corrupt && board.list && !board.list.corrupt ? board.list : null;
  // Each reference short by every repository of the list's projects (`shortRefOf`): one rule across the list, so two
  // projects' items never read alike, and whole in its title.
  const members = [...new Set((list?.projects ?? []).flatMap((p) => memberLabels(projects?.find((x) => x?.id === p))))];
  const short = (ref) => shortRefOf(ref, members);
  const facts = list && Array.isArray(board.facts?.items) ? board.facts.items : [];
  const factOf = new Map(facts.map((i) => [i.ref, i]));
  const projectOf = (ref) => factOf.get(ref)?.project ?? (list?.projects ?? []).find((p) => memberLabels(projects?.find((x) => x?.id === p)).some((m) => ref.startsWith(`${m}#`) || ref.startsWith(`${m}!`))) ?? null;
  const roadmap = list && board.current?.roadmap ? board.current.roadmap : null;
  const pins = list && board.pins && typeof board.pins === "object" ? board.pins : {};
  // The open pull request that closes each item, as its project's last read says (as a project's lanes draw it).
  const pullOf = new Map();
  for (const i of facts) if (i?.kind === "pr") for (const c of Array.isArray(i.closes) ? i.closes : []) if (!pullOf.has(c)) pullOf.set(c, i.ref);
  // What each item is doing now, from the snapshot this page reads: a run's question or approval marks it, as the card's lanes
  // do. No resident's question: the item one names is the resident's own words, which this page does not read.
  const now = Number.isFinite(view?.data?.now) ? view.data.now : 0;
  const onList = new Set(ROADMAP_LANE_ORDER.flatMap((lane) => (Array.isArray(roadmap?.lanes?.[lane]) ? roadmap.lanes[lane] : []).map((e) => (lane === "notPlanned" ? e?.ref : e))));
  const statuses = list === null ? new Map() : itemStatuses(s, members, null, null, Number.isFinite(view?.now) ? view.now : now, (ref) => onList.has(ref));
  const lanes = {};
  for (const lane of ROADMAP_LANE_ORDER) {
    lanes[lane] = (Array.isArray(roadmap?.lanes?.[lane]) ? roadmap.lanes[lane] : []).map((e) => (lane === "notPlanned" ? e?.ref : e)).filter((ref) => typeof ref === "string").map((ref) => {
      const fact = factOf.get(ref) ?? null;
      return { ref, project: projectOf(ref), open: fact !== null, kind: fact?.kind ?? null, draft: fact?.draft === true, pinned: Object.hasOwn(pins, ref) ? pins[ref] : null, blockers: (fact?.blockedBy ?? []).filter((b) => factOf.has(b)), pull: pullOf.get(ref) ?? null, status: statuses.get(ref) ?? null };
    });
  }
  const onAny = new Set(ROADMAP_LANE_ORDER.flatMap((lane) => lanes[lane].map((i) => i.ref)));
  const notOn = facts.filter((i) => typeof i?.ref === "string" && !onAny.has(i.ref));
  const log = list && Array.isArray(board.log) ? board.log : [];
  const titles = operator && view?.data?.listTitles && typeof view.data.listTitles === "object" ? view.data.listTitles : {};
  const model = { operator, you: youOf(view), act, s, projects, unreadable, lists, id, board, list, members, short, titles, lanes, notOn, pins, log, now, roadmap, stored: list ? board.current : null };
  if (view) models.set(view, model);
  return model;
}

/** The references the page names a task by, for the load that reads their titles: every lane's, what no lane holds, and what changed. */
export function listRefs(board) {
  const lanes = board?.current?.roadmap?.lanes ?? {};
  const facts = (Array.isArray(board?.facts?.items) ? board.facts.items : []).flatMap((i) => [i?.ref, ...(Array.isArray(i?.blockedBy) ? i.blockedBy : [])]);
  const log = (Array.isArray(board?.log) ? board.log : []).flatMap((row) => [row?.ref, ...(Array.isArray(row?.changes) ? row.changes.map((c) => c?.ref) : [])]);
  return [...new Set([...ROADMAP_LANE_ORDER.flatMap((lane) => (Array.isArray(lanes[lane]) ? lanes[lane] : []).map((e) => (typeof e === "string" ? e : e?.ref))), ...log, ...facts])].filter((ref) => typeof ref === "string");
}

/** The most titles one load asks for. */
const LIST_TITLES_MAX = 300;

/** An operator's titles of the tasks the list drawn whole names (`data.listTitles`), by the reference as the page has it; none read, none kept. */
export async function loadListTitles(deps, { data, who, askedOr }) {
  if (!wordsLoad(who) || who?.chat === true || typeof deps.fleet?.workTitles !== "function") return;
  const refs = listRefs(data.listBoard?.read).slice(0, LIST_TITLES_MAX);
  if (refs.length === 0) return;
  const got = await askedOr(() => deps.fleet.workTitles(refs), { unreachable: true });
  // The titles' own keys are in small letters.
  const by = new Map(Object.entries(got?.titles ?? {}).map(([ref, title]) => [ref.toLowerCase(), title]));
  data.listTitles = Object.fromEntries(refs.map((ref) => [ref, by.get(ref.toLowerCase())]).filter(([, title]) => typeof title === "string" && title.trim() !== ""));
}

/** What a task is called: its title where this reader has it, else its reference, short by the list's repositories. */
const called = (m, ref) => (Object.hasOwn(m.titles, ref) ? m.titles[ref] : m.short(ref));

/** A list's name as a page draws it: an agent's copy carries none, so its id. */
const nameOf = (list, id) => (typeof list?.name === "string" && list.name !== "" ? list.name : id);

/** The page's crumb after Projects and Lists: the list drawn whole, by its name (an agent's by its id); none, the tab's own. */
export function listsCrumb(view) {
  const m = listsModel(view);
  return m.list === null ? null : nameOf(m.list, m.id);
}

/** A project's tag in its colour, the projects file's first four (`projectSlot`), as every Work page draws one. */
const ptag = (m, id) => {
  const slot = projectSlot(id, m.s);
  return html`<span class="${`wf-ptag${slot === null ? "" : ` wf-ptag--${slot}`}`}">${id}</span>`;
};

/** A task's name and its way to its own page, its reference whole in its title. */
const nameHtml = (m, ref) => html`<b title="${ref}">${called(m, ref)}</b>`;
const taskHref = (ref) => hrefOf("task", { item: ref });

/** The projects file unread, said at the top of the first card: each list then names its projects as it was declared. */
const statesHtml = (m) => (m.s !== null && !m.unreadable && m.projects === null ? html`<div class="wf-stack">${ui.banner({ status: "attention", sm: true, icon: "info", title: "The projects file could not be read", body: "Each list names its projects as it was declared: a project that left projects.json is noted once the file is read again." })}</div>` : null);

// ---- the chosen list ------------------------------------------------------------------------------------------------------

/** The mark of an item a run waits on a person for (the card's), in the status slot's words for who reads it. */
function markOf(m, item) {
  const parked = item.status?.parked ?? [];
  if (parked.length === 0) return null;
  const first = parked[0];
  const kind = first.by === "approval" ? "decide" : first.todo === true ? "todo" : "ask";
  return ui.mark(kind, { you: m.operator });
}

/** The marks under an item, what holds it first: with its council (which is no mark of a person's), blocked on the forge, not open, its pin, its open pull request, a pull request. */
function tagsHtml(m, item) {
  const tags = [
    withItsCouncil(item.status) ? tag("fleet", WITH_COUNCIL) : null,
    item.blockers.length > 0 ? tag("chain", `after ${item.blockers.slice(0, 2).map((ref) => called(m, ref)).join(", ")}${item.blockers.length > 2 ? " and more" : ""}`, item.blockers.join(", ")) : null,
    item.open ? null : tag(null, "not open any more"),
    item.pinned !== null ? tag("flag", `pinned by ${m.operator ? "you" : "a person"}`) : null,
    item.pull ? tag("pr", `pull request ${m.short(item.pull)}`, item.pull) : null,
    item.kind === "pr" ? tag(null, item.draft ? "draft pull request" : "pull request") : null,
  ].filter(Boolean);
  return tags;
}

/**
 * The Move menu behind an item's round button, as a project's board draws it: To the top, Up, Down, To the bottom and each other
 * lane, each the `list-move` a drop sends, applied at once with an Undo (`data-board-menu`, script.mjs), and Pin or Unpin (previewed
 * in the slot). Each button is drawn only where it moves the item. The fold is `rm-move` too, which the board's drag takes no
 * pointer from and the page opens again after a move.
 */
function moveHtml(m, item, lane, n) {
  const shown = m.lanes[lane];
  const at = shown.findIndex((i) => i.ref === item.ref);
  const go = (label, fields) => ui.actForm({ action: "list-move", hidden: [["list", m.id], ["ref", item.ref], ...fields], label, kind: ["sm", "ghost"] });
  const buttons = [
    at > 0 ? go("To the top", [["lane", lane], ["position", "1"]]) : null,
    n > 0 ? go("Up", [["lane", lane], ["above", shown[n - 1].ref]]) : null,
    n + 1 < shown.length && n + 1 < ROADMAP_LANE_ROWS ? go("Down", [["lane", lane], ["below", shown[n + 1].ref]]) : null,
    at >= 0 && at < shown.length - 1 ? go("To the bottom", [["lane", lane], ["position", String(shown.length)]]) : null,
    ...ROADMAP_LANE_ORDER.filter((l) => l !== lane).map((l) => go(`To ${laneLabel(l)}`, [["lane", l]])),
    ui.actForm({ action: item.pinned !== null ? "list-unpin" : "list-pin", hidden: [["list", m.id], ["ref", item.ref]], label: item.pinned !== null ? "Unpin" : "Pin", kind: ["sm", "ghost"] }),
  ].filter(Boolean);
  return html`<details class="rm-move wl-move"><summary class="roundbtn" title="${W.move}">${ui.icon("more", { size: "sm" })}<span class="sr">${W.move} ${called(m, item.ref)}</span></summary><div class="tk__acts" data-board-menu>${buttons}</div><noscript><p class="wf-sys__l">${W.noscript}</p></noscript></details>`;
}

/**
 * One task of a lane, as the card's: its title, which opens its page, its project and its marks under it, and its Move at the row's
 * end. A task an operator's board draws names itself (`data-ref`) for the drag; one that is not an open task of the list is fixed
 * (`data-fixed`): a move of it is refused, so it is never dragged and has no Move.
 */
function itemHtml(m, item, lane, n) {
  const move = m.act && item.open ? moveHtml(m, item, lane, n) : null;
  return html`<li class="rm-item"${m.act ? html` data-ref="${item.ref}"` : null}${m.act && !item.open ? html` data-fixed` : null}><a class="ll-i" draggable="false" href="${taskHref(item.ref)}">${nameHtml(m, item.ref)}<span>${item.project ? ptag(m, item.project) : null}${markOf(m, item)}${tagsHtml(m, item)}</span></a>${move}</li>`;
}

/** A lane as the card's: its name and how many it holds, its tasks, and past `LIST_LANE_SHOWN` the line that opens the rest. */
function laneHtml(m, lane) {
  const items = m.lanes[lane];
  const count = lane === "now" && Number.isSafeInteger(m.list.nowLimit) ? `${items.length} of ${m.list.nowLimit}` : String(items.length);
  const drawn = items.slice(0, ROADMAP_LANE_ROWS);
  const left = items.length - drawn.length;
  const list = items.length === 0 ? note(W.laneEmpty) : html`<ul class="rm-items"${m.act ? html` data-lane="${lane}"` : null}>${drawn.map((item, n) => itemHtml(m, item, lane, n))}</ul>${drawn.length > LIST_LANE_SHOWN ? html`<details class="ll-more" data-keep="${lane}"><summary class="cl-more"><span>${drawn.length - LIST_LANE_SHOWN} more</span><span>Show fewer</span></summary></details>` : null}${left > 0 ? note(`and ${left} more`) : null}`;
  return html`<section class="ll-c rm-lane"${m.act ? html` data-lane="${lane}"` : null}><h3>${laneLabel(lane)}<small>${count}</small></h3>${list}</section>`;
}

/** What Not on the list opens, an operator's: each open task no lane holds, with a button per lane (`list-move`, at once with an Undo, as on a project's board). A new list starts here. */
function notOnHtml(m) {
  const items = m.notOn;
  const go = (item, lane) => ui.actForm({ action: "list-move", hidden: [["list", m.id], ["ref", item.ref], ["lane", lane]], label: `Add to ${laneLabel(lane)}`, kind: ["sm", "ghost"] });
  const row = (item) => ({
    mark: "issue",
    title: called(m, item.ref),
    small: html`${typeof item.project === "string" ? ptag(m, item.project) : null}${item.kind === "pr" ? ` ${item.draft === true ? "draft pull request" : "pull request"}` : null}`,
    href: taskHref(item.ref),
    button: html`<span class="tk__acts">${["now", "next", "later"].map((lane) => go(item, lane))}</span>`,
  });
  const list = items.length === 0 ? note(W.notOnNone) : html`${ui.lineList(items.slice(0, ROADMAP_LANE_ROWS).map(row), { say: true, cls: "ll-off" })}${items.length > ROADMAP_LANE_ROWS ? note(`and ${items.length - ROADMAP_LANE_ROWS} more`) : null}`;
  return html`<div data-board-menu data-list-noton>${note(W.notOnSay)}${list}</div>`;
}

/** The note of each project that left the list: when, and that the note stays until a person next changes the list. */
function droppedHtml(m) {
  const dropped = Array.isArray(m.list?.dropped) ? m.list.dropped : [];
  if (dropped.length === 0) return null;
  return html`<div class="wf-stack">${dropped.map((d) => ui.banner({ status: "attention", sm: true, icon: "info", title: `${d.project} left this list${Number.isFinite(Date.parse(d.at)) ? ` on ${dayText(Date.parse(d.at), m.now)}` : ""}`, body: `projects.json no longer names it, so its tasks are off the list. This note goes when the list is next changed.` }))}</div>`;
}

/** What About this list opens: its id, its projects, when its lanes last changed, its goals (an operator's to read), and an operator's Delete the list. */
function aboutHtml(m) {
  const l = m.list;
  const goals = typeof l.goals !== "string" ? note("No goals.") : m.operator ? html`${l.goals.split("\n").filter((line) => line.trim() !== "").map((line) => html`<p class="gps__goal">${line}</p>`)}` : note(LIST_GOALS_HIDDEN);
  const facts = props([
    ["Id", html`<span class="code">${m.id}</span>`],
    ["Projects", l.projects.length === 0 ? "none left" : html`${l.projects.map((p, i) => html`${i > 0 ? " " : null}${ptag(m, p)}`)}`],
    typeof m.stored?.at === "string" ? ["Lanes changed", timeHtml(Date.parse(m.stored.at), m.now)] : null,
  ]);
  const remove = m.act ? html`<div class="tk__acts">${ui.actForm({ action: "list-delete", hidden: [["id", m.id]], label: "Delete the list", kind: ["sm", "danger"] })}</div>${note(W.deleteSay)}` : null;
  return html`${facts}<h3 class="wf-h3">Goals</h3>${goals}${note(m.act ? `${W.aboutHow} ${W.aboutMove}` : W.aboutHow)}${remove}`;
}

/** The switch above the lanes: the lists by name where they are few and short, else how many there are, which opens Every list. */
function switchTo(m) {
  if (m.lists.length < 2) return null;
  const named = m.lists.map((row) => ({ id: row.id, label: nameOf(row.list?.corrupt ? null : row.list, row.id) }));
  if (named.length > LIST_SWITCH_MAX || named.reduce((n, l) => n + l.label.length, 0) > LIST_SWITCH_CHARS) return html`<a class="link" href="#${LIST_ALL_ID}">All ${named.length}</a>`;
  return ui.seg(named.map((l) => ({ label: l.label, href: hrefOf("projects-lists", { id: l.id }), on: l.id === m.id })), { label: W.which });
}

/**
 * `p-wlc-board`: the list the address names (else the first) as the card draws it: its name, the switch to the others, and Now, Next,
 * Later and Not planned side by side. With no list, one that cannot be read or an address that names none, that in words.
 */
export function listsBoard(view) {
  const m = listsModel(view);
  if (m.s === null) return card({ title: W.title, body: say(null, snapshotMissingText(view)) });
  if (m.unreadable) return card({ title: W.title, body: say(null, "The deployment's Valkey did not answer the read of the lists; nothing is drawn rather than no list. Reload in a moment.") });
  const states = statesHtml(m);
  if (m.id === null || m.board === null) return card({ title: W.title, body: html`${states}${ui.empty({ status: "idle", icon: "folder", title: "No list yet", body: LISTS_EMPTY_WORDS[m.act ? "act" : m.operator ? "readOnly" : "viewer"] })}` });
  const end = switchTo(m);
  if (m.board.unreadable) return card({ title: m.id, end, body: html`${states}${say(null, "The deployment's Valkey did not answer the read of this list; what it holds is not known. Reload in a moment.")}` });
  if (m.board.corrupt) {
    const what = m.board.corrupt === "list" ? "declaration does" : "lanes do";
    const remove = m.board.corrupt === "list" && m.act ? html`<div class="tk__acts">${ui.actForm({ action: "list-delete", hidden: [["id", m.id]], label: "Delete the list", kind: ["sm", "danger"] })}</div>` : null;
    return card({ title: m.id, end, body: html`${states}${say(null, `This list's stored ${what} not decode, so nothing is drawn. ${m.act ? "Delete it, then declare it again." : "An operator can delete it and declare it again."}`)}${remove}` });
  }
  if (m.list === null) return card({ title: W.noSuchList, end, body: html`${states}${say(null, html`No list <span class="code">${m.id}</span> is declared. <a class="link" href="${hrefOf("projects-lists")}">See every list</a>.`)}` });
  return card({ title: nameOf(m.list, m.id), end, body: html`${states}${droppedHtml(m)}<div class="ll rm-lanes"${m.act ? html` data-list-board="${m.id}"` : null}>${ROADMAP_LANE_ORDER.map((lane) => laneHtml(m, lane))}</div>` });
}

// ---- every list -----------------------------------------------------------------------------------------------------------

/** How full a list's Now is, as the table says it ("3 of 4"), from its lanes as the read holds them; unknown, a dash. */
function nowOf(row, board) {
  const lanes = board ?? (row.current && typeof row.current === "object" ? row.current.roadmap?.lanes : null);
  const now = Array.isArray(lanes?.now) ? lanes.now.length : null;
  if (now === null) return "-";
  return Number.isSafeInteger(row.list?.nowLimit) ? `${now} of ${row.list.nowLimit}` : String(now);
}

/** A list's notes on its row: a project that left it, and that its projects' jobs and always-on automations may not move its tasks. */
function rowNotes(m, l) {
  const dropped = Array.isArray(l?.dropped) ? l.dropped : [];
  const left = dropped.length === 0 ? null : dropped.length === 1 ? `${dropped[0].project} left it on ${dayText(Date.parse(dropped[0].at), m.now)}` : `${dropped.length} projects left it`;
  return [left, l?.projectEdits === false ? LIST_PROJECT_EDITS_OFF_NOTE : null].filter(Boolean).join("; ");
}

/**
 * The `projectEdits` checkbox of the Add and Change forms, checked where its projects' jobs and always-on automations may move and
 * pin the list's items. The hidden false before it is what an unticked box sends (a ticked one sends true after it, which the
 * form's reader keeps, as the last control of a name wins), so a form always says the switch.
 */
function projectEditsBox(on) {
  return html`<input type="hidden" name="projectEdits" value="false" data-type="json"><div class="field"><label class="wf-check"><input type="checkbox" name="projectEdits"${on ? html` checked` : null}><span>${LIST_PROJECT_EDITS_LABEL}</span></label><p class="field__hint">${LIST_PROJECT_EDITS_HINT}</p></div>`;
}

/**
 * `p-wlc-head`: Add a list, the page's button, which opens its form under it (a link to its id opens it too): an id, a name, its
 * projects (ids, separated by commas or spaces; the ones projects.json names are listed), its goals and Now limit if wanted, and
 * whether its projects' jobs and always-on automations may move and pin its items (ticked), previewed and confirmed as every action
 * is (`list-add`). An operator's, where the lists could be read.
 */
export function listsHead(view) {
  const m = listsModel(view);
  if (!m.act || m.s === null || m.unreadable) return html``;
  const named = (m.projects ?? []).map((p) => p?.id).filter((id) => typeof id === "string");
  const hint = named.length === 0 ? `1 to ${ROADMAP_LIST_PROJECTS_MAX} project ids, separated by commas.` : `1 to ${ROADMAP_LIST_PROJECTS_MAX} of ${named.slice(0, 20).join(", ")}${named.length > 20 ? ` and ${named.length - 20} more` : ""}, separated by commas.`;
  const form = html`<form class="act wf-cardform" data-action="list-add" autocomplete="off">${ui.field({ label: "Id", id: "wl-add-id", control: ui.input({ id: "wl-add-id", name: "id", code: true, placeholder: "launch", autocomplete: "off", spellcheck: false }), hint: "Lowercase letters, digits and dashes, as a project id; it names the list in its address." })}${ui.field({ label: "Name", id: "wl-add-name", control: ui.input({ id: "wl-add-name", name: "name", placeholder: "Launch" }), hint: `One line, up to ${ROADMAP_LIST_NAME_MAX} characters.` })}${ui.field({ label: "Projects", id: "wl-add-projects", control: ui.input({ id: "wl-add-projects", name: "projects", code: true, placeholder: "web, api, billing", autocomplete: "off", spellcheck: false }), hint })}${ui.field({ label: "Goals", id: "wl-add-goals", control: ui.textarea({ id: "wl-add-goals", name: "goals", value: "", rows: 3, maxlength: ROADMAP_GOALS_MAX }), hint: `Optional, up to ${ROADMAP_GOALS_MAX} characters, shown to operators.` })}${ui.field({ label: "Now limit", id: "wl-add-now", control: ui.input({ id: "wl-add-now", name: "nowLimit", type: "number", placeholder: "none" }), hint: `Optional, 1 to ${ROADMAP_LIST_NOW_LIMIT_MAX}.` })}${projectEditsBox(true)}${note("Its items are the open items of these projects as their last reads hold them, and it starts with empty lanes. It is kept in Valkey, never in projects.json.")}<div class="tk__acts">${ui.btn({ type: "submit", kind: ["sm"], label: "Preview", icon: "eye" })}</div></form>`;
  return ui.headMenu({ label: W.addList, icon: "plus", id: LIST_ADD_ID, body: form });
}

/** What Every list opens: each declared list as a row, its name and id (the one drawn whole marked), its projects, how full its Now is, and its notes. */
function everyList(m) {
  const rows = m.lists.map((row) => {
    const here = row.id === m.id;
    const href = hrefOf("projects-lists", { id: row.id });
    const current = here ? html` aria-current="page"` : null;
    if (row.list?.corrupt) return html`<tr><td><a class="link" href="${href}"${current}><span class="code">${row.id}</span></a></td><td></td><td class="num">-</td><td>its stored declaration does not decode</td></tr>`;
    const l = row.list;
    const projects = Array.isArray(l?.projects) ? l.projects : [];
    const name = nameOf(l, row.id);
    const board = here && m.roadmap ? m.roadmap.lanes : null;
    return html`<tr><td><a class="link" href="${href}"${current}><b>${name}</b></a>${name === row.id ? null : html` <span class="code">${row.id}</span>`}</td><td>${projects.length === 0 ? "none left" : projects.map((p, i) => html`${i > 0 ? " " : null}${ptag(m, p)}`)}</td><td class="num">${nowOf(row, board)}</td><td>${rowNotes(m, l)}</td></tr>`;
  });
  return html`<div class="wt-wrap"><table class="wt"><thead><tr><th scope="col">List</th><th scope="col">Projects</th><th scope="col" class="num">Now</th><th scope="col" aria-label="Notes"></th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

/** `p-wlc-rest`: what is not on the list, every list, the list's own facts, and that a read-only console changes nothing. Not drawn with no list to say it of. */
export function listsRest(view) {
  const m = listsModel(view);
  if (m.s === null || m.unreadable || m.lists.length === 0) return null;
  const off = m.notOn.length;
  return card({ title: ui.REST_TITLE, body: ui.ways([
    m.act && m.list !== null ? { icon: "plus", title: W.notOn, small: off === 0 ? "nothing" : `${plural(off, "task")} of these projects`, id: "wl-off", body: notOnHtml(m), live: true } : null,
    { icon: "layers", title: W.allTitle, small: String(m.lists.length), id: LIST_ALL_ID, body: everyList(m) },
    m.list === null ? null : { icon: "info", title: W.about, small: m.act ? W.aboutSubAct : W.aboutSub, id: "wl-about", body: aboutHtml(m) },
    m.operator && !m.act ? { icon: "shield", title: W.noChanges, small: W.noChangesSay } : null,
  ]) });
}

// ---- what changed, and who may move its items -----------------------------------------------------------------------------

/** The most characters of project ids the page writes out; past it, how many there are, and About this list names each. */
const PROJECTS_WRITTEN_MAX = 60;
/** Who made a change, in words alone, since the line it stands on opens something itself: a job's opens the run that made it. */
const madeBy = (row) => (["job", "roadmap-job"].includes(row?.writer?.kind) && typeof row.writer.jobId === "string" ? row.writer.jobId : null);
const byWords = (row) => (row?.writer?.kind === "job" ? "a job" : row?.writer?.kind === "roadmap-job" ? "a roadmap's update" : row?.writer?.kind === "resident" ? `${row.writer.name ?? "an always-on automation"}` : writerText(row));
/** The tasks a person moved together, the first few by name and the rest counted. */
const togetherWords = (m, changes) => `${plural(changes.length, "task")} moved: ${changes.slice(0, 3).map((c) => `${called(m, c.ref)} ${intoWords(c.from, c.to)}`).join(", ")}${changes.length > 3 ? ` and ${changes.length - 3} more` : ""}`;

/** What a change did to a task, as the card says it: "into Now", or that it left the lanes. */
const intoWords = (from, to) => (to === null || to === undefined ? "off the list" : from === to ? `moved within ${laneLabel(to)}` : `into ${laneLabel(to)}`);
/** What a change that did not happen would have done, and what one that asks a person would do: never told as a move, nor as where the task is now. */
const notWords = (from, to) => (to === null || to === undefined ? "not taken off the list" : from === to ? `not moved within ${laneLabel(to)}` : from === null || from === undefined ? `not added to ${laneLabel(to)}` : `not moved into ${laneLabel(to)}`);
const askedWords = (from, to) => (to === null || to === undefined ? "asked to leave the list" : from === to ? `asked to move within ${laneLabel(to)}` : `asked for ${laneLabel(to)}`);
/** Why a change did not happen, by what became of it. */
const NOT_MOVED = Object.freeze({ pinned: "it is pinned", clamped: "the update had moved as many as it may", refused: "it was refused" });
/** The lane it left, where its title says only the one it is in now. */
const leftWords = (from, to) => (from === null || from === undefined || from === to ? null : `from ${laneLabel(from)}, `);

/**
 * `p-wlc-changed`: what changed and who changed it, newest first, from the list's own log. The newest line of a task that still stands
 * where that change put it has its Undo, which moves it back (`list-move`, a person's move, previewed in the slot); a line of
 * several tasks moved together has none. The first few, and the rest behind a line.
 */
export function listsChanged(view) {
  const m = listsModel(view);
  if (m.list === null) return null;
  if (m.log.length === 0) return card({ title: W.changedTitle, body: note(W.changedNone) });
  const laneNow = new Map(ROADMAP_LANE_ORDER.flatMap((lane) => m.lanes[lane].map((i) => [i.ref, lane])));
  const lines = m.log.flatMap((row) => changeLines({ ...m, short: (ref) => called(m, ref) }, row));
  const seen = new Set();
  const rows = lines.map((l) => {
    const from = l.change ? l.change.from : l.row?.from;
    const to = l.change ? l.change.to : l.row?.to;
    // A person's move of several tasks is one line whose row names its first alone (`ref`), so its Undo would put that one back and
    // leave the rest: such a line has none, as on a project's roadmap.
    const several = !l.change && Array.isArray(l.row?.changes) && l.row.changes.length > 1;
    const one = l.ref !== null && !several && to !== undefined;
    const moved = one && (l.change ? l.change.outcome === "applied" : l.row?.kind === "person-move") && from !== to;
    // A task's newest line alone may be undone, and only while the task stands where that change put it.
    const undo = m.act && moved && !seen.has(l.ref) && laneNow.get(l.ref) === to ? ui.actForm({ action: "list-move", hidden: [["list", m.id], ["ref", l.ref], ...(from === null || from === undefined ? [["lane", "null", "json"]] : [["lane", from]])], label: W.undo, kind: ["sm", "ghost"], icon: "rerun" }) : null;
    if (l.ref !== null) seen.add(l.ref);
    // What a pin or the update's own limit held back, or what still asks, never moved, and the task may have moved since.
    const outcome = l.change?.outcome ?? "applied", asks = outcome === "request" || outcome === "proposed";
    const went = outcome === "applied" ? intoWords(from, to) : asks ? askedWords(from, to) : notWords(from, to);
    const extra = one && outcome !== "applied" && !asks ? `${NOT_MOVED[outcome] ?? "why is not known"}, ` : l.extra === null || l.extra === undefined || l.extra === "applied" ? (one ? leftWords(from, to) : null) : html`${l.extra}, `;
    const run = madeBy(l.row);
    return { mark: l.icon, title: several ? togetherWords(m, l.row.changes) : one ? `${called(m, l.ref)}, ${went}` : l.title, small: html`${extra}by ${byWords(l.row)}, ${timeHtml(Date.parse(l.row?.at ?? ""), m.now)}`, href: run !== null ? hrefOf("run", { id: run }) : one ? taskHref(l.ref) : null, button: undo };
  });
  const more = rows.slice(LIST_CHANGES_SHOWN);
  return card({ title: W.changedTitle, body: html`${ui.lineList(rows.slice(0, LIST_CHANGES_SHOWN), { say: true })}${more.length === 0 ? null : html`<details class="ll-older" data-keep="older"><summary class="cl-more">${more.length} more</summary>${ui.lineList(more, { say: true })}</details>`}` });
}

/**
 * Change the list, the card's Change, which opens its form under it (a link to its id opens it too): a form whose fields hold what
 * the list says now, so what it previews is
 * what the list will say: a goals or a Now limit emptied takes it off (an empty field sends `""` through the hidden field before
 * it, which `list-edit` reads as "none"), and a name or projects left empty keep theirs.
 */
function changeHtml(m) {
  const l = m.list;
  const value = (v) => (v === null || v === undefined ? "" : String(v));
  const form = html`<form class="act wf-cardform" data-action="list-edit" autocomplete="off"><input type="hidden" name="id" value="${m.id}">${ui.field({ label: "Name", id: "wl-edit-name", control: ui.input({ id: "wl-edit-name", name: "name", value: l.name ?? "" }), hint: `One line, up to ${ROADMAP_LIST_NAME_MAX} characters.` })}${ui.field({ label: "Projects", id: "wl-edit-projects", control: ui.input({ id: "wl-edit-projects", name: "projects", value: l.projects.join(", "), code: true, autocomplete: "off", spellcheck: false }), hint: `1 to ${ROADMAP_LIST_PROJECTS_MAX} project ids, separated by commas.` })}<input type="hidden" name="goals" value="&quot;&quot;" data-type="json">${ui.field({ label: "Goals", id: "wl-edit-goals", control: ui.textarea({ id: "wl-edit-goals", name: "goals", value: l.goals ?? "", rows: 3, maxlength: ROADMAP_GOALS_MAX }), hint: "Empty takes them off." })}<input type="hidden" name="nowLimit" value="&quot;&quot;" data-type="json">${ui.field({ label: "Now limit", id: "wl-edit-now", control: ui.input({ id: "wl-edit-now", name: "nowLimit", type: "number", value: value(l.nowLimit) }), hint: `1 to ${ROADMAP_LIST_NOW_LIMIT_MAX}; empty takes it off.` })}${projectEditsBox(l.projectEdits !== false)}<div class="tk__acts">${ui.btn({ type: "submit", kind: ["sm"], label: "Preview", icon: "eye" })}</div></form>`;
  return opens(LIST_CHANGE_ID, html`${W.change}<span class="sr"> the list</span>`, form, "link");
}

/**
 * `p-wlc-who`: who may move its tasks (issue #1346): the switch for its projects' own jobs and always-on automations, how many may
 * stand in Now at once, and which projects it spans; for an operator Change in its head, which opens the list's form under it.
 */
export function listsWho(view) {
  const m = listsModel(view);
  if (m.list === null) return null;
  const on = m.list.projectEdits !== false;
  const sw = ui.switchHtml({ ...(m.act ? { action: "list-edit", hidden: [["id", m.id], ["projectEdits", !on, "json"]] } : {}), on, label: W.whoRow });
  const row = (label, value) => html`<li><a${m.act ? html` href="#${LIST_CHANGE_ID}"` : null}><span>${label}</span><b>${value}</b></a></li>`;
  return card({
    title: W.whoTitle,
    end: m.act ? changeHtml(m) : null,
    body: html`<ul class="setl"><li class="setr"><span><b>${W.whoRow}</b><small>${on ? (m.operator ? W.whoOn : W.whoOnElse) : W.whoOff}</small></span>${sw}</li></ul><ul class="sets">${row(W.nowRow, Number.isSafeInteger(m.list.nowLimit) ? String(m.list.nowLimit) : W.nowNone)}${row(W.projectsRow, m.list.projects.length === 0 ? "none left" : m.list.projects.join(", ").length > PROJECTS_WRITTEN_MAX ? String(m.list.projects.length) : m.list.projects.join(", "))}</ul>`,
  });
}
