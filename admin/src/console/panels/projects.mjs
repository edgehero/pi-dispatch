/**
 * The Projects list as the WorkProjects card draws it (issue #1363, `/projects`): each project as a card that says how it is going, what
 * spans projects, and the form that makes a new one. A project opens on its own Overview (`project-overview.mjs`).
 *
 * WHERE EACH NUMBER COMES FROM. The tasks by lane are the board's own (`shortBoardOf`), a goal's slack and what waits on what the
 * roadmaps' (`goal-part.mjs`, `projects-timeline.mjs`), what was merged #1308's report, what was paid the budget split's, health
 * #1316's. Each is read apart (`project-pages-load.mjs`), so one that failed leaves its own line saying so on every card, never a zero,
 * and the rest stands.
 *
 * WHO SEES WHAT. A viewer and an agent read ids, references, counts and closed words; a goal's name is a person's words, an operator's.
 */
import { WORK_LANES } from "@edgehero/pi-dispatch/work-lanes";
import { needParts, needsAcross, loneOf } from "../project-needs.mjs";
import { cardItems, needsOffTask, shortBoardOf, withCouncilText } from "../task-board.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { RESERVED_PROJECT_IDS, hrefOf } from "../addresses.mjs";
import { shortRef } from "../../words.mjs";
import { setsOnBoard } from "../../work-set-view.mjs";
import { setName, setSay } from "../set-part.mjs";
import { datedGoals, GOAL_DATE_WORDS, goalDays, goalLinkTo, goalsOfProject, newGoalHref, slackWords } from "../goal-part.mjs";
import { usd2 } from "../../panel.mjs";
import { creditOf } from "./spend-parts.mjs";
import { changesOffered, count, plural, snapshotMissingText, waitingFloor } from "./common.mjs";
import { fileTrouble } from "./config.mjs";
import { decisionsOpenOf, decisionsUnreadOf } from "./goal-decisions.mjs";
import { HOME_LANES } from "./frame.mjs";
import { COUNCILS_UNREAD_TEXT, hrefTo, needsOf, needsUnreadText, pageMarks, slotOf } from "./overview.mjs";
import { timelineModel } from "./projects-timeline.mjs";
import { projectPartsLine } from "./progress-parts.mjs";
import { card, forPersons, healthShort, line, membersShort, operatorOf, projectTag, ROADMAP_MODE_WORDS, spendRow, spendWords, windowWords, youOf } from "./project-list-parts.mjs";
import { DELIVERED_DAYS } from "../../project-outcomes.mjs";
import { workItemOfRun } from "../../work-view.mjs";

/** The page's own words, for the ledger, the docs and the tests. */
export const PROJECTS_WORDS = Object.freeze({
  sub: "What each project works toward, and how it is going",
  title: "Projects",
  noneTitle: "No project yet",
  none: "A project groups repositories and folders, so their work has one board, one goal and one budget.",
  noneAct: "Make the first one below.",
  noneViewer: "An operator makes the first one.",
  noGoal: "No goal date yet.",
  setGoal: "Set one",
  whichUnknown: "Which projects there are is not known.",
  noTasks: "No open task.",
  offBoard: "Not on its board",
  tasksUnread: "Its tasks could not be read, so how many there are is not known.",
  merged: `Merged, ${DELIVERED_DAYS} days`,
  perMerged: "Per merged change",
  acrossTitle: "Across projects",
  timeline: "Timeline",
  requestsUnread: "The requests that wait could not be read, so how many there are is not known.",
  heldUnread: "What is held for the runs that are going is not known, so a project may have more set aside than its card says.",
  decisionsUnread: "whether it waits for a decision is not known",
  roadmapsUnread: "what they hold up is not known: the roadmaps could not be read",
  setsUnread: "The changes across repositories could not be read, so one that waits may be missing here. The next refresh tries again.",
  newTitle: "New project",
  newHelp: "Group repositories and folders, give it a goal and a budget",
  idHelp: "a-z, 0-9 and dashes: its name in every address, and it stays",
  nameHelp: "what a person calls it; leave it out and the id is shown",
  membersHelp: "one a line; a repository or folder belongs to one project",
  preview: "Preview the project",
  after: "Nothing is written before you confirm. Its goal, its budget and its roadmap are set on its own page after that.",
  newViewer: "An operator makes a project.",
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

/**
 * Issue #1285: a project whose id one of the console's own addresses takes (`/projects/timeline`) keeps working, with its
 * Overview at its own address; the list says so under the cards, and its link above already goes there.
 */
function reservedNote(list) {
  const taken = list.filter((p) => RESERVED_PROJECT_IDS.includes(p?.id));
  if (taken.length === 0) return null;
  return line(html`${taken.map((p, i) => html`${i > 0 ? "; " : ""}<a class="link" href="${hrefOf("project-home", { id: p.id })}">${p.id}</a> has an id the console keeps for its own pages (/projects/${p.id}), so its Overview opens at /projects/${p.id}/overview`)}. The console makes no new project of such an id; doctor says how to move it.`);
}


/** The id of the form that makes a project, which the page's head and the last card open. */
export const NEW_PROJECT_ID = "p-wps-new";
const listOf = (s) => (Array.isArray(s?.projects?.projects) ? s.projects.projects.filter((p) => typeof p?.id === "string") : []);
/** Why the projects themselves cannot be listed, or null: no snapshot, or a projects file that is not there to read or does not load. */
const listTrouble = (view) => { const s = view?.data?.snapshot ?? null; return s === null ? snapshotMissingText(view) : fileTrouble(s.projects, "projects file", s); };
/** Every goal with a day and what it stands on: the timeline's model, else the goals alone. */
function goalsOf(view) {
  const t = timelineModel(view);
  return t !== null ? { t, goals: t.goals } : { t: null, goals: datedGoals(view?.data?.goals ?? null) };
}

/** New project, at the page's head. */
export function projectsHeadEnd(view) {
  return changesOffered(view) && listTrouble(view) === null ? html`<div class="wf-head__end">${ui.btn({ href: `#${NEW_PROJECT_ID}`, kind: ["primary"], icon: "plus", label: W.newTitle })}</div>` : null;
}

// ---- a project's card -------------------------------------------------------------------------------------------------------

/** The legend's words of each lane; Done is no work in flight. */
const LANE_KEYS = Object.freeze({ line: "in line", work: "working", review: "in review", merge: "to merge" });
/** The most pieces a project's bar of tasks has: past it a piece stands for more than one, and each lane with a task keeps one. */
const BAR_PIECES = 24;

/** What of a project's items (Needs you's) stands on no task of its board's Needs you lane, one by one by the rule Home counts such by (`needsOffTask`). */
const offTask = (view, across, id) => (across.by.get(id) ?? []).filter((it) => needsOffTask(view.data.snapshot, [it], 1) !== 0);

/** What waits for a person and its jobs in line in words, each with what is not known of it: of all of them (`items`), or of the ones off the board. */
function waitsLine(view, c, of, { all, items }) {
  const waiting = `${c.waitingFloor ? "at least " : ""}${plural(of.waiting, "job")} in line`;
  const council = of.council === 0 ? null : `${plural(of.council, "request")} with its council`;
  if (all) return line(`${[c.parkedRead ? `${plural(items.length, "request")} ${items.length === 1 ? "waits" : "wait"} for ${youOf(view)}` : `How many requests wait for ${youOf(view)} is not known`, council, c.waitingRead ? waiting : "how many jobs are in line is not known"].filter((w) => w !== null).join(", ")}.`);
  const parts = [items.length === 0 ? null : `${andList(needParts(items))} for ${youOf(view)}`, council, of.waiting === 0 ? null : waiting].filter((w) => w !== null);
  // An agent's copy of a waiting job leaves out the item it is on (`behindHtml` says so on Needs you), so one no card names may be a task or not.
  const unplaced = of.unplaced === 0 ? null : `Whether ${plural(of.unplaced, "job")} in line ${of.unplaced === 1 ? "is" : "are"} on its board is not known here.`;
  return parts.length === 0 && unplaced === null ? null : line([parts.length === 0 ? null : `${W.offBoard}: ${parts.join(", ")}.`, unplaced].filter((w) => w !== null).join(" "));
}

function lanesHtml(view, id, c) {
  const s = view.data.snapshot;
  const board = shortBoardOf(s, id, view.now);
  const mine = c.by.get(id) ?? { parked: 0, waiting: 0, council: 0, off: { parked: 0, waiting: 0, council: 0, unplaced: 0 } };
  // The lanes were not read: the requests and the jobs in line are read apart, and still stand.
  if (board === null) return html`${line(W.tasksUnread)}${c.parkedRead || c.waitingRead ? waitsLine(view, c, mine, { all: true, items: needsAcross(view).by.get(id) ?? [] }) : null}`;
  const off = waitsLine(view, c, mine.off, { all: false, items: c.parkedRead ? offTask(view, needsAcross(view), id) : [] });
  const total = board.flight;
  const least = board.read === "partial" ? "at least " : "";
  if (total === 0) return html`<p class="pc__goal pc__goal--none">${least === "" ? W.noTasks : "No open task in what was read; more may be open."}</p>${off}`;
  const lanes = WORK_LANES.filter((lane) => lane !== "done").map((lane) => ({ lane, n: board.lanes[lane].total, tone: HOME_LANES[lane].tone })).filter((l) => l.n > 0);
  // The tasks its council has for now are none of a person's, as on the board (#1240): said beside the lane's number.
  const held = board.lanes.you.council ?? 0;
  const pieces = (n) => (total <= BAR_PIECES ? n : Math.max(1, Math.round((n / total) * BAR_PIECES)));
  const word = (n) => `${least}${count(n)} ${operatorOf(view) ? (n === 1 ? "needs you" : "need you") : n === 1 ? "needs a person" : "need a person"}`;
  const key = ({ lane, n }) => (lane === "you" ? [n === held ? null : word(n - held), withCouncilText(n - held, held)].filter((w) => w !== null).join(" ") : `${least}${count(n)} ${LANE_KEYS[lane]}`);
  return html`<div class="lb"><div class="lb__bar" role="img" aria-label="${`${least}${plural(total, "task")} by lane`}">${lanes.flatMap((l) => Array.from({ length: pieces(l.n) }, () => html`<span class="lb__s tone-${l.tone}"></span>`))}</div><div class="lb__k">${lanes.map((l) => html`<span class="tone-${l.tone}"><i></i>${key(l)}</span>`)}</div></div>${off}`;
}

/** Its goal: name, day and slack, and how many decisions it waits for. */
function goalHtml(view, p) {
  const waits = decisionsOpenOf(view, p.id);
  const asks = decisionsUnreadOf(view, p.id) ? ` · ${W.decisionsUnread}` : waits === 0 ? null : html` · waits for ${plural(waits, "decision")}`;
  if (!Array.isArray(view.data.goals?.goals)) return html`<p class="pc__goal pc__goal--none">${GOAL_DATE_WORDS.unread}${asks}</p>`;
  const [g = null, ...more] = goalsOfProject(view.data.goals ?? null, p.id);
  if (g === null) return html`<p class="pc__goal pc__goal--none">${W.noGoal}${changesOffered(view) ? html` <a class="link" href="${newGoalHref(p.id)}">${W.setGoal}</a>` : null}${asks}</p>`;
  const slack = slackWords(g);
  return html`<p class="pc__goal">${ui.icon("flag", { size: "sm" })}<span><b>${goalLinkTo(g, `${operatorOf(view) && g.name !== null ? g.name : "Its goal"}, ${goalDays(g, view.data.now)}`)}</b> · ${slack}${more.length > 0 ? `, and ${plural(more.length, "more goal")}` : ""}${asks}</span></p>`;
}

/** What it merged and what each cost: a report's numbers, or in words why there are none. */
function deliveredHtml(view, id) {
  const got = view.data.projectsDelivered ?? null;
  const own = got?.state === "ready" ? got.projects[id] ?? null : null;
  const least = got?.partial === true ? "at least " : "";
  const none = got?.state === "off" ? "not followed" : got?.state === "ready" || got?.state === "not-started" ? null : "not known";
  const merged = none ?? (own === null || !(own.merged > 0) ? (least === "" ? "none" : "not known") : `${least}${count(own.merged)}`);
  const each = none ?? (own === null || !(own.merged > 0) ? (least === "" ? "none" : "not known") : own.costPerMergedMicros === null ? "not known" : `${usd2(own.costPerMergedMicros)}${own.creditPerMergedMicros > 0 ? ` and ${creditOf(own.creditPerMergedMicros)}` : ""}`);
  return html`<dl class="pc__n"><div><dt>${W.merged}</dt><dd>${merged}</dd></div><div><dt>${W.perMerged}</dt><dd>${each}</dd></div></dl>`;
}

/** Its council's mode with its record, where the project has one that is on. */
function councilChip(view, p) {
  if (!p.council || p.council.mode === "off") return null;
  const t = view.data.councilTallies?.[p.id] ?? null;
  const mode = p.council.mode === "advise" ? "council advises" : p.council.mode === "decide" ? "council set to decide" : "council in shadow";
  return html`<span class="pc__c">${ui.icon("fleet", { size: "sm" })}${mode}${t === null ? ", its record not known" : t.would > 0 ? `, ${count(t.agreed)} of ${count(t.would)}` : null}</span>`;
}

/** How its roadmap is kept, and how many of its items an open item blocks. */
function roadmapChip(view, p, t) {
  const mode = p.roadmap?.mode ?? "off";
  if (mode === "off") return html`<span class="pc__c">${ui.icon("flag", { size: "sm" })}no roadmap</span>`;
  const read = t !== null && !t.unread.includes(p.id);
  const blocked = read ? new Set(t.rows.filter((r) => r.project === p.id && r.blocked).map((r) => r.ref)).size : null;
  return html`<span class="pc__c">${ui.icon("flag", { size: "sm" })}${ROADMAP_MODE_WORDS[mode] ?? "it has a roadmap"}, ${blocked === null ? "blocked not known" : blocked === 0 ? "none blocked" : `${count(blocked)} blocked`}</span>`;
}

/** What it works on next by its roadmap: Now's references with the way to the roadmap, where its lanes were read. */
function nowChip(view, p) {
  if ((p.roadmap?.mode ?? "off") === "off") return null;
  const now = (Array.isArray(view.data.roadmaps?.rows) ? view.data.roadmaps.rows : []).find((r) => r?.project === p.id)?.read?.current?.roadmap?.lanes?.now;
  if (!Array.isArray(now)) return null;
  return html`<span class="pc__c">${ui.icon("layers", { size: "sm" })}<a class="link" href="${hrefOf("project-roadmap", { id: p.id })}">Now</a> ${now.length === 0 ? "nothing" : refsWords(now.map((ref) => shortRef(ref)))}</span>`;
}

function projectCard(view, p, { marks, c, goals, t }) {
  const s = view.data.snapshot;
  const split = view.data.projectSplit ?? null;
  const spend = split?.projects?.[p.id] ?? null;
  const { held, plans, credit } = spendWords(spend);
  const health = healthShort(view.data.healthByProject, p.id);
  const named = typeof p.name === "string" && p.name !== "" && p.name !== p.id ? html`<b>${p.name}</b> ` : null;
  return html`<article class="pc">
<div class="pc__top">${slotOf(view, Object.hasOwn(marks, p.id) ? marks[p.id] : null)}${projectTag(p.id, s, hrefOf("project-home", { id: p.id }))}<span class="pc__r">${named}${membersShort(p.members)}</span></div>
${goalHtml(view, p)}
${lanesHtml(view, p.id, c)}
${projectPartsLine(view, p.id, { act: changesOffered(view) })}
${deliveredHtml(view, p.id)}
${spendRow({ label: windowWords(split?.window), spend })}${held === null ? null : line(held)}${plans === null ? null : line(plans)}${credit === null ? null : line(credit)}
<div class="pc__f"><p class="${health.tone === null ? "pc__h pc__h--none" : `pc__h tone-${health.tone}`}">${health.tone === null ? null : html`<span class="dot"></span>`}${health.words}</p>${councilChip(view, p)}${roadmapChip(view, p, t)}${nowChip(view, p)}</div>
</article>`;
}

/** `p-wps-grid`: a card per project, and the way to a new one. */
export function projectsGrid(view) {
  const trouble = listTrouble(view);
  if (trouble) return card({ title: W.title, body: line(view?.data?.snapshot ? `${trouble} ${W.whichUnknown}` : trouble) });
  const s = view.data.snapshot;
  const list = listOf(s);
  if (list.length === 0) return card({ title: W.noneTitle, body: html`<p class="wf-say">${W.none} ${changesOffered(view) ? W.noneAct : W.noneViewer}</p>` });
  const at = { marks: pageMarks(view)?.projects ?? {}, c: countsOf(s, view.now), ...goalsOf(view) };
  const more = changesOffered(view) ? html`<a class="pc pc--new" href="${`#${NEW_PROJECT_ID}`}">${ui.icon("plus")}<b>${W.newTitle}</b><small>${W.newHelp}</small></a>` : null;
  // Said once for all of them: what is held comes from every machine's own list of what it runs.
  const spends = Object.values(view.data.projectSplit?.projects ?? {}).map(spendWords);
  const unheld = spends.some((w) => !w.heldKnown && w.held === null && w.used !== null) ? line(W.heldUnread) : null;
  return html`<div class="pcs">${list.map((p) => projectCard(view, p, at))}${more}</div>${unheld}${reservedNote(list)}`;
}

// ---- across projects ----------------------------------------------------------------------------------------------------------

/** How many goals are said here before the Timeline's link stands for the rest. */
export const GOALS_ACROSS = 5;
const nextLi = (icon, title, small) => html`<li>${ui.icon(icon, { size: "sm" })}<span><b>${title}</b>${small === null ? null : html`<small>${small}</small>`}</span></li>`;
const refsWords = (refs) => (refs.length < 2 ? refs.join("") : refs.length <= 3 ? `${refs.slice(0, -1).join(", ")} and ${refs.at(-1)}` : `${refs.slice(0, 3).join(", ")} and ${refs.length - 3} more`);

/** The roadmap items that wait for a person now (`forPersons`); with `asked`, by one of Needs you's requests and not by the flow's own word. */
const parkedFor = (t, { asked = false } = {}) => [...new Set(t.rows.filter((r) => forPersons(r.item?.status) && (!asked || r.item.status.parked.some((p) => p.by !== "wait"))).map((r) => r.ref))];

/** The most projects named with how many each has; the rest are counted. */
export const PROJECTS_NAMED = 5;
const andList = (parts) => (parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`);

/** Whose the requests are: how many each project has, the most first, and of no project; with why the cards' tasks add up to another number. */
function whoseText(view, across) {
  const s = view.data.snapshot;
  const each = [...across.by].map(([id, items]) => [id, items.length]).sort((a, b) => b[1] - a[1]);
  const rest = each.slice(PROJECTS_NAMED);
  const parts = [...each.slice(0, PROJECTS_NAMED).map(([id, n]) => `${id} ${count(n)}`), ...(rest.length === 0 ? [] : [`${plural(rest.length, "more project")} ${count(rest.reduce((sum, [, n]) => sum + n, 0))}`])];
  const tail = [across.lone.length === 0 ? null : `${count(across.lone.length)} of no project`, across.unlisted === 0 ? null : `${count(across.unlisted)} past the ones read, whose project is not known`].filter((w) => w !== null);
  // A card says how many tasks need a person and what is on none of them, so a task with two requests is one there.
  const tasks = each.map(([id]) => ({ id, you: shortBoardOf(s, id, view.now)?.lanes.you ?? null }));
  const cards = tasks.some(({ you }) => you === null) ? null : tasks.reduce((sum, { id, you }) => sum + you.total - (you.council ?? 0) + offTask(view, across, id).length, 0);
  const things = each.reduce((sum, [, n]) => sum + n, 0);
  const why = cards === null || cards === things ? null : cards < things ? " A card counts its tasks, so a task with two of them is one there." : " A card counts its tasks, which were read a moment before, so it may say more.";
  const all = [...parts, ...tail];
  return all.length === 0 ? "" : `${all.length === 1 ? all[0] : `${all.slice(0, -1).join(", ")}, and ${all.at(-1)}`}.${why ?? ""}`;
}

/**
 * How many requests wait for a person: Needs you's own number (`needsCountOf`), what it is made of and whose they are, and the roadmap
 * items that wait on them, down every arrow and across projects. "Nothing needs you" is said only where every part was read.
 */
function requestsLi(view, t) {
  const link = html`<a class="link" href="${hrefOf("parked")}">Needs you</a>`;
  const across = needsAcross(view);
  const { need, number } = across;
  const unread = needsUnreadText(need);
  const council = need.withCouncil.length === 0 ? null : `${plural(need.withCouncil.length, "request")} ${need.withCouncil.length === 1 ? "is with its council" : "are with their councils"} first.`;
  const li = (icon, title, ...lines) => html`<li>${ui.icon(icon, { size: "sm" })}<span><b>${title}</b>${lines.filter((words) => words !== null && words !== "").map((words) => html`<small>${words}</small>`)}</span></li>`;
  if (number === null) return li("parked", "How many requests wait is not known", html`${W.requestsUnread} ${link}`);
  const you = youOf(view);
  const n = number.count;
  if (n === 0) return number.atLeast ? li("parked", `What needs ${you} is not all known`, html`${unread} ${link}`, council) : li("done", `Nothing needs ${you}`, html`${council === null ? null : `${council} `}${link}`);
  const waits = `${number.atLeast ? "At least " : ""}${plural(n, "request")} ${n === 1 ? "waits" : "wait"} for ${you}`;
  const made = `${andList(needParts([...across.by.values(), across.lone].flat(), { questions: need.questionsMore, failed: Math.max(0, across.unlisted - need.questionsMore) }))}.`;
  const whose = [whoseText(view, across), council].filter((w) => w !== null && w !== "").join(" ");
  // Councils nobody could read hide no request: each is counted here, and that is said.
  const last = [unread, need.councilsUnread ? COUNCILS_UNREAD_TEXT : null].filter((w) => w !== null && w !== "").join(" ");
  if (t === null) return li("parked", waits, html`${W.roadmapsUnread}. ${link}`, made, whose, last);
  const asked = parkedFor(t, { asked: true });
  const held = [...new Set(asked.flatMap((ref) => t.heldUp(ref)))].filter((ref) => !asked.includes(ref));
  const cut = t.unread.length === 0 ? null : ` The roadmap of ${t.unread.join(", ")} could not be read, so it may be more.`;
  if (held.length === 0) return li("parked", waits, html`no other roadmap item waits on them.${cut} ${link}`, made, whose, last);
  return li("parked", `${waits}, and ${n === 1 ? "holds" : "hold"} up ${plural(held.length, "item")}`, html`${refsWords(held.map(t.short))} ${held.length === 1 ? "waits on what one of them decides" : "each wait on what one of them decides"}.${cut} ${link}`, made, whose, last);
}

/** A goal over its projects: its day, its slack, and what on its path waits for a person. */
function goalLi(view, g, t) {
  const parked = t === null ? [] : parkedFor(t);
  const waits = (g.got?.path ?? []).map((row) => row.ref).filter((ref) => parked.includes(ref));
  const slack = slackWords(g);
  const on = waits.length === 0 ? null : ` ${refsWords(waits.map(t.short))} ${waits.length === 1 ? "waits" : "wait"} for ${youOf(view)} on its path.`;
  return nextLi("flag", `${operatorOf(view) && g.name !== null ? g.name : "A goal"}, ${goalDays(g, view.data.now)}`, `${refsWords(g.projects)}: ${slack}.${on ?? ""}`);
}

/** The jobs in line over every project, and the work whose repository or folder is in none of them. */
function loneLis(view, c) {
  const s = view.data.snapshot;
  const n = [...c.by.values()].reduce((sum, k) => sum + k.waiting, 0) + c.unassignedWaiting;
  const tasks = html`<a class="link" href="${hrefTo(view, "tasks", {})}">Tasks</a>`;
  // Issue #1361: these start nowhere until someone moves them, and they are no request, so Needs you does not count them either.
  const gone = c.waitingRead ? s.waiting.rows.filter((row) => typeof row?.goneHost === "string").length : 0;
  const stuck = gone === 0 ? null : html` ${count(gone)} of them ${gone === 1 ? "is" : "are"} for a machine that is gone. <a class="link" href="${hrefTo(view, "fleet", {})}">Fleet</a> says what to do.`;
  const inLine = nextLi("hourglass", !c.waitingRead ? "How many jobs are in line is not known" : n === 0 && !c.waitingFloor ? "No job is in line" : `${c.waitingFloor ? "at least " : ""}${plural(n, "job")} in line`, !c.waitingRead ? html`the waiting jobs could not be read. ${tasks}` : html`over every project. ${tasks}${stuck === null ? null : html`.${stuck}`}`);
  // What needs a person and is no project's stands on no card, so it is said here with why: the cards and these add up to the number above.
  const things = c.parkedRead ? needsAcross(view).lone : [];
  const jobs = c.waitingRead ? c.unassignedWaiting : 0;
  const lone = [jobs > 0 ? `${plural(jobs, "job")} in line` : null, things.length > 0 ? plural(things.length, "request") : null].filter((part) => part !== null);
  const { whose, work } = loneOf(things);
  const homeless = work + jobs;
  const why = [whose.length === 0 ? null : `${andList(whose)} ${whose.length === 1 ? "is" : "are"} no project's`, homeless === 0 ? null : `${homeless === 1 ? "the repository or folder of one is" : `the repositories or folders of ${count(homeless)} are`} in none of them`].filter((w) => w !== null).join("; ");
  const none = lone.length === 0 ? null : nextLi("info", `${lone.join(" and ")} ${jobs + things.length === 1 ? "belongs" : "belong"} to no project`, html`${why}. ${tasks}`);
  return Array.isArray(s?.projects?.projects) ? html`${inLine}${none}` : inLine;
}

/** The most changes across repositories this card names; the board has every one. */
const SETS_ACROSS = 4;
/** Issue #1319: each change across repositories that is under way: how many of its parts are ready and what merges first, the ones that stopped first. */
function setLis(view) {
  const open = setsOnBoard(view.data.workSets ?? null, view.data.snapshot).filter((set) => set.lane !== "done");
  const rank = (set) => (set.state === "partly" ? 0 : set.all ? 1 : 2);
  const rows = [...open].sort((a, b) => rank(a) - rank(b)).slice(0, SETS_ACROSS).map((set) => {
    const say = setSay(set, { operator: operatorOf(view) });
    const item = set.cards.find((card) => card.lane === set.lane) ?? set.cards[0];
    return nextLi(say.icon, `${setName(set)}, ${plural(set.parts.length, "part")}`, html`${say.text}. <a class="link" href="${hrefOf("task", { item: item.item })}">Open</a>`);
  });
  const rest = open.length - rows.length;
  return html`${rows}${rest > 0 ? nextLi("pr", `${plural(rest, "more change")} across repositories`, html`each a card on the <a class="link" href="${hrefOf("tasks")}">board</a>.`) : null}`;
}

/** `p-wps-across`: what waits for a person over all projects and what it holds up, each goal with a day, what is in line and what belongs to no project. */
export function projectsAcross(view) {
  if (listTrouble(view) !== null || listOf(view.data.snapshot).length === 0) return null;
  const c = countsOf(view.data.snapshot, view.now);
  const { t, goals } = goalsOf(view);
  const rest = goals.length - GOALS_ACROSS;
  const more = rest <= 0 ? null : nextLi("flag", `${plural(rest, "more goal")}`, html`each on the <a class="link" href="${hrefOf("projects-timeline")}">${W.timeline}</a>.`);
  return card({ title: W.acrossTitle, end: html`<a class="link" href="${hrefOf("projects-timeline")}">${W.timeline}</a>`, body: html`<ul class="wf-next">${requestsLi(view, t)}${goals.slice(0, GOALS_ACROSS).map((g) => goalLi(view, g, t))}${more}${setLis(view)}${loneLis(view, c)}</ul>${view.data.workSets?.state === "unread" ? line(W.setsUnread) : null}` });
}

// ---- a new project ------------------------------------------------------------------------------------------------------------

/** `p-wps-new`: the form that makes a project (`project-add`, with its preview, its Confirm and its audit row). */
export function projectsNew(view) {
  if (listTrouble(view) !== null) return null;
  if (!changesOffered(view)) return card({ title: W.newTitle, body: line(operatorOf(view) ? W.newReadOnly : W.newViewer) });
  const fields = html`${ui.field({ label: "Id", id: "wps-id", control: ui.input({ id: "wps-id", name: "id", maxlength: 32, code: true, spellcheck: false }), hint: W.idHelp })}${ui.field({ label: "Name", id: "wps-name", control: ui.input({ id: "wps-name", name: "name", maxlength: 512 }), hint: W.nameHelp })}${ui.field({ label: "Repositories and folders", id: "wps-members", control: ui.textarea({ id: "wps-members", name: "members", rows: 3, placeholder: "github:acme/mobile" }), hint: W.membersHelp })}`;
  return card({ title: W.newTitle, body: html`<form class="act wf-cardform" data-action="project-add" autocomplete="off">${fields}<div class="tk__acts">${ui.btn({ type: "submit", kind: ["sm", "primary"], label: W.preview })}</div></form>${line(W.after)}` });
}
