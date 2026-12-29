/**
 * The Projects list as the WorkProjectsCalm card draws it (issue #1708, `/projects`): a line for each project with what it works toward, which
 * of its parts work and what needs a person; then what comes up, and what was merged. What only spans projects stands under The rest of it, when
 * there is any. A project opens on its own Overview (`project-overview.mjs`), and a new one is made on a page of its own (`/projects/new`).
 *
 * WHERE EACH NUMBER COMES FROM. What needs a person is Needs you's (`project-needs.mjs`), a goal's day and slack the goals' own (`goal-part.mjs`),
 * the marks a project's Progress (`progress-parts.mjs`), what was merged #1308's report, health #1316's, main #1242's. Each is read apart
 * (`project-pages-load.mjs`): one that failed says so once, under the lines, never as a zero, and the rest stands.
 *
 * WHO SEES WHAT. A viewer and an agent read ids, references, counts and closed words; a goal's name is a person's words, an operator's.
 */
import { loneOf, needParts, needsAcross } from "../project-needs.mjs";
import { cardItems } from "../task-board.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { RESERVED_PROJECT_IDS, hrefOf } from "../addresses.mjs";
import { mainRowsFor } from "../../main-check-view.mjs";
import { setsOnBoard } from "../../work-set-view.mjs";
import { setName, setSay } from "../set-part.mjs";
import { datedGoals, dayWords, goalsOfProject, newGoalHref, provenSoon } from "../goal-part.mjs";
import { goalMark, isLate, stateOf } from "../goals-draw.mjs";
import { usd2 } from "../../panel.mjs";
import { dayText } from "../when.mjs";
import { changesOffered, count, plural, snapshotMissingText, waitingFloor } from "./common.mjs";
import { fileTrouble } from "./config.mjs";
import { COUNCILS_UNREAD_TEXT, needsOf, needsUnreadText } from "./overview.mjs";
import { mainBranchOf, mainFactsOf } from "./main-check.mjs";
import { projectPartsCell } from "./progress-parts.mjs";
import { card, healthShort, line, operatorOf, projectTag, spendWords, windowWords, youOf, longAge } from "./project-list-parts.mjs";
import { DELIVERED_DAYS } from "../../project-outcomes.mjs";
import { workItemOfRun } from "../../work-view.mjs";

/** The page's own words, for the ledger, the docs and the tests. */
export const PROJECTS_WORDS = Object.freeze({
  title: "Projects",
  noneTitle: "No project yet",
  none: "A project groups repositories and folders, so their work has one board, one goal and one budget.",
  noneViewer: "An operator makes the first one.",
  whichUnknown: "Which projects there are is not known.",
  heads: Object.freeze(["Project", "Works toward", "What works", "Needs you"]),
  setGoal: "Set one",
  noGoal: "no goal",
  nameParts: "Name them",
  noParts: "not named",
  unknown: "not known",
  goalsUnread: "The goals could not be read just now.",
  splitUnread: "What each project paid could not be read, so one whose budget is used up may not say so.",
  healthUnread: "Their health could not be read, so a project that is off may not say so.",
  mainUnread: "Whether main works is not known for every repository.",
  partsUnread: "Which parts work is not known.",
  requestsUnread: "The requests that wait could not be read, so how many there are is not known.",
  soon: "Coming up",
  timeline: "Timeline",
  noSoon: "No goal has a day yet.",
  merged: "Merged",
  mergedSub: `${DELIVERED_DAYS} days`,
  mergedNone: `Nothing was merged in ${DELIVERED_DAYS} days.`,
  mergedOff: "What was merged is not followed here.",
  mergedUnread: "What was merged is not known.",
  waitsUnread: "How many jobs are in line is not known",
  setsUnread: "The changes across repositories could not be read",
  tryAgain: "one that waits may be missing here, and the next refresh tries again",
  newTitle: "New project",
  idHelp: "a-z, 0-9 and dashes: its name in every address, and it stays",
  nameHelp: "what a person calls it; leave it out and the id is shown",
  membersHelp: "one a line; a repository or folder belongs to one project",
  preview: "Preview the project",
  after: "Its goal, its budget and its roadmap are set on its own page after that.",
  newReadOnly: "This console is read-only: a project is made on one that takes changes.",
});
const W = PROJECTS_WORDS;

const PROJECT_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
const projectOfRow = (row) => (typeof row?.project === "string" && PROJECT_RE.test(row.project) ? row.project : null);

/**
 * Each project's counts from the snapshot: `{ parked, waiting, council, off }` by id, and the jobs in line of no project (`unassignedWaiting`). Whose a request is is Needs you's rule (`needsOf`), as on the project's own page: `parked` are a person's now,
 * `council` the ones its council looks at first, and a To do a person holds until a day (issue #1470) asks nobody, so it is in line. `off` counts
 * the same of the runs that are no task on the board, which its lanes do not say.
 */
export function countsOf(s, now) {
  const by = new Map();
  const cards = Object.values(s?.work?.cards ?? {}).flatMap((of) => (Array.isArray(of) ? of : []));
  const tasks = new Set(cards.flatMap(cardItems).map((item) => String(item).toLowerCase()));
  const jobs = new Set(cards.flatMap((c) => [...(c.asks ?? []), ...(c.holds ?? []).map((h) => h?.jobId), ...(c.waits ?? [])]));
  const none = { parked: 0, waiting: 0, council: 0, unplaced: 0 };
  let unassignedWaiting = 0;
  const add = (row, key, item) => {
    const id = projectOfRow(row);
    if (id === null) {
      if (key === "waiting") unassignedWaiting += 1;
      return;
    }
    const c = by.get(id) ?? { ...none, off: { ...none } };
    c[key] += 1;
    if (!jobs.has(row.jobId) && !tasks.has(String(item).toLowerCase())) c.off[key === "waiting" && item === undefined ? "unplaced" : key] += 1;
    by.set(id, c);
  };
  const need = needsOf(s, { now });
  for (const p of need.questions) add(p, "parked", workItemOfRun(p));
  for (const p of need.withCouncil) add(p, "council", workItemOfRun(p));
  for (const p of need.onHold) add(p, "waiting", workItemOfRun(p));
  for (const w of Array.isArray(s?.waiting?.rows) ? s.waiting.rows : []) add(w, "waiting", w?.item);
  // A parked read that failed keeps an empty list beside `parkedUnreachable`; a waiting read may be whole or a floor.
  return { by, unassignedWaiting, parkedRead: need.questionsKnown, waitingRead: Array.isArray(s?.waiting?.rows) && !s.waiting.unreachable, waitingFloor: waitingFloor(s?.waiting) !== null };
}

const listOf = (s) => (Array.isArray(s?.projects?.projects) ? s.projects.projects.filter((p) => typeof p?.id === "string") : []);
/** Why the projects themselves cannot be listed, or null: no snapshot, or a projects file that is not there to read or does not load. */
const listTrouble = (view) => { const s = view?.data?.snapshot ?? null; return s === null ? snapshotMissingText(view) : fileTrouble(s.projects, "projects file", s); };
/** New project, at the page's head: a page of its own. */
export function projectsHeadEnd(view) {
  return changesOffered(view) && listTrouble(view) === null && listOf(view.data.snapshot).length > 0 ? html`<div class="wf-head__end">${newButton()}</div>` : null;
}
const newButton = () => ui.btn({ href: hrefOf("project-new"), icon: "plus", label: W.newTitle });

// ---- a line for each project ------------------------------------------------------------------------------------------------

/** The most projects the page draws before it links to all of them, and the most goals of one. */
export const PROJECTS_SHOWN = 12;
const GOALS_NAMED = 2;
const andList = (parts) => (parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`);
const firstUp = (text) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
const rowsOfGoals = (view) => (Array.isArray(view.data.goals?.goals) ? view.data.goals.goals : null);
const goalName = (view, g) => (operatorOf(view) && g.name !== null ? g.name : "A goal");

/** The goals a project works toward, as a person counts them: the ones that help none of its others, those with the earliest day first. */
function towardOf(view, id) {
  const by = new Map((rowsOfGoals(view) ?? []).map((g) => [g.id, g]));
  const all = goalsOfProject(view.data.goals ?? null, id).map((g) => by.get(g.id));
  const here = new Set(all.map((g) => g.id));
  return all.filter((g) => !g.helps.some((up) => here.has(up)));
}

/**
 * What is off in a project, the worst first: main that fails, a health target, its budget, a goal that is late. Then what of it is not known.
 * What is fine says nothing. `[{ words, tone }]`.
 */
function offOf(view, p) {
  const mains = mainRowsFor(mainFactsOf(view), p.members).filter((r) => !r.off && r.word === "fails");
  const red = mains.length === 0 ? null : `${firstUp(mainBranchOf(mains[0]))} is red${mains[0].since === null ? "" : ` for ${longAge(view.now - mains[0].since)}`}${mains.length > 1 ? ` in ${plural(mains.length, "repository", "repositories")}` : ""}`;
  const health = healthShort(view.data.healthByProject, p.id);
  const { used, taken, share } = spendWords(view.data.projectSplit?.projects?.[p.id] ?? null);
  const spent = share !== null && share > 0 && used !== null && Math.max(used, taken ?? 0) >= share ? `Its ${windowWords(view.data.projectSplit?.window).toLowerCase()} budget of ${usd2(share)} is used up` : null;
  const late = towardOf(view, p.id).filter(isLate);
  return [
    red === null ? null : { words: red, tone: "failed" }, health.tone === "attention" ? { words: health.words, tone: "attention" } : null,
    spent === null ? null : { words: spent, tone: "attention" }, late.length === 0 ? null : { words: `${goalName(view, late[0])} is late`, tone: "attention" },
    health.tone === "idle" ? { words: health.words, tone: null } : null,
  ].filter((off) => off !== null);
}
function offHtml(off) {
  if (off.length === 0) return null;
  return html`<small class="${off[0].tone === null ? "pcx pcx--idle" : `pcx tone-${off[0].tone}`}">${off[0].words}${off.length > 1 ? `, and ${count(off.length - 1)} more` : null}</small>`;
}

/** What works toward is a list of links; none is the way to the form, for whoever may open it. */
function towardHtml(view, p) {
  if (rowsOfGoals(view) === null) return html`<span class="pcn">${W.unknown}</span>`;
  const goals = towardOf(view, p.id);
  if (goals.length === 0) return changesOffered(view) ? html`<a class="link" href="${newGoalHref(p.id)}">${W.setGoal}</a>` : html`<span class="pcn">${W.noGoal}</span>`;
  const more = goals.length - GOALS_NAMED;
  const day = (g) => (operatorOf(view) || g.day === null ? null : `, ${dayWords(g.day, Math.floor(view.data.now / 86_400_000))}`);
  return html`${goals.slice(0, GOALS_NAMED).map((g, i) => html`${i > 0 ? ", " : null}<a class="pcg" href="${hrefOf("goal", { id: g.id })}">${goalName(view, g)}${day(g)}</a>`)}${more > 0 ? html` <a class="link" href="${hrefOf("goals", { project: p.id })}">and ${count(more)} more</a>` : null}`;
}

/** What needs a person in a project, by Needs you's own count; none is nothing at all, and a list that was not read is not known. */
function needHtml(view, id, across) {
  if (across.number === null) return html`<span class="pcn">${W.unknown}</span>`;
  const items = across.by.get(id) ?? [];
  const what = `${andList(needParts(items))} in ${id} for ${youOf(view)}`;
  return items.length === 0 ? null : html`<a class="wf-badge pcy" href="${hrefOf("parked", { project: id })}" aria-label="${what}" title="${what}">${count(items.length)}</a>`;
}

/** What could not be read, said once for every project. */
function unreadLines(view, across) {
  const main = mainFactsOf(view);
  const parts = view.data.partsNow ?? null;
  const need = across.number === null ? W.requestsUnread : [needsUnreadText(across.need), across.need.councilsUnread ? COUNCILS_UNREAD_TEXT : null].filter((w) => w !== null && w !== "").join(" ");
  return [
    need === "" ? null : html`${need} <a class="link" href="${hrefOf("parked")}">Needs you</a>`,
    rowsOfGoals(view) === null ? W.goalsUnread : null,
    parts !== null && parts.state !== "read" ? W.partsUnread : null,
    main !== null && (main.state !== "read" || main.rows.some((r) => !r.off && r.word === "unread")) ? W.mainUnread : null,
    view.data.projectSplit?.state === "unread" ? W.splitUnread : null,
    view.data.healthByProject?.state === "read" ? null : W.healthUnread,
  ].filter((said) => said !== null).map((said) => line(said));
}

/** `p-wpc-list`: a line for each project. More than a page of them stand with what needs a person first, then where something is off, then by name; what of those is behind the link is said there. */
export function projectsList(view) {
  const trouble = listTrouble(view);
  if (trouble) return card({ title: W.title, body: line(view?.data?.snapshot ? `${trouble} ${W.whichUnknown}` : trouble) });
  const s = view.data.snapshot;
  const list = listOf(s);
  if (list.length === 0) return card({ title: W.noneTitle, body: html`<p class="wf-say">${W.none}${changesOffered(view) ? null : ` ${W.noneViewer}`}</p>${changesOffered(view) ? html`<div class="tk__acts">${newButton()}</div>` : null}` });
  const across = needsAcross(view);
  const many = list.length > PROJECTS_SHOWN;
  const rank = (p) => (across.by.get(p.id) ?? []).length > 0 ? 0 : offOf(view, p).some((off) => off.tone !== null) ? 1 : 2;
  const ordered = many ? list.map((p) => [rank(p), p]).sort(([a, x], [b, y]) => a - b || x.id.localeCompare(y.id, "en", { numeric: true })).map(([, p]) => p) : list;
  const shown = many && view.query?.all !== true ? ordered.slice(0, PROJECTS_SHOWN) : ordered;
  const behind = ordered.slice(shown.length).filter((p) => rank(p) < 2).length;
  const act = changesOffered(view);
  const row = (p) => html`<tr><td data-label="${W.heads[0]}">${projectTag(p.id, s, hrefOf("project-home", { id: p.id }), "pcl")}${typeof p.name === "string" && p.name !== "" && p.name !== p.id ? html`<small class="pcw">${p.name}</small>` : null}${offHtml(offOf(view, p))}</td><td data-label="${W.heads[1]}">${towardHtml(view, p)}</td><td data-label="${W.heads[2]}">${projectPartsCell(view, p.id, { act, words: W })}</td><td class="num" data-label="${W.heads[3]}">${needHtml(view, p.id, across)}</td></tr>`;
  const head = html`<thead><tr>${W.heads.map((words, i) => html`<th scope="col"${i === 3 ? html` class="num"` : null}>${i === 3 && !operatorOf(view) ? "Needs a person" : words}</th>`)}</tr></thead>`;
  const more = shown.length === ordered.length ? null : html`<a class="cl-more" href="${`${hrefOf("projects", { all: "1" })}#p-wpc-list`}">All ${count(ordered.length)} projects${behind > 0 ? `, ${count(behind)} more with something for ${youOf(view)} or off` : null}</a>`;
  return html`<div class="wf-card"><table class="wt pct" aria-label="${W.title}">${head}<tbody>${shown.map(row)}</tbody></table>${more}${unreadLines(view, across)}</div>`;
}

// ---- what comes up, and what was merged ---------------------------------------------------------------------------------------

/** How many goals are said here before the Timeline's link stands for the rest. */
export const GOALS_ACROSS = 4;

/** `p-wpc-soon`: the next days a goal has, the earliest first: its own, or for one that is completed the day it can be proven (issue #1723). One that others help is marked as the goal of them all, any other by how it stands. */
export function projectsSoon(view) {
  if (listTrouble(view) !== null || listOf(view.data.snapshot).length === 0) return null;
  const s = view.data.snapshot;
  const end = html`<a class="link" href="${hrefOf("projects-timeline")}">${W.timeline}</a>`;
  if (rowsOfGoals(view) === null) return card({ title: W.soon, end, body: line(W.goalsUnread) });
  const by = new Map(rowsOfGoals(view).map((g) => [g.id, g]));
  const today = Math.floor(view.data.now / 86_400_000);
  const own = datedGoals(view.data.goals).map((d) => ({ ...d, at: Date.parse(d.dates[0]), when: d.dates.map((date) => dayWords(date, today)).join(" or ") }));
  const proofs = provenSoon(view.data.goals, view.data.now).map((d) => ({ ...d, projects: [], at: d.due, when: `proven from ${dayText(d.due, view.data.now)}` }));
  const goals = [...own, ...proofs].sort((a, b) => a.at - b.at);
  const rows = goals.slice(0, GOALS_ACROSS).map((d) => {
    const g = by.get(d.id);
    const tag = d.projects.length === 1 ? projectTag(d.projects[0], s) : null;
    return { mark: g.subgoals.length > 0 ? ui.icon("flag", { size: "sm" }) : goalMark(stateOf(g), operatorOf(view)), title: goalName(view, g), small: html`${tag}<span${isLate(g) ? html` class="tone-attention pcd"` : null}>${d.when}</span>`, href: hrefOf("goal", { id: g.id }) };
  });
  const rest = goals.length - rows.length;
  return card({ title: W.soon, end, body: rows.length === 0 ? line(W.noSoon) : html`${ui.lineList(rows)}${rest > 0 ? html`<a class="cl-more" href="${hrefOf("goals")}">${plural(rest, "more goal")}</a>` : null}` });
}

/** The most projects with a bar of their own; the rest are counted. */
export const MERGED_SHOWN = 6;

/** `p-wpc-merged`: how much each project had merged, the most first, or in words why there is no number. */
export function projectsMerged(view) {
  if (listTrouble(view) !== null || listOf(view.data.snapshot).length === 0) return null;
  const s = view.data.snapshot;
  const got = view.data.projectsDelivered ?? null;
  const part = got?.partial === true;
  const mine = got?.state === "ready" ? listOf(s).map((p) => ({ id: p.id, n: got.projects[p.id]?.merged ?? 0 })).filter(({ n }) => n > 0).sort((a, b) => b.n - a.n) : [];
  if (mine.length === 0) return card({ title: W.merged, sub: W.mergedSub, body: line(got?.state === "off" ? W.mergedOff : (got?.state === "ready" && !part) || got?.state === "not-started" ? W.mergedNone : W.mergedUnread) });
  const rest = mine.slice(MERGED_SHOWN).reduce((sum, { n }) => sum + n, 0);
  const bars = mine.slice(0, MERGED_SHOWN).map(({ id, n }) => html`<li>${projectTag(id, s, hrefOf("project-home", { id }))}<svg height="14" aria-hidden="true"><rect width="${`${Math.max(2, (n / mine[0].n) * 100).toFixed(1)}%`}" height="14" rx="4"/></svg><b>${count(n)}</b></li>`);
  return card({ title: W.merged, sub: `${W.mergedSub}${part ? ", at least" : ""}`, body: html`<ul class="hb" aria-label="Merged by project">${bars}</ul>${rest > 0 ? line(`${count(rest)} more in ${plural(mine.length - MERGED_SHOWN, "other project")}.`) : null}` });
}

// ---- the rest ---------------------------------------------------------------------------------------------------------------

/** What is of no project, or for a machine that is gone: a line each, and none where there is none. */
function loneRows(view) {
  const s = view.data.snapshot;
  const c = countsOf(s, view.now);
  const across = needsAcross(view);
  // Issue #1361: these start nowhere until someone moves them, and they are no request, so Needs you does not count them either.
  const gone = c.waitingRead ? s.waiting.rows.filter((row) => typeof row?.goneHost === "string").length : 0;
  const things = c.parkedRead ? across.lone : [];
  const jobs = c.waitingRead ? c.unassignedWaiting : 0;
  const lone = [jobs > 0 ? `${c.waitingFloor ? "at least " : ""}${plural(jobs, "job")} in line` : null, things.length > 0 ? plural(things.length, "request") : null].filter((part) => part !== null);
  const { whose, work } = loneOf(things);
  const homeless = work + jobs;
  const why = [whose.length === 0 ? null : `${andList(whose)} ${whose.length === 1 ? "is" : "are"} in no project`, homeless === 0 ? null : `${homeless === 1 ? "the repository or folder of one is" : `the repositories or folders of ${count(homeless)} are`} in none of them`].filter((w) => w !== null).join("; ");
  return [
    lone.length === 0 ? null : { icon: "info", title: `${firstUp(andList(lone))} of no project`, small: why, href: hrefOf(things.length > 0 ? "parked" : "tasks") },
    across.unlisted === 0 ? null : { icon: "parked", title: `${plural(across.unlisted, "more request")} past the ones read`, small: "whose project they are of is not known", href: hrefOf("parked") },
    gone === 0 ? null : { icon: "fleet", title: `${plural(gone, "job")} in line for a machine that is gone`, small: "Fleet says what to do", href: hrefOf("fleet") },
    c.waitingRead ? null : { icon: "hourglass", title: W.waitsUnread, small: "the waiting jobs could not be read", href: hrefOf("tasks") },
  ];
}

/** The most changes across repositories this card names; the board has every one. */
const SETS_ACROSS = 4;
/** Issue #1319: each change across repositories that is under way: how many of its parts are ready and what merges first, the ones that stopped first. */
function setRows(view) {
  const open = setsOnBoard(view.data.workSets ?? null, view.data.snapshot).filter((set) => set.lane !== "done");
  const rank = (set) => (set.state === "partly" ? 0 : set.all ? 1 : 2);
  const rows = [...open].sort((a, b) => rank(a) - rank(b)).slice(0, SETS_ACROSS).map((set) => {
    const say = setSay(set, { operator: operatorOf(view) });
    const item = set.cards.find((of) => of.lane === set.lane) ?? set.cards[0];
    return { icon: say.icon, title: `${setName(set)}, ${plural(set.parts.length, "part")}`, small: say.text, href: hrefOf("task", { item: item.item }) };
  });
  const rest = open.length - rows.length;
  return [...rows, rest > 0 ? { icon: "pr", title: `${plural(rest, "more change")} across repositories`, small: "each a card on the board", href: hrefOf("tasks") } : null, view.data.workSets?.state === "unread" ? { icon: "attention", title: W.setsUnread, small: W.tryAgain } : null];
}

/**
 * Issue #1285: a project whose id one of the console's own addresses takes (`/projects/timeline`) keeps working, with its
 * Overview at its own address, where the list's link goes too.
 */
const reservedRows = (list) => list.filter((p) => RESERVED_PROJECT_IDS.includes(p.id)).map((p) => ({ icon: "info", title: `${p.id} has an id the console keeps for its own pages`, small: `its Overview opens at /projects/${p.id}/overview, and doctor says how to move it`, href: hrefOf("project-home", { id: p.id }) }));

/** `p-wpc-rest`: what spans projects or is of none, only when there is any. */
export function projectsRest(view) {
  if (listTrouble(view) !== null || listOf(view.data.snapshot).length === 0) return null;
  const rows = [...setRows(view), ...loneRows(view), ...reservedRows(listOf(view.data.snapshot))].filter((row) => row !== null);
  return rows.length === 0 ? null : card({ title: ui.REST_TITLE, body: ui.ways(rows) });
}

// ---- a new project ------------------------------------------------------------------------------------------------------------

/** `p-wpc-new`, the page `/projects/new`: the form that makes a project (`project-add`, with its preview, its Confirm and its audit row). */
export function projectNew(view) {
  const trouble = listTrouble(view);
  if (trouble !== null) return card({ title: W.newTitle, body: line(view?.data?.snapshot ? `${trouble} ${W.whichUnknown}` : trouble) });
  if (!changesOffered(view)) return card({ title: W.newTitle, body: line(W.newReadOnly) });
  const fields = html`${ui.field({ label: "Id", id: "wps-id", control: ui.input({ id: "wps-id", name: "id", maxlength: 32, code: true, spellcheck: false }), hint: W.idHelp })}${ui.field({ label: "Name", id: "wps-name", control: ui.input({ id: "wps-name", name: "name", maxlength: 512 }), hint: W.nameHelp })}${ui.field({ label: "Repositories and folders", id: "wps-members", control: ui.textarea({ id: "wps-members", name: "members", rows: 3, placeholder: "github:acme/mobile" }), hint: W.membersHelp })}`;
  return html`<div class="wf-card"><form class="act wf-cardform" data-action="project-add" data-lands="${hrefOf("projects")}" autocomplete="off">${fields}<div class="tk__acts">${ui.btn({ type: "submit", kind: ["primary"], label: W.preview })}</div></form>${line(W.after)}</div>`;
}
