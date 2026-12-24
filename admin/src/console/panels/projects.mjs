/**
 * The Projects section (issue #1259): every project at a glance (the ProjectsScreen card), and one project's Overview
 * (the ProjectHome card), where what is per project meets: what waits for a person, its spend, its recent runs and its
 * settings in short. A project is the unit of budget, loads, secrets, the council and the roadmap, so it has a section of
 * its own rather than a row under Settings.
 *
 * The list reads the snapshot: the projects file, the parked runs (each carries its project) and the jobs in line. A
 * project's Overview reads what its settings page reads (`projectView`). Goals, Now, the path to a goal date, the
 * roadmap's and the council's modes join these pages with the roadmap (#1254) and the council (#1242); until then they
 * are not drawn, rather than drawn empty. What a project's council came to has its own page (#1240), which Settings links.
 */
import { isTodo, todoHeld } from "@edgehero/pi-dispatch/question-todo";
import { councilHas } from "../../council-view.mjs";
import { councilModeText } from "../council-part.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { RESERVED_PROJECT_IDS, hrefOf } from "../addresses.mjs";
import { NEED_KINDS, markOfItem, needWordOf } from "../needs-you.mjs";
import { snapshotMissingText, waitingFloor } from "./common.mjs";
import { fileTrouble } from "./config.mjs";
import { needsItemsOf, needsOf, pageMarks, projectsByJob, slotOf } from "./overview.mjs";

const PROJECT_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
const projectOfRow = (row) => (typeof row?.project === "string" && PROJECT_RE.test(row.project) ? row.project : null);

/**
 * Each project's counts from the snapshot: `{ parked, waiting }` by id, and the rows of no project. A To do a person holds until a day
 * (issue #1470) asks nobody, so it is in line and not parked, as on the board.
 */
function countsOf(s, now) {
  const by = new Map();
  const bump = (id, key) => {
    const c = by.get(id) ?? { parked: 0, waiting: 0 };
    c[key] += 1;
    by.set(id, c);
  };
  let unassigned = 0;
  for (const p of Array.isArray(s?.parked) ? s.parked : []) {
    const id = projectOfRow(p);
    if (todoHeld(p?.question, now) !== null) {
      if (id !== null) bump(id, "waiting");
    } else if (id === null) unassigned += 1;
    else bump(id, "parked");
  }
  for (const w of Array.isArray(s?.waiting?.rows) ? s.waiting.rows : []) {
    const id = projectOfRow(w);
    if (id !== null) bump(id, "waiting");
  }
  // A parked read that failed keeps an empty list beside `parkedUnreachable`; a waiting read may be whole or a floor.
  return { by, unassigned, parkedRead: Array.isArray(s?.parked) && !s.parkedUnreachable, waitingRead: Array.isArray(s?.waiting?.rows) && !s.waiting.unreachable, waitingFloor: waitingFloor(s?.waiting) !== null };
}

/** `p-projects-list`: each project, its members, what is parked and in line, and a link to it. */
/**
 * Issue #1285: a project whose id one of the console's own addresses takes (`/projects/timeline`) keeps working, with its
 * Overview at its own address; the list says so beside the table, and its link above already goes there.
 */
function reservedNote(list) {
  const taken = list.filter((p) => RESERVED_PROJECT_IDS.includes(p?.id));
  if (taken.length === 0) return null;
  return html`<p class="note">${taken.map((p, i) => html`${i > 0 ? "; " : ""}<a class="link" href="${hrefOf("project-home", { id: p.id })}">${p.id}</a> has an id the console keeps for its own pages (/projects/${p.id}), so its Overview opens at /projects/${p.id}/overview`)}. The console makes no new project of such an id; doctor says how to move it.</p>`;
}

export function projectsList(view) {
  const s = view?.data?.snapshot ?? null;
  if (s === null) return ui.card({ title: "Projects", body: html`<p class="note">${snapshotMissingText(view)}</p>` });
  const trouble = fileTrouble(s.projects, "projects file", s);
  if (trouble) return ui.card({ title: "Projects", body: html`<p class="note">${trouble}</p>` });
  const list = Array.isArray(s.projects?.projects) ? s.projects.projects : [];
  if (list.length === 0) return ui.card({ title: "Projects", body: ui.empty({ status: "idle", icon: "folder", title: "No projects", body: html`The projects file declares none. Add one in <a class="link" href="${hrefOf("config")}#cf-projects">Settings</a>.` }) });
  const c = countsOf(s, view.now);
  const count = (n, read, floor = false) => (read ? `${floor ? "at least " : ""}${n}` : "not known");
  const marks = pageMarks(view)?.projects ?? {};
  const rows = list.map((p) => {
    const k = c.by.get(p.id) ?? { parked: 0, waiting: 0 };
    const members = Array.isArray(p.members) ? p.members.length : 0;
    return [
      slotOf(view, Object.hasOwn(marks, p.id) ? marks[p.id] : null),
      { html: html`<a class="link" href="${hrefOf("project-home", { id: p.id })}">${p.id}</a>`, id: true },
      typeof p.name === "string" && p.name !== "" ? p.name : "-",
      `${members} ${members === 1 ? "member" : "members"}`,
      { html: count(k.parked, c.parkedRead), num: true },
      { html: count(k.waiting, c.waitingRead, c.waitingFloor), num: true },
    ];
  });
  return ui.card({ title: "Projects", sub: `${list.length} in the projects file`, body: html`${ui.tbl({ label: "Every project", stack: true, heads: [ui.MARK_HEAD, { label: "Project", l: "" }, { label: "Name", l: "" }, { label: "Members", l: "" }, { label: "Parked", num: true }, { label: "In line", num: true }], rows })}${reservedNote(list)}` });
}

/** `p-projects-stuck`: across projects, what waits for a person and what waits in line, and what has no project. */
export function projectsStuck(view) {
  const s = view?.data?.snapshot ?? null;
  if (s === null) return null;
  const c = countsOf(s, view.now);
  const sum = (key) => [...c.by.values()].reduce((n, k) => n + k[key], 0);
  return ui.card({ title: "Across projects", body: html`${ui.facts([
    ["Parked", c.parkedRead ? html`<a class="link" href="${hrefOf("parked")}">${sum("parked")}</a>` : "not known"],
    ["In line", c.waitingRead ? `${c.waitingFloor ? "at least " : ""}${sum("waiting")}` : "not known"],
    ["Parked with no project", c.parkedRead ? String(c.unassigned) : "not known"],
  ], { cols: 1 })}` });
}

/** One project's view, as its settings page reads it, or null. */
const projectData = (view) => view?.data?.projectView ?? null;

/** How many other things of a project that wait for a person its card names; the rest are in Needs you. */
const WAITING_OTHERS = 3;

/**
 * `p-project-waiting`: what of this project waits for a person: each question and approval, linked to its run, then what else Needs you
 * holds of it (a merge left, failed checks, its roadmap's request), so the card's mark is always of something the card names (issue
 * #1325: it stood over "No question or approval waits" alone). Decided in Tasks' Needs you.
 */
export function projectWaiting(view) {
  const s = view?.data?.snapshot ?? null;
  const id = view?.query?.id;
  if (s === null) return ui.card({ title: "What waits for you", body: html`<p class="note">${snapshotMissingText(view)}</p>` });
  if (!Array.isArray(s.parked) || s.parkedUnreachable) return ui.card({ title: "What waits for you", body: html`<p class="note">Not known: the parked runs could not be read.</p>` });
  const asked = s.parked.filter((p) => projectOfRow(p) === id);
  const mine = asked.filter((p) => todoHeld(p.question, view.now) === null);
  const held = asked.length - mine.length;
  const viewer = view.role !== "operator";
  const items = needsItemsOf(needsOf(s, { now: view.now }), view, projectsByJob(s)).filter((it) => it.project === id);
  const others = items.filter((it) => NEED_KINDS[it.kind]?.request !== true);
  const shown = others.slice(0, WAITING_OTHERS);
  const asks = mine.length === 0
    ? html`<p class="muted">No question or approval of ${id} waits.</p>`
    : html`<ul class="rows">${mine.slice(0, 8).map((p) => html`<li class="rowpill"><span class="code">${p.jobId ?? "a run"}</span><span class="muted">${p.reason === "awaiting-approval" ? "asks for an approval" : isTodo(p.question) ? "asks for something only a person can do" : "asks a question"}${councilHas(p.council, view.now) ? ", and its council has it now" : ""}</span>${typeof p.jobId === "string" ? html`<a class="rowpill__act" href="${hrefOf("run", { id: p.jobId })}">Open</a>` : null}</li>`)}</ul>${mine.length > 8 ? html`<p class="muted">and ${mine.length - 8} more.</p>` : null}`;
  const also = shown.length === 0 ? null : html`<ul class="rows">${shown.map((it) => html`<li class="rowpill"><span class="muted">${needWordOf(it.kind, viewer)}</span>${typeof it.refHref === "string" ? html`<a class="link" href="${it.refHref}">${it.ref}</a>` : html`<b>${it.ref}</b>`}</li>`)}</ul>${others.length > shown.length ? html`<p class="muted">And ${others.length - shown.length} more in Needs you.</p>` : null}`;
  const later = held === 0 ? null : html`<p class="muted">${held} ${held === 1 ? "To do is" : "To dos are"} held until a day, in line.</p>`;
  return ui.card({ title: "What waits for you", mark: slotOf(view, items.length === 0 ? null : markOfItem(items[0])), sub: mine.length === 0 ? null : `${mine.length} asked`, body: html`${asks}${also}${later}<p><a class="link" href="${hrefOf("parked")}">Decide in Needs you</a></p>` });
}

/** `p-project-settings-sum`: its members and limits in short, and the way to its settings. */
export function projectSettingsSummary(view) {
  const p = projectData(view);
  if (p?.state !== "ready") return null;
  const members = Array.isArray(p.members) ? p.members : [];
  const declared = view.data?.snapshot?.projects?.projects;
  const council = Array.isArray(declared) ? declared.find((row) => row?.id === p.id)?.council ?? null : undefined;
  return ui.card({ title: "Settings", body: html`${ui.facts([
    ["Members", members.length === 0 ? "none" : html`${members.slice(0, 4).map((m, i) => html`${i ? ", " : null}<span class="code">${typeof m?.label === "string" ? m.label : "a member"}</span>`)}${members.length > 4 ? ` and ${members.length - 4} more` : null}`],
    ["Scoped limits", Array.isArray(p.limits) ? String(p.limits.length) : "not known"],
    // Issue #1240: whether a council votes on its requests first, and the way to what its councils came to.
    ["Council", html`${council === undefined ? "not known" : council === null ? "none" : council.mode === "off" ? "off" : `${councilModeText(council, view.data?.councilStands)}, ${council.members.length} members`}, <a class="link" href="${hrefOf("council", { id: p.id })}">its councils</a>`],
  ], { cols: 1 })}<p><a class="link" href="${hrefOf("project", { id: p.id })}">Open its settings</a></p>` });
}
