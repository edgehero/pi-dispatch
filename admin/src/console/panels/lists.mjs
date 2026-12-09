/**
 * Projects > Lists (`/projects/lists`, the RoadmapLists card): the central lists (`INT-ROADMAP-STATE` "Central lists",
 * the worker's roadmap-lists.mjs), each a roadmap that is no one project's, such as "Launch" across web, api and billing.
 *
 * WHAT IT DRAWS. Every declared list (its name, its projects and its Now limit), and the one the address names (`?id=`,
 * else the first) drawn whole: its four lanes as a project's Roadmap tab draws its own (Now, Next, Later and, folded, Not
 * planned), each item by its short reference and its project, its pins, the note of a project that left it, what it
 * says (its projects, its Now limit and its goals) and what changed, from its log. No item's title: the roadmap store
 * keeps no issue text, and a list's items are its projects' facts (`roadmap:<p>:items`), which hold none.
 *
 * WHO SEES WHAT. As a project's roadmap: the goals are a person's own words, an operator's to read; a viewer reads that a
 * list has some. An agent's token reads its copy of the data (`agentListOf`), which holds neither a list's name nor its
 * goals, so its page names each list by its id. The forms, the Move menus and the board's drag are an operator's on a
 * console that takes changes; a viewer and a read-only console get the same lanes and none of them. A phone gets each
 * item's Move menu and no drag, as on a project's board (script.mjs loads the drag above 760 px alone).
 *
 * WHO MOVES ITS ITEMS (issue #1346). People, operators' agents and the fleet chat always do; its projects' jobs and
 * residents do unless its declaration says `projectEdits: false`. The Add and Change forms hold that as one checkbox (a
 * hidden false before it, so a form always sends the switch, as the goals' hidden field does), About this list says it,
 * and the list's row notes it when off.
 *
 * WRITES. Declaring, changing and deleting a list (`list-add`, `list-edit`, `list-delete`) preview and confirm in the
 * slot as every action does. A move on the board (a drop, a Move menu's button, an Add to a lane under Not on the list)
 * is the project board's: `list-move` previewed and confirmed by the page at once, the board drawn again in place
 * (`GET /api/roadmap/list-board`) with one line and its Undo, and the slot first only past the list's Now limit. A pin
 * previews in the slot, as a project's does.
 *
 * A GET WRITES NOTHING. The page reads with the service's default (`keep: false`): a project projects.json no longer
 * names is left out of the list and its note is drawn, and the drop is stored by the next confirm on that list.
 */
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { hrefOf } from "../addresses.mjs";
import { snapshotMissingText, utcText } from "./common.mjs";
import { shortRefOf } from "../roadmap-status.mjs";
import { ROADMAP_LANE_LABELS, ROADMAP_LANE_ORDER, ROADMAP_LANE_ROWS, rowText, writerText } from "./roadmap.mjs";
import { ROADMAP_GOALS_MAX } from "@edgehero/pi-dispatch/roadmap-plan";
import { ROADMAP_LIST_NAME_MAX, ROADMAP_LIST_NOW_LIMIT_MAX, ROADMAP_LIST_PROJECTS_MAX } from "@edgehero/pi-dispatch/roadmap-lists";

/** What the Lists card says with no list declared, by who reads it (the RoadmapLists card's empty state). */
export const LISTS_EMPTY_WORDS = Object.freeze({
  act: "A list is a roadmap across projects, such as Launch across web, api and billing. Declare one under Add a list: an id, a name and up to 10 projects.",
  readOnly: "A list is a roadmap across projects, such as Launch across web, api and billing. Lists are declared on a console that takes changes.",
  viewer: "A list is a roadmap across projects, such as Launch across web, api and billing. An operator declares one on this tab.",
});
/** What a viewer and an agent's token read in place of a list's goals. */
export const LIST_GOALS_HIDDEN = "This list has goals; they are shown to operators.";
/** The line under the lanes: what a list's Now does and does not start. */
export const LIST_NO_DRIVE = "A list's lanes are its own: no project's roadmap changes, and a list's Now starts nothing (drive starts from a project's Now).";
/** Issue #1346: the forms' checkbox for `projectEdits`, its hint, and the note on a list's row when it is off. */
export const LIST_PROJECT_EDITS_LABEL = "Its projects' jobs and residents may move and pin its items";
export const LIST_PROJECT_EDITS_HINT = "People, operators' agents and the fleet chat always can.";
export const LIST_PROJECT_EDITS_OFF_NOTE = "its projects' jobs and residents may not move its items";

const laneLabel = (lane) => ROADMAP_LANE_LABELS[lane] ?? (lane === null || lane === undefined ? "no lane" : String(lane));
const isoDay = (at) => (typeof at === "string" && /^\d{4}-\d{2}-\d{2}/.test(at) ? at.slice(0, 10) : "an unknown day");
const memberLabels = (project) => (Array.isArray(project?.members) ? project.members : []).map((m) => (typeof m === "string" ? m : m?.label)).filter((m) => typeof m === "string" && /^(github|gitlab|forgejo|azure):/.test(m));
/** Projects written in a sentence: "web", "web and api", "web, api and billing". */
export const projectWords = (ids) => (ids.length <= 1 ? (ids[0] ?? "") : `${ids.slice(0, -1).join(", ")} and ${ids[ids.length - 1]}`);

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
  const lanes = {};
  for (const lane of ROADMAP_LANE_ORDER) {
    lanes[lane] = (Array.isArray(roadmap?.lanes?.[lane]) ? roadmap.lanes[lane] : []).map((e) => (lane === "notPlanned" ? e?.ref : e)).filter((ref) => typeof ref === "string").map((ref) => {
      const fact = factOf.get(ref) ?? null;
      return { ref, project: projectOf(ref), open: fact !== null, kind: fact?.kind ?? null, draft: fact?.draft === true, pinned: Object.hasOwn(pins, ref) ? pins[ref] : null, blockers: (fact?.blockedBy ?? []).filter((b) => factOf.has(b)) };
    });
  }
  const onAny = new Set(ROADMAP_LANE_ORDER.flatMap((lane) => lanes[lane].map((i) => i.ref)));
  const notOn = facts.filter((i) => typeof i?.ref === "string" && !onAny.has(i.ref));
  const log = list && Array.isArray(board.log) ? board.log : [];
  const now = Number.isFinite(view?.data?.now) ? view.data.now : 0;
  const model = { operator, act, s, projects, unreadable, lists, id, board, list, members, short, lanes, notOn, pins, log, now, stored: list ? board.current : null };
  if (view) models.set(view, model);
  return model;
}

/** A list's name as a page draws it: an agent's copy carries none, so its id. */
const nameOf = (list, id) => (typeof list?.name === "string" && list.name !== "" ? list.name : id);

/** `p-lists-state`: what holds the page (Valkey or the projects file unread), and who reads it as what. */
export function listsState(view) {
  const m = listsModel(view);
  const states = [];
  const say = (status, icon, title, body) => states.push(ui.banner({ status, sm: true, icon, title, body }));
  if (m.s !== null && !m.unreadable && m.projects === null) say("attention", "info", "The projects file could not be read", "Each list names its projects as it was declared: a project that left projects.json is noted once the file is read again.");
  if (!m.operator) say("idle", "info", "As a viewer", "You see each list's projects, lanes, pins and references; its goals are shown to operators.");
  else if (view?.readOnly === true) say("idle", "shield", "This console takes no changes", "Lists are declared, changed and moved on a console that takes changes.");
  return states.length === 0 ? null : html`<div class="stack rm-states">${states}</div>`;
}

/** `p-lists`: every declared list, the one drawn whole marked, and Add a list for an operator. */
export function listsIndex(view) {
  const m = listsModel(view);
  if (m.s === null) return ui.card({ title: "Lists", body: html`<p class="note">${snapshotMissingText(view)}</p>` });
  if (m.unreadable) return ui.card({ title: "Lists", body: html`<p class="note">The deployment's Valkey did not answer the read of the lists; nothing is drawn rather than no list. Reload in a moment.</p>` });
  const add = m.act ? addHtml(m) : null;
  if (m.lists.length === 0) return ui.card({ title: "Lists", body: html`${ui.empty({ status: "idle", icon: "folder", title: "No list yet", body: LISTS_EMPTY_WORDS[m.act ? "act" : m.operator ? "readOnly" : "viewer"] })}${add}` });
  const rows = m.lists.map((row) => {
    const here = row.id === m.id;
    const href = hrefOf("projects-lists", { id: row.id });
    if (row.list?.corrupt) return html`<li class="rowpill ls-row">${ui.chip("does not decode", { status: "attention" })}<a class="link code" href="${href}"${here ? html` aria-current="page"` : null}>${row.id}</a><span class="muted">its stored declaration does not decode</span></li>`;
    const l = row.list;
    const projects = Array.isArray(l?.projects) ? l.projects : [];
    return html`<li class="rowpill ls-row"><a class="link ls-name" href="${href}"${here ? html` aria-current="page"` : null}>${nameOf(l, row.id)}</a>${nameOf(l, row.id) === row.id ? null : html`<span class="code muted">${row.id}</span>`}<span class="ls-projects">${projects.length === 0 ? html`<span class="muted">no project left</span>` : projects.map((p) => ui.ptag(p))}</span><span class="muted">${Number.isSafeInteger(l?.nowLimit) ? `Now limit ${l.nowLimit}` : "no Now limit"}</span>${l?.projectEdits === false ? html`<span class="muted ls-note">${LIST_PROJECT_EDITS_OFF_NOTE}</span>` : null}${Array.isArray(l?.dropped) && l.dropped.length > 0 ? ui.chip(`${l.dropped.length === 1 ? `${l.dropped[0].project} left` : `${l.dropped.length} projects left`}`, { status: "attention" }) : null}</li>`;
  });
  return ui.card({ title: "Lists", sub: `${m.lists.length} list${m.lists.length === 1 ? "" : "s"}`, body: html`<ul class="rows ls-rows">${rows}</ul>${add}` });
}

/**
 * The `projectEdits` checkbox of the Add and Change forms, checked where its projects' jobs and residents may move and
 * pin the list's items. The hidden false before it is what an unticked box sends (a ticked one sends true after it, which
 * the form's reader keeps, as the last control of a name wins), so a form always says the switch; the label wraps on a
 * phone, which a row's label (nowrap) would not.
 */
function projectEditsBox(on) {
  return html`<input type="hidden" name="projectEdits" value="false" data-type="json"><div class="ls-switch"><label class="ls-check"><input type="checkbox" name="projectEdits"${on ? html` checked` : null}><span>${LIST_PROJECT_EDITS_LABEL}</span></label><p class="muted">${LIST_PROJECT_EDITS_HINT}</p></div>`;
}

/**
 * Add a list, folded: an id, a name, its projects (ids, separated by commas or spaces; the ones projects.json names are
 * listed), its goals and Now limit if wanted, and whether its projects' jobs and residents may move and pin its items
 * (ticked), previewed and confirmed as every action is (`list-add`).
 */
function addHtml(m) {
  const named = (m.projects ?? []).map((p) => p?.id).filter((id) => typeof id === "string");
  const hint = named.length === 0 ? `1 to ${ROADMAP_LIST_PROJECTS_MAX} project ids, separated by commas.` : `1 to ${ROADMAP_LIST_PROJECTS_MAX} of ${named.slice(0, 20).join(", ")}${named.length > 20 ? ` and ${named.length - 20} more` : ""}, separated by commas.`;
  return html`<details class="rm-lane rm-lane--fold ls-add"><summary><h3 class="rm-lane__t">Add a list</h3></summary><form class="act config-form ls-form" data-action="list-add" autocomplete="off">${ui.field({ label: "Id", id: "ls-add-id", control: ui.input({ id: "ls-add-id", name: "id", code: true, placeholder: "launch", autocomplete: "off", spellcheck: false }), hint: "Lowercase letters, digits and dashes, as a project id; it names the list in its address." })}${ui.field({ label: "Name", id: "ls-add-name", control: ui.input({ id: "ls-add-name", name: "name", placeholder: "Launch" }), hint: `One line, up to ${ROADMAP_LIST_NAME_MAX} characters.` })}${ui.field({ label: "Projects", id: "ls-add-projects", control: ui.input({ id: "ls-add-projects", name: "projects", code: true, placeholder: "web, api, billing", autocomplete: "off", spellcheck: false }), hint })}${ui.field({ label: "Goals", id: "ls-add-goals", control: ui.textarea({ id: "ls-add-goals", name: "goals", value: "", rows: 3, maxlength: ROADMAP_GOALS_MAX }), hint: `Optional, up to ${ROADMAP_GOALS_MAX} characters, shown to operators.` })}${ui.field({ label: "Now limit", id: "ls-add-now", control: ui.input({ id: "ls-add-now", name: "nowLimit", type: "number", placeholder: "none" }), hint: `Optional, 1 to ${ROADMAP_LIST_NOW_LIMIT_MAX}.` })}${projectEditsBox(true)}<p class="muted">Its items are the open items of these projects as their last reads hold them, and it starts with empty lanes. It is kept in Valkey, never in projects.json.</p>${ui.btn({ type: "submit", kind: ["sm"], label: "Preview" })}</form></details>`;
}

/** A reference as the lanes draw it: short by the list's repositories, whole in its title. */
function refHtml(m, ref) {
  const shown = m.short(ref);
  return shown === ref ? html`<span class="code">${ref}</span>` : html`<span class="code" title="${ref}">${shown}</span>`;
}

/** The chips of an item: its project, a pull request or a draft, its pin, blocked on the forge, and not open. */
function chipsOf(m, item) {
  return [
    item.kind === "pr" ? ui.chip("pull request") : null,
    item.draft ? ui.chip("draft") : null,
    item.pinned !== null ? ui.chip(`pinned by ${m.operator ? "you" : "a person"}`, { status: "idle", icon: "flag" }) : null,
    item.blockers.length > 0 ? ui.chip(`blocked by ${item.blockers.slice(0, 2).map(m.short).join(", ")}${item.blockers.length > 2 ? " and more" : ""}`, { status: "attention", icon: "chain", title: item.blockers.join(", ") }) : null,
    item.open ? null : ui.chip("not an open item of this list", { status: "idle" }),
  ].filter(Boolean);
}

/**
 * One item of a lane: its project, its reference and its marks, and an operator's Move fold: the Move menu (each button
 * the `list-move` a drop sends, applied at once with an Undo) and Pin or Unpin (previewed in the slot). An item that is
 * not an open item of the list is drawn fixed (`data-fixed`): a move of it is refused, so it is never dragged.
 */
function itemHtml(m, item, lane, n) {
  const movable = m.act && item.open;
  const acts = movable ? html`<details class="rm-move"><summary>Move<span class="sr"> ${item.ref}</span>${ui.icon("chev", { size: "sm" })}</summary><div class="rm-acts" data-board-menu>${moveMenu(m, item, lane, n)}${ui.actForm({ action: item.pinned !== null ? "list-unpin" : "list-pin", hidden: [["list", m.id], ["ref", item.ref]], label: item.pinned !== null ? "Unpin" : "Pin", kind: ["sm", "ghost"] })}<noscript><p class="muted rm-noscript">Moving and pinning need JavaScript, as every change on the console does.</p></noscript></div></details>` : null;
  return html`<li class="rm-item"${m.act ? html` data-ref="${item.ref}"` : null}${m.act && !item.open ? html` data-fixed` : null}><div class="rm-item__head">${item.project ? ui.ptag(item.project) : null}${refHtml(m, item.ref)}${chipsOf(m, item)}${acts}</div></li>`;
}

/** The Move menu's buttons for the `n`th item of `lane`, as a project's board draws them: each only where it moves the item. */
function moveMenu(m, item, lane, n) {
  const shown = m.lanes[lane];
  const at = shown.findIndex((i) => i.ref === item.ref);
  const go = (label, fields) => ui.actForm({ action: "list-move", hidden: [["list", m.id], ["ref", item.ref], ...fields], label, kind: ["sm", "ghost"] });
  return [
    at > 0 ? go("To the top", [["lane", lane], ["position", "1"]]) : null,
    n > 0 ? go("Up", [["lane", lane], ["above", shown[n - 1].ref]]) : null,
    n + 1 < shown.length && n + 1 < ROADMAP_LANE_ROWS ? go("Down", [["lane", lane], ["below", shown[n + 1].ref]]) : null,
    at >= 0 && at < shown.length - 1 ? go("To the bottom", [["lane", lane], ["position", String(shown.length)]]) : null,
    ...ROADMAP_LANE_ORDER.filter((l) => l !== lane).map((l) => go(`To ${laneLabel(l)}`, [["lane", l]])),
  ].filter(Boolean);
}

function laneHtml(m, lane) {
  const items = m.lanes[lane];
  const limit = lane === "now" && Number.isSafeInteger(m.list?.nowLimit) ? m.list.nowLimit : null;
  const head = html`<h3 class="rm-lane__t">${laneLabel(lane)} <span class="muted">${items.length}${limit !== null ? ` of ${limit}` : ""}</span></h3>`;
  const named = m.act ? html` data-lane="${lane}"` : null;
  const list = items.length === 0
    ? html`<p class="muted rm-none">Empty.</p>`
    : html`<ol class="rm-items"${named}>${items.slice(0, ROADMAP_LANE_ROWS).map((item, n) => itemHtml(m, item, lane, n))}</ol>${items.length > ROADMAP_LANE_ROWS ? html`<p class="muted">and ${items.length - ROADMAP_LANE_ROWS} more</p>` : null}`;
  if (lane === "notPlanned") return html`<details class="rm-lane rm-lane--fold"${named}><summary>${head}</summary>${list}</details>`;
  return html`<section class="rm-lane rm-lane--${lane}"${named}>${head}${list}</section>`;
}

/**
 * Not on the list, folded, an operator's: each open item of the list's projects that no lane holds, with a button per
 * lane (`list-move`, applied at once with an Undo, as on a project's board). A new list starts here: its lanes are empty.
 */
function notOnHtml(m) {
  const items = m.notOn;
  const go = (item, lane) => ui.actForm({ action: "list-move", hidden: [["list", m.id], ["ref", item.ref], ["lane", lane]], label: `Add to ${laneLabel(lane)}`, kind: ["sm", "ghost"] });
  const list = items.length === 0
    ? html`<p class="muted rm-none">Every open item of its projects is on a lane, or their roadmaps have not read any yet.</p>`
    : html`<ol class="rm-items">${items.slice(0, ROADMAP_LANE_ROWS).map((item) => html`<li class="rm-item"><div class="rm-item__head">${ui.ptag(item.project)}${refHtml(m, item.ref)}${item.kind === "pr" ? ui.chip("pull request") : null}${item.draft === true ? ui.chip("draft") : null}<div class="rm-acts">${["now", "next", "later"].map((lane) => go(item, lane))}</div></div></li>`)}</ol>${items.length > ROADMAP_LANE_ROWS ? html`<p class="muted">and ${items.length - ROADMAP_LANE_ROWS} more</p>` : null}`;
  return html`<div class="rm-add" data-board-menu><details class="rm-lane rm-lane--fold rm-notin"><summary><h3 class="rm-lane__t">Not on the list <span class="muted">${items.length}</span></h3></summary><p class="muted">The open items of its projects, as each project's last read holds them, that no lane of the list holds. A project whose roadmap is off keeps no such read.</p>${list}</details></div>`;
}

/** The note of each project that left the list: when, and that the note stays until a person next changes the list. */
function droppedHtml(m) {
  const dropped = Array.isArray(m.list?.dropped) ? m.list.dropped : [];
  if (dropped.length === 0) return null;
  return html`<div class="stack rm-states">${dropped.map((d) => ui.banner({ status: "attention", sm: true, icon: "info", title: `${d.project} left on ${isoDay(d.at)}`, body: `projects.json no longer names ${d.project}, so its items are no longer this list's. The note stays until the list is next changed.` }))}</div>`;
}

/** `p-list-lanes`: the list the address names (else the first), as its board: Now, Next, Later and, folded, Not planned. */
export function listLanes(view) {
  const m = listsModel(view);
  if (m.id === null || m.board === null) return null;
  const back = html`<a class="link" href="${hrefOf("projects-lists")}">See every list</a>`;
  if (m.board.unreadable) return ui.card({ title: m.id, body: html`<p class="note">The deployment's Valkey did not answer the read of this list; what it holds is not known. Reload in a moment.</p>` });
  if (m.board.corrupt) return ui.card({ title: m.id, body: html`<p class="note">This list's stored ${m.board.corrupt === "list" ? "declaration" : "lanes"} do${m.board.corrupt === "list" ? "es" : ""} not decode, so nothing is drawn. ${m.act ? "Delete it on the Lists card and declare it again." : "An operator can delete it and declare it again."}</p>` });
  if (m.list === null) return ui.card({ title: "No such list", body: html`<p class="note">No list ${m.id} is declared. ${back}.</p>` });
  const projects = m.list.projects;
  const sub = `${projects.length === 0 ? "no project left" : projectWords(projects)}${typeof m.stored?.at === "string" ? `, changed ${utcText(Date.parse(m.stored.at))}` : ""}`;
  return ui.card({ title: nameOf(m.list, m.id), sub, body: html`${droppedHtml(m)}<div class="rm-lanes"${m.act ? html` data-list-board="${m.id}"` : null}>${ROADMAP_LANE_ORDER.map((lane) => laneHtml(m, lane))}</div>${m.act ? notOnHtml(m) : null}<p class="muted">${LIST_NO_DRIVE}</p>` });
}

/**
 * `p-list-about`: what the list says (its id, its projects, its Now limit, its goals and whether its projects' jobs and
 * residents may move its items), and an operator's Change and
 * Delete. Change is a form whose fields hold what the list says now, so what it previews is what the list will say: a
 * goals or a Now limit emptied takes it off (an empty field sends `""` through the hidden field before it, which
 * `list-edit` reads as "none"), and a name or projects left empty keep theirs.
 */
export function listAbout(view) {
  const m = listsModel(view);
  if (m.list === null) {
    // A declaration that does not decode: an operator deletes it here.
    if (m.board?.corrupt === "list" && m.act) return ui.card({ title: "About this list", body: html`<p class="muted">Its declaration does not decode; delete it, then declare it again.</p>${ui.actForm({ action: "list-delete", hidden: [["id", m.id]], label: "Delete the list", kind: ["sm", "danger"] })}` });
    return null;
  }
  const l = m.list;
  const goals = typeof l.goals !== "string" ? html`<span class="muted">none</span>` : m.operator ? html`<span class="rm-goals">${l.goals}</span>` : html`<span class="muted">${LIST_GOALS_HIDDEN}</span>`;
  const facts = ui.facts([
    ["Id", html`<span class="code">${m.id}</span>`],
    ["Projects", l.projects.length === 0 ? html`<span class="muted">none left</span>` : html`${l.projects.map((p) => html`<a class="ls-ptag" href="${hrefOf("project-roadmap", { id: p })}">${ui.ptag(p)}</a>`)}`],
    ["Now limit", Number.isSafeInteger(l.nowLimit) ? String(l.nowLimit) : "none"],
    ["Goals", goals],
    ["Its projects' jobs and residents", l.projectEdits === false ? html`<span class="muted">may not move or pin its items; people, operators' agents and the fleet chat still may</span>` : "may move and pin its items"],
  ], { cols: 1 });
  if (!m.act) return ui.card({ title: "About this list", body: facts });
  const value = (v) => (v === null || v === undefined ? "" : String(v));
  const form = html`<details class="rm-lane rm-lane--fold ls-edit"><summary><h3 class="rm-lane__t">Change the list</h3></summary><form class="act config-form ls-form" data-action="list-edit" autocomplete="off"><input type="hidden" name="id" value="${m.id}">${ui.field({ label: "Name", id: "ls-edit-name", control: ui.input({ id: "ls-edit-name", name: "name", value: l.name ?? "" }), hint: `One line, up to ${ROADMAP_LIST_NAME_MAX} characters.` })}${ui.field({ label: "Projects", id: "ls-edit-projects", control: ui.input({ id: "ls-edit-projects", name: "projects", value: l.projects.join(", "), code: true, autocomplete: "off", spellcheck: false }), hint: `1 to ${ROADMAP_LIST_PROJECTS_MAX} project ids, separated by commas.` })}<input type="hidden" name="goals" value="&quot;&quot;" data-type="json">${ui.field({ label: "Goals", id: "ls-edit-goals", control: ui.textarea({ id: "ls-edit-goals", name: "goals", value: l.goals ?? "", rows: 3, maxlength: ROADMAP_GOALS_MAX }), hint: "Empty takes them off." })}<input type="hidden" name="nowLimit" value="&quot;&quot;" data-type="json">${ui.field({ label: "Now limit", id: "ls-edit-now", control: ui.input({ id: "ls-edit-now", name: "nowLimit", type: "number", value: value(l.nowLimit) }), hint: `1 to ${ROADMAP_LIST_NOW_LIMIT_MAX}; empty takes it off.` })}${projectEditsBox(l.projectEdits !== false)}${ui.btn({ type: "submit", kind: ["sm"], label: "Preview" })}</form></details>`;
  const remove = ui.actForm({ action: "list-delete", hidden: [["id", m.id]], label: "Delete the list", kind: ["sm", "danger"] });
  return ui.card({ title: "About this list", body: html`${facts}${form}<div class="rm-acts">${remove}</div><p class="muted">Deleting it takes its lanes, pins and log with it; the roadmap's audit file keeps what it was. No project's roadmap changes.</p>` });
}

/** `p-list-changes`: what changed and who changed it, newest first, from the list's own log. */
export function listChanges(view) {
  const m = listsModel(view);
  if (m.list === null) return null;
  if (m.log.length === 0) return ui.card({ title: "What changed", body: html`<p class="muted">No change is logged yet.</p>` });
  return ui.card({ title: "What changed", sub: `the newest ${m.log.length}`, body: html`<ol class="rm-log">${m.log.map((row) => html`<li><span class="muted">${utcText(Date.parse(row.at ?? ""))}</span> ${writerText(row)}: ${rowText(m, row)}</li>`)}</ol>` });
}
