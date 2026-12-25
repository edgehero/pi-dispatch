/**
 * Projects > Lists (`/projects/lists`) as the WorkLists card draws it (issue #1363): the central lists (`INT-ROADMAP-STATE`
 * "Central lists", the worker's roadmap-lists.mjs), each a roadmap that is no one project's, such as "Launch" across web, api
 * and billing.
 *
 * WHAT IT DRAWS, in the card's panels and order. The list the address names (`?id=`, else the first) as its board
 * (`p-wl-board`): its name, its projects and its Now limit, then Now, Next, Later and Not planned side by side, each item by its
 * project and its short reference with its marks, and under the lanes Not on the list (an operator's) and About this list,
 * folded. Under it every list (`p-wl-lists`), with its projects and how full its Now is, and Add a list in its head. Beside them
 * what changed (`p-wl-changed`), from the list's own log, and who may move its items (`p-wl-who`), with Change. Add a list and
 * Change are the card's buttons, each the summary of the fold that holds its form, so each is one control. No item's title: the roadmap
 * store keeps no issue text, and a list's items are its projects' facts (`roadmap:<p>:items`), which hold none.
 *
 * WHO SEES WHAT (REQ-CONSOLE-SECURITY). As on a project's roadmap, the goals are a person's own words, an operator's to read; a
 * viewer reads that a list has some. An agent's token reads its copy of the data (`agentListOf`), which holds neither a list's
 * name nor its goals, so its page names each list by its id. The forms, the Move menus and the board's drag are an operator's on
 * a console that takes changes; a viewer and a read-only console get the same lanes and none of them. A phone gets each item's
 * Move menu and no drag, as on a project's board (script.mjs loads the drag above 760 px alone).
 *
 * WHO MOVES ITS ITEMS (issue #1346). People, operators' agents and the fleet chat always do; its projects' jobs and always-on
 * automations (residents) do unless its declaration says `projectEdits: false`. The Add and Change forms hold that as one
 * checkbox (a hidden false before it, so a form always sends the switch, as the goals' hidden field does), Who may move its items
 * says it, and the list's row notes it when off.
 *
 * WRITES, each the action this page had before. Declaring, changing and deleting a list (`list-add`, `list-edit`, `list-delete`)
 * preview and confirm in the slot. A move on the board (a drop, a Move menu's button, an Add to a lane under Not on the list) is
 * the project board's: `list-move` previewed and confirmed by the page at once, the board drawn again in place
 * (`GET /api/roadmap/list-board`) with one line and its Undo, and the slot first only past the list's Now limit. A pin, and the
 * Undo of a line under What changed, preview in the slot.
 *
 * A GET WRITES NOTHING. The page reads with the service's default (`keep: false`): a project projects.json no longer names is left
 * out of the list and its note is drawn, and the drop is stored by the next confirm on that list.
 */
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { hrefOf } from "../addresses.mjs";
import { dayText, exactTimeHtml, snapshotMissingText, timeHtml } from "./common.mjs";
import { WITH_COUNCIL, itemStatuses, shortRefOf } from "../roadmap-status.mjs";
import { withItsCouncil, youOf } from "./project-list-parts.mjs";
import { ROADMAP_LANE_LABELS, ROADMAP_LANE_ORDER, ROADMAP_LANE_ROWS, writerText } from "./roadmap.mjs";
import { CHANGED_ROWS_MAX, ROADMAP_PARTS, changeLines } from "./roadmap-tab.mjs";
import { projectSlot } from "./overview.mjs";
import { ROADMAP_GOALS_MAX } from "@edgehero/pi-dispatch/roadmap-plan";
import { ROADMAP_LIST_NAME_MAX, ROADMAP_LIST_NOW_LIMIT_MAX, ROADMAP_LIST_PROJECTS_MAX } from "@edgehero/pi-dispatch/roadmap-lists";

/** The page's own words, exported for the ledger and the tests (the WorkLists card's, where it has them). */
export const LISTS_WORDS = Object.freeze({
  title: "Projects",
  sub: "Lists that span projects: a roadmap that is no one project's.",
  listsTitle: "Lists",
  addList: "Add a list",
  boardNote: "Items by project and reference only: a list holds its projects' facts, no issue text. Drag, or use Move; each move says itself with Undo.",
  boardNoteRead: "Items by project and reference only: a list holds its projects' facts, no issue text.",
  laneEmpty: "Empty.",
  move: "Move",
  noscript: "Moving and pinning need JavaScript, as every change on the console does.",
  notOn: "Not on the list",
  notOnSay: "Open items of its projects that no lane holds, as each project's last read has them: a new list starts here. A project whose roadmap is off has none.",
  notOnNone: "Every open item of its projects is on a lane, or their roadmaps have not read any yet.",
  about: "About this list",
  aboutSub: "its id, Now limit and goals",
  deleteSay: "Deleting it takes its lanes, pins and log with it; the roadmap's audit file keeps what it was. No project's roadmap changes.",
  changedTitle: "What changed",
  changedNone: "No change is logged yet.",
  whoTitle: "Who may move its items",
  whoOn: "Its projects' jobs and always-on automations may move and pin its items. An item a person pinned stays where it is until its pin comes off.",
  whoOff: "Its projects' jobs and always-on automations may not move or pin its items.",
  change: "Change",
  noSuchList: "No such list",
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
/** The line under the lanes' note: what a list's Now does and does not start. */
export const LIST_NO_DRIVE = "A list's lanes are its own: no project's roadmap changes, and a list's Now starts nothing (drive starts from a project's Now).";
/** Issue #1346: the forms' checkbox for `projectEdits`, its hint, and the note on a list's row when it is off. */
export const LIST_PROJECT_EDITS_LABEL = "Its projects' jobs and always-on automations may move and pin its items";
export const LIST_PROJECT_EDITS_HINT = "People, operators' agents and the Assistant always can.";
export const LIST_PROJECT_EDITS_OFF_NOTE = "its projects' jobs and always-on automations may not move its items";
/** The ids of Add a list's and Change's folds, which a link opens too (script.mjs, `openNamedFold`). */
export const LIST_ADD_ID = "wl-add";
export const LIST_CHANGE_ID = "wl-change";

const laneLabel = (lane) => ROADMAP_LANE_LABELS[lane] ?? (lane === null || lane === undefined ? "no lane" : String(lane));
const memberLabels = (project) => (Array.isArray(project?.members) ? project.members : []).map((m) => (typeof m === "string" ? m : m?.label)).filter((m) => typeof m === "string" && /^(github|gitlab|forgejo|azure):/.test(m));
/** The most characters of project ids the board's line names before "and N more" (an id is up to 64): a card's line stays short. */
const PROJECTS_LINE_MAX = 100;
/** A list's projects in its board's line, as the card writes them ("api, web, billing"), the rest counted where they run long. */
function projectsLine(ids) {
  const shown = [];
  for (const id of ids) if (shown.length === 0 || [...shown, id].join(", ").length <= PROJECTS_LINE_MAX) shown.push(id); else break;
  return shown.length === ids.length ? shown.join(", ") : `${shown.join(", ")} and ${ids.length - shown.length} more`;
}

// The roadmap's own parts (`ROADMAP_PARTS`, the Roadmap tab's), so a list's cards draw them one way with a project's: a card, a
// line the card says (`say`, its bold lead first, none here), a note, facts, a fold and a line of What changed (`nextRow`).
const { card, say, note, props, fold, nextRow } = ROADMAP_PARTS;
/** The card's button that opens its own form under it, one control (bundle.css `.wl-open`): a fold whose summary is the button. */
const opens = (id, label, body) => html`<details class="wl-open" id="${id}"><summary class="btn btn--sm">${label}</summary>${body}</details>`;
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
  const model = { operator, you: youOf(view), act, s, projects, unreadable, lists, id, board, list, members, short, lanes, notOn, pins, log, now, roadmap, stored: list ? board.current : null };
  if (view) models.set(view, model);
  return model;
}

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

/**
 * A reference as the card's lanes draw it, `tk__ref`, short by the list's repositories and whole in its title, as a project's
 * lanes draw an item's: the Roadmap tab's `refHtml` is the code span of its other lines, titled only where it is short.
 */
const refHtml = (m, ref) => html`<span class="tk__ref" title="${ref}">${m.short(ref)}</span>`;

/** What holds the page (Valkey or the projects file unread) and who reads it as what, at the top of its first card. */
function statesHtml(view, m) {
  const states = [];
  const banner = (status, icon, title, body) => states.push(ui.banner({ status, sm: true, icon, title, body }));
  if (m.s !== null && !m.unreadable && m.projects === null) banner("attention", "info", "The projects file could not be read", "Each list names its projects as it was declared: a project that left projects.json is noted once the file is read again.");
  if (!m.operator) banner("idle", "info", "As a viewer", "You see each list's projects, lanes, pins and references; its goals are shown to operators.");
  else if (view?.readOnly === true) banner("idle", "shield", "This console takes no changes", "Lists are declared, changed and moved on a console that takes changes.");
  return states.length === 0 ? null : html`<div class="wf-stack">${states}</div>`;
}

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
    item.blockers.length > 0 ? tag("chain", `blocked by ${item.blockers.slice(0, 2).map(m.short).join(", ")}${item.blockers.length > 2 ? " and more" : ""}`, item.blockers.join(", ")) : null,
    item.open ? null : tag(null, "not an open item of this list"),
    item.pinned !== null ? tag("flag", `pinned by ${m.operator ? "you" : "a person"}`) : null,
    item.pull ? tag("pr", `pull request ${m.short(item.pull)} open`, item.pull) : null,
    item.kind === "pr" ? tag(null, item.draft ? "draft pull request" : "pull request") : null,
  ].filter(Boolean);
  return tags.length === 0 ? null : html`<span class="tk__acts">${tags}</span>`;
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
  return html`<details class="rm-move wl-move"><summary class="roundbtn" title="${W.move}">${ui.icon("more", { size: "sm" })}<span class="sr">${W.move} ${item.ref}</span></summary><div class="tk__acts" data-board-menu>${buttons}</div><noscript><p class="wf-sys__l">${W.noscript}</p></noscript></details>`;
}

/**
 * One item of a lane, as the card's: its project, its reference, its mark, its Move at the row's end, and its marks under it. An
 * item an operator's board draws names itself (`data-ref`) for the drag; one that is not an open item of the list is fixed
 * (`data-fixed`): a move of it is refused, so it is never dragged and has no Move.
 */
function itemHtml(m, item, lane, n) {
  const move = m.act && item.open ? moveHtml(m, item, lane, n) : null;
  return html`<li class="rm-item"${m.act ? html` data-ref="${item.ref}"` : null}${m.act && !item.open ? html` data-fixed` : null}>${item.project ? ptag(m, item.project) : null}${refHtml(m, item.ref)}${markOf(m, item)}${tagsHtml(m, item)}${move}</li>`;
}

/** A lane's items, or its empty word; where an operator may move, the list names its lane for the board's drag. */
function laneList(m, lane) {
  const items = m.lanes[lane];
  if (items.length === 0) return note(W.laneEmpty);
  return html`<ul class="rm-items"${m.act ? html` data-lane="${lane}"` : null}>${items.slice(0, ROADMAP_LANE_ROWS).map((item, n) => itemHtml(m, item, lane, n))}</ul>${items.length > ROADMAP_LANE_ROWS ? note(`and ${items.length - ROADMAP_LANE_ROWS} more`) : null}`;
}

/**
 * Not on the list, folded, an operator's: each open item of the list's projects that no lane holds, with a button per lane
 * (`list-move`, applied at once with an Undo, as on a project's board). A new list starts here: its lanes are empty.
 */
function notOnHtml(m) {
  const items = m.notOn;
  const go = (item, lane) => ui.actForm({ action: "list-move", hidden: [["list", m.id], ["ref", item.ref], ["lane", lane]], label: `Add to ${laneLabel(lane)}`, kind: ["sm", "ghost"] });
  const list = items.length === 0
    ? note(W.notOnNone)
    : html`<ul class="wf-att">${items.slice(0, ROADMAP_LANE_ROWS).map((item) => html`<li>${typeof item.project === "string" ? ptag(m, item.project) : null}${refHtml(m, item.ref)}${item.kind === "pr" ? tag(null, item.draft === true ? "draft pull request" : "pull request") : null}<span class="tk__acts">${["now", "next", "later"].map((lane) => go(item, lane))}</span></li>`)}</ul>${items.length > ROADMAP_LANE_ROWS ? note(`and ${items.length - ROADMAP_LANE_ROWS} more`) : null}`;
  return html`<div data-board-menu>${fold(W.notOn, String(items.length), html`${note(W.notOnSay)}${list}`, { attrs: html` data-list-noton` })}</div>`;
}

/** The note of each project that left the list: when, and that the note stays until a person next changes the list. */
function droppedHtml(m) {
  const dropped = Array.isArray(m.list?.dropped) ? m.list.dropped : [];
  if (dropped.length === 0) return null;
  return html`<div class="wf-stack">${dropped.map((d) => ui.banner({ status: "attention", sm: true, icon: "info", title: html`${d.project} left on ${Number.isFinite(Date.parse(d.at)) ? exactTimeHtml(Date.parse(d.at)) : "an unknown day"}`, body: `projects.json no longer names ${d.project}, so its items are no longer this list's. The note stays until the list is next changed.` }))}</div>`;
}

/**
 * About this list, folded under the lanes: its id, its Now limit, its projects, when its lanes last changed and its goals (an
 * operator's to read), and an operator's Delete the list, previewed and confirmed.
 */
function aboutHtml(m) {
  const l = m.list;
  const goals = typeof l.goals !== "string" ? note("No goals.") : m.operator ? html`${l.goals.split("\n").filter((line) => line.trim() !== "").map((line) => html`<p class="gps__goal">${line}</p>`)}` : note(LIST_GOALS_HIDDEN);
  const facts = props([
    ["Id", html`<span class="code">${m.id}</span>`],
    ["Now limit", Number.isSafeInteger(l.nowLimit) ? String(l.nowLimit) : "none"],
    ["Projects", l.projects.length === 0 ? "none left" : html`${l.projects.map((p, i) => html`${i > 0 ? " " : null}${ptag(m, p)}`)}`],
    typeof m.stored?.at === "string" ? ["Lanes changed", timeHtml(Date.parse(m.stored.at), m.now)] : null,
  ]);
  const remove = m.act ? html`<div class="tk__acts">${ui.actForm({ action: "list-delete", hidden: [["id", m.id]], label: "Delete the list", kind: ["sm", "danger"] })}</div>${note(W.deleteSay)}` : null;
  return fold(W.about, W.aboutSub, html`${facts}<h3 class="wf-h3">Goals</h3>${goals}${remove}`);
}

/**
 * `p-wl-board`: the list the address names (else the first) as the card draws it: its name, its projects and its Now limit, Now,
 * Next, Later and Not planned side by side, the note under them, and Not on the list and About this list folded. What holds the
 * page stands at its top. Not drawn where no list is declared or none could be read: Lists says so.
 */
export function listsBoard(view) {
  const m = listsModel(view);
  if (m.s === null || m.unreadable || m.id === null || m.board === null) return null;
  const states = statesHtml(view, m);
  if (m.board.unreadable) return card({ title: m.id, body: html`${states}${say(null, "The deployment's Valkey did not answer the read of this list; what it holds is not known. Reload in a moment.")}` });
  if (m.board.corrupt) {
    const what = m.board.corrupt === "list" ? "declaration does" : "lanes do";
    const remove = m.board.corrupt === "list" && m.act ? html`<div class="tk__acts">${ui.actForm({ action: "list-delete", hidden: [["id", m.id]], label: "Delete the list", kind: ["sm", "danger"] })}</div>` : null;
    return card({ title: m.id, body: html`${states}${say(null, `This list's stored ${what} not decode, so nothing is drawn. ${m.act ? "Delete it, then declare it again." : "An operator can delete it and declare it again."}`)}${remove}` });
  }
  if (m.list === null) return card({ title: W.noSuchList, body: html`${states}${say(null, html`No list <span class="code">${m.id}</span> is declared. <a class="link" href="${hrefOf("projects-lists")}">See every list</a>.`)}` });
  const projects = m.list.projects;
  const sub = `${projects.length === 0 ? "no project left" : projectsLine(projects)} · ${Number.isSafeInteger(m.list.nowLimit) ? `Now limit ${m.list.nowLimit}` : "no Now limit"}`;
  const lanes = ROADMAP_LANE_ORDER.map((lane) => html`<section class="rm rm-lane"${m.act ? html` data-lane="${lane}"` : null}><h3 class="wf-h3">${laneLabel(lane)}</h3>${laneList(m, lane)}</section>`);
  const body = html`${states}${droppedHtml(m)}<div class="rms rms--4 rm-lanes"${m.act ? html` data-list-board="${m.id}"` : null}>${lanes}</div>${note(m.act ? W.boardNote : W.boardNoteRead)}${note(LIST_NO_DRIVE)}${m.act ? notOnHtml(m) : null}${aboutHtml(m)}`;
  return card({ title: nameOf(m.list, m.id), sub, body });
}

// ---- every list -----------------------------------------------------------------------------------------------------------

/** How full a list's Now is, as the table says it ("3 of 4"), from its lanes as the read holds them; unknown, a dash. */
function nowOf(row, board) {
  const lanes = board ?? (row.current && typeof row.current === "object" ? row.current.roadmap?.lanes : null);
  const now = Array.isArray(lanes?.now) ? lanes.now.length : null;
  if (now === null) return "-";
  return Number.isSafeInteger(row.list?.nowLimit) ? `${now} of ${row.list.nowLimit}` : String(now);
}

/** A list's notes on its row: a project that left it, and that its projects' jobs and always-on automations may not move its items. */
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
 * Add a list, the card's button in the Lists card's head, which opens its form under it (a link to its id opens it too): an id, a
 * name, its projects (ids, separated by commas or spaces; the ones projects.json names are listed), its goals and Now limit if
 * wanted, and whether its projects' jobs and always-on automations may move and pin its items (ticked), previewed and confirmed
 * as every action is (`list-add`).
 */
function addHtml(m) {
  const named = (m.projects ?? []).map((p) => p?.id).filter((id) => typeof id === "string");
  const hint = named.length === 0 ? `1 to ${ROADMAP_LIST_PROJECTS_MAX} project ids, separated by commas.` : `1 to ${ROADMAP_LIST_PROJECTS_MAX} of ${named.slice(0, 20).join(", ")}${named.length > 20 ? ` and ${named.length - 20} more` : ""}, separated by commas.`;
  const form = html`<form class="act wf-cardform" data-action="list-add" autocomplete="off"><div class="field-row">${ui.field({ label: "Id", id: "wl-add-id", control: ui.input({ id: "wl-add-id", name: "id", code: true, placeholder: "launch", autocomplete: "off", spellcheck: false }), hint: "Lowercase letters, digits and dashes, as a project id; it names the list in its address." })}${ui.field({ label: "Name", id: "wl-add-name", control: ui.input({ id: "wl-add-name", name: "name", placeholder: "Launch" }), hint: `One line, up to ${ROADMAP_LIST_NAME_MAX} characters.` })}</div>${ui.field({ label: "Projects", id: "wl-add-projects", control: ui.input({ id: "wl-add-projects", name: "projects", code: true, placeholder: "web, api, billing", autocomplete: "off", spellcheck: false }), hint })}${ui.field({ label: "Goals", id: "wl-add-goals", control: ui.textarea({ id: "wl-add-goals", name: "goals", value: "", rows: 3, maxlength: ROADMAP_GOALS_MAX }), hint: `Optional, up to ${ROADMAP_GOALS_MAX} characters, shown to operators.` })}${ui.field({ label: "Now limit", id: "wl-add-now", control: ui.input({ id: "wl-add-now", name: "nowLimit", type: "number", placeholder: "none" }), hint: `Optional, 1 to ${ROADMAP_LIST_NOW_LIMIT_MAX}.` })}${projectEditsBox(true)}${note("Its items are the open items of these projects as their last reads hold them, and it starts with empty lanes. It is kept in Valkey, never in projects.json.")}<div class="tk__acts">${ui.btn({ type: "submit", kind: ["sm"], label: "Preview", icon: "eye" })}</div></form>`;
  return opens(LIST_ADD_ID, html`${ui.icon("plus", { size: "sm" })}${W.addList}`, form);
}

/**
 * `p-wl-lists`: every declared list, as the card's table: its name and id (the one drawn whole marked), its projects, how full its
 * Now is, and its notes; Add a list for an operator. With none, the No list yet state in words for who reads it; a read that failed
 * is said, never drawn as no list.
 */
export function listsIndex(view) {
  const m = listsModel(view);
  const end = m.act && m.s !== null && !m.unreadable ? addHtml(m) : null;
  // What holds the page stands here where no board is drawn above.
  const states = m.board === null || m.unreadable ? statesHtml(view, m) : null;
  if (m.s === null) return card({ title: W.listsTitle, body: say(null, snapshotMissingText(view)) });
  if (m.unreadable) return card({ title: W.listsTitle, body: html`${states}${say(null, "The deployment's Valkey did not answer the read of the lists; nothing is drawn rather than no list. Reload in a moment.")}` });
  if (m.lists.length === 0) return card({ title: W.listsTitle, end, body: html`${states}${ui.empty({ status: "idle", icon: "folder", title: "No list yet", body: LISTS_EMPTY_WORDS[m.act ? "act" : m.operator ? "readOnly" : "viewer"] })}` });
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
  const table = html`<div class="wt-wrap"><table class="wt"><thead><tr><th scope="col">List</th><th scope="col">Projects</th><th scope="col" class="num">Now</th><th scope="col" aria-label="Notes"></th></tr></thead><tbody>${rows}</tbody></table></div>`;
  return card({ title: W.listsTitle, end, body: html`${states}${table}` });
}

// ---- what changed, and who may move its items -----------------------------------------------------------------------------

/**
 * `p-wl-changed`: what changed and who changed it, newest first, from the list's own log, a line a change as a project's roadmap
 * says its own (`changeLines`). The newest line of an item that still stands where that change put it has its Undo, which moves
 * it back (`list-move`, a person's move, previewed in the slot); a line of several items moved together has none.
 */
export function listsChanged(view) {
  const m = listsModel(view);
  if (m.list === null) return null;
  if (m.log.length === 0) return card({ title: W.changedTitle, body: note(W.changedNone) });
  const laneNow = new Map(ROADMAP_LANE_ORDER.flatMap((lane) => m.lanes[lane].map((i) => [i.ref, lane])));
  const lines = m.log.flatMap((row) => changeLines(m, row));
  const seen = new Set();
  const rows = lines.slice(0, CHANGED_ROWS_MAX).map((l) => {
    const from = l.change ? l.change.from : l.row?.from;
    const to = l.change ? l.change.to : l.row?.to;
    // A person's move of several items is one line whose row names its first item alone (`ref`), so its Undo would put that one
    // back and leave the rest: such a line has none, as on a project's roadmap.
    const several = !l.change && Array.isArray(l.row?.changes) && l.row.changes.length > 1;
    const moved = l.ref !== null && !several && (l.change ? l.change.outcome === "applied" : l.row?.kind === "person-move") && from !== to && to !== undefined;
    // An item's newest line alone may be undone, and only while the item stands where that change put it.
    const undo = m.act && moved && !seen.has(l.ref) && laneNow.get(l.ref) === to ? ui.actForm({ action: "list-move", hidden: [["list", m.id], ["ref", l.ref], ...(from === null || from === undefined ? [["lane", "null", "json"]] : [["lane", from]])], label: "Undo", kind: ["sm", "ghost"] }) : null;
    if (l.ref !== null) seen.add(l.ref);
    const small = html`${l.extra === null || l.extra === undefined ? null : html`${l.extra}; `}by ${writerText(l.row)}, ${timeHtml(Date.parse(l.row?.at ?? ""), m.now)}`;
    return nextRow(l.icon, l.title, small, undo === null ? null : html`<span class="tk__acts">${undo}</span>`);
  });
  const more = lines.length > CHANGED_ROWS_MAX ? note(`and ${lines.length - CHANGED_ROWS_MAX} more changes in the log`) : null;
  return card({ title: W.changedTitle, body: html`<ul class="wf-next">${rows}</ul>${more}` });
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
  return opens(LIST_CHANGE_ID, html`${W.change}<span class="sr"> the list</span>`, form);
}

/**
 * `p-wl-who`: who may move its items (issue #1346): its projects' jobs and always-on automations, or not, and people, operators'
 * agents and the fleet chat always; for an operator Change, which opens the list's form under it.
 */
export function listsWho(view) {
  const m = listsModel(view);
  if (m.list === null) return null;
  const words = m.list.projectEdits === false ? W.whoOff : W.whoOn;
  const acts = m.act ? changeHtml(m) : null;
  return card({ title: W.whoTitle, body: html`${say(null, words)}${note(LIST_PROJECT_EDITS_HINT)}${acts}` });
}
