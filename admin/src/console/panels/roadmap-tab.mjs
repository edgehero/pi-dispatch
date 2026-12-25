/**
 * A project's Roadmap tab as the WorkRoadmap card draws it (issue #1363, `/projects/<id>/roadmap`): the goal and how far it is,
 * Now, Next and Later, a plan in short, what waits for you, what changed and why, how the roadmap is kept, and the timeline of
 * what waits on what. Every read and every write is the tab's own from before (`roadmap.mjs`'s model, `roadmap-actions.mjs`):
 * a move, a pin, applying a request, keeping the roadmap as it is, drive's switches and Update now each keep their preview, their
 * Confirm or their Undo, and their audit row. This file draws them.
 *
 * WHO SEES WHAT. An operator reads the flow's one-line reasons, the goals and, where pi-dispatch has worked on an item, its title
 * (`roadmapTitles`, read for an operator's page alone and never for the fleet chat's copy of it). A viewer reads references,
 * lanes, statuses and pi-dispatch's facts: a reason is model text, a title a stranger's, the goals the person's
 * (REQ-CONSOLE-SECURITY). Forms are drawn for an operator on a console that takes changes.
 *
 * THE THREE MARKS (the old RoadmapPage card's): a title in bold is the issue's, a line with the pencil is the flow's reason, a line
 * with the shield is pi-dispatch's facts (what holds it, what it cost so far, its forecast, what it waits on). The legend under
 * the lanes says so.
 *
 * THE GOAL (`p-wrm-goal`): its name and day (projects.json's `goal`), its slack and its path over every project that shares it
 * (`goal-part.mjs`), and the form that sets it (`project-goal-actions.mjs`); under it the words the flow steers by, the
 * roadmap's `goals`, which are another thing.
 *
 * WHAT THE CARD DRAWS AND THIS DOES NOT: other projects' items that wait on this one. A forecast is the flow's own: none is
 * made from what each kind of task took.
 */
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { hrefOf } from "../addresses.mjs";
import { WORK_LANES } from "@edgehero/pi-dispatch/work-lanes";
import { automationName } from "@edgehero/pi-dispatch/automation-name";
import { ROADMAP_ASK_TITLE_MAX, ROADMAP_MAKE_FORGES } from "@edgehero/pi-dispatch/roadmap-asks";
import { ROADMAP_ALONE_NOW, ROADMAP_DEFAULTS } from "@edgehero/pi-dispatch/projects";
import { datedGoals, goalDays, goalLines, goalOnGantt, GOAL_DATE_WORDS } from "../goal-part.mjs";
import { projectGoalForm } from "../project-goal-actions.mjs";
import { councilHref, councilViewerText, councilWhy } from "../council-part.mjs";
import { councilFlagged, councilStands } from "../../council-view.mjs";
import { NEED_FLAGGED, itemMark } from "../needs-you.mjs";
import { HOME_LANES } from "./home.mjs";
import { fromPlanTag, roadmapPlans } from "./goal.mjs";
import { decisionsOpenOf, goalDecisionsOf } from "./goal-decisions.mjs";
import { NOT_YET, forPersons, itsCouncilLink, withItsCouncil } from "./project-list-parts.mjs";
import { roadmapUpdateText } from "./run.mjs";
import { clockHtml, dayText, exactTimeHtml, moneyHtml, residentQuestionHref, snapshotMissingText, timeHtml, withCreditHtml } from "./common.mjs";
import { ROADMAP_DONE_DAYS, ROADMAP_DONE_MAX, ROADMAP_ESTIMATE_DAYS, WITH_COUNCIL } from "../roadmap-status.mjs";
import { COUNCIL_LANE_WORDS } from "../task-board.mjs";
import { DONE_WORDS, DRIVE_LINKS_UNREAD, ROADMAP_LANE_LABELS, ROADMAP_LANE_ORDER, ROADMAP_LANE_ROWS, roadmapDoneRows, roadmapModel, roadmapTimelineRows, waitWho, writerText } from "./roadmap.mjs";
import { DRIVE_BAR, shadowBar } from "@edgehero/pi-dispatch/roadmap-drive";
import { GANTT_RANGES, GANTT_RANGE_WORDS, GANTT_TO_GOAL, GANTT_WEEKS_MAX, councilDrawnText, ganttLegend, ganttOutside, ganttSvg } from "./roadmap-gantt.mjs";

/** The tab's own words, exported for the ledger and the tests. */
export const ROADMAP_TAB_WORDS = Object.freeze({
  goalTitle: "Goal",
  goalViewer: "The flow steers by goals a person wrote; they are shown to operators.",
  goalNone: "No goals are written for the flow: it keeps the roadmap from the items alone.",
  goalsHead: "What the flow steers by",
  goalsChange: "Change these words",
  editGoals: "Edit goals",
  lanesTitle: "Now, Next, Later",
  marks: "the issue's title in bold; the flow's reason; pi-dispatch's facts",
  fromPlanNote: "from a plan: a person confirmed it in New task, and the plan moves its next one into Now when one of it closes.",
  nowEmpty: "Nothing is being worked.",
  laneEmpty: "Empty.",
  notPlanned: "Not planned",
  noRoadmap: "No roadmap kept yet",
  noRoadmapBody: "The lanes appear after the first update is kept.",
  move: "Move",
  noscript: "Moving and pinning need JavaScript, as every change on the console does.",
  timelineTitle: "Timeline: what waits on what",
  timelineEmpty: "Nothing on Now, Next or Later, and nothing done in the last 14 days.",
  timelineFoot: "A forecast is the flow's estimate, and an estimate is the roadmap's order drawn in time: neither is a promise.",
  aloneTitle: "What it may change alone",
  runsTitle: "When and how it runs",
  timelineDrag: "Drag a row by its label up or down its lane to move the item there, as on the lanes; a move to another lane is made on the lanes.",
  asTable: "The same, as a table",
  waitingTitle: (you) => `Waiting for ${you}`,
  waitingNone: (you) => `Nothing waits for ${you} on this roadmap.`,
  waitingFoot: "The flow may not make these alone; each is judged again against the roadmap as it is when it is answered.",
  changedTitle: "What changed, and why",
  changedNone: "No change is logged yet.",
  keepTitle: "How this roadmap is kept",
});
const W = ROADMAP_TAB_WORDS;

const laneLabel = (lane) => ROADMAP_LANE_LABELS[lane] ?? (lane === null || lane === undefined ? "no lane" : String(lane));
const card = ({ title, sub = null, end = null, body }) => html`<div class="wf-card"><div class="wf-card__h"><h2>${title}</h2>${sub === null ? null : html`<span class="wf-card__sub">${sub}</span>`}${end === null ? null : html`<span class="wf-card__end">${end}</span>`}</div>${body}</div>`;
const say = (bold, text = null) => html`<p class="wf-say"><span>${bold === null ? null : html`<b>${bold}</b> `}${text}</span></p>`;
const note = (text) => html`<p class="wf-sys__l">${text}</p>`;
const tile = (title, text) => html`<article class="stt">${ui.mark()}<div><b>${title}</b><p>${text}</p></div></article>`;
/** Facts as the card draws them, each value one run of words (a `dd` lays out its children apart, so words and a link stay together). */
const props = (rows) => html`<dl class="wf-props">${rows.filter(Boolean).map(([k, v]) => html`<div><dt>${k}</dt><dd><span>${v}</span></dd></div>`)}</dl>`;
const fold = (title, sub, body, { cls = null, attrs = null } = {}) => html`<details class="${cls === null ? "wf-fold" : `wf-fold ${cls}`}"${attrs}><summary>${ui.icon("chev-r", { size: "sm" })}<b>${title}</b>${sub === null ? null : html`<span>${sub}</span>`}</summary><div class="wf-fold__b">${body}</div></details>`;
const nextRow = (icon, title, small = null, more = null) => html`<li>${ui.icon(icon, { size: "sm" })}<span><b>${title}</b>${small === null ? null : html` <small>${small}</small>`}${more}</span></li>`;
/** The parts above, for the roadmap's other pages (an update's, `roadmap-update.mjs`), so each draws the card's parts one way. */
export const ROADMAP_PARTS = Object.freeze({ card, say, note, tile, props, fold, nextRow });

/** Issue #1363: an item's own page, under its project's roadmap (the WorkRoadmapItem card), which each item the tab draws links to. */
export const roadmapItemHref = (id, ref) => hrefOf("project-roadmap-item", { id, item: ref });

/** A reference as the tab draws it: short where the project's members let it be, whole in its title. */
export function refHtml(m, ref) {
  const shown = m.short(ref);
  return shown === ref ? html`<span class="code">${ref}</span>` : html`<span class="code" title="${ref}">${shown}</span>`;
}

/** The project's display name, else its id: the page's heading. */
export const roadmapTitle = (view) => {
  const m = roadmapModel(view);
  return m.project?.name || m.id || "Project";
};

/** Under the heading: the project's tag, its repositories in short, and that this is its roadmap (the card's line). */
export function roadmapHeadline(view) {
  const m = roadmapModel(view);
  if (m.project === null) return null;
  const repos = m.members.map((r) => m.short(r));
  return html`<span class="wf-ptag">${m.id}</span> ${repos.length > 0 ? `${repos.join(", ")} · ` : ""}the roadmap`;
}

/** Update now, at the head's end: a person starts the project's roadmap trigger once (a paid run, with its own preview). */
export function roadmapHeadEnd(view) {
  const m = roadmapModel(view);
  if (!m.act || !m.trigger || m.trigger.off === true || !m.settings || m.settings.mode === "off" || m.unreadable) return null;
  return ui.actForm({ action: "roadmap-update-now", hidden: [["project", m.id]], label: "Update now", kind: ["sm"], icon: "rerun" });
}

/** The page's layout: the card's columns and the timeline under them, or the timeline first where the tab opens on it. */
export function roadmapLayout(view, layout) {
  const m = roadmapModel(view);
  return m.timeline ? [...layout.slice(-1), ...layout.slice(0, -1)] : layout;
}

// ---- the goal, and the roadmap's state ----------------------------------------------------------------------------------------

/** The roadmap's states, each with what is left to do: no roadmap, not kept, a refused update and the rest. */
function statesHtml(view, m) {
  const states = [];
  const add = (bold, text) => states.push(say(bold, text));
  if (m.unreadable) add("The roadmap could not be read.", "The deployment's Valkey did not answer; what the roadmap holds is not known. Reload in a moment.");
  if (m.settings === null || m.settings.mode === "off") {
    add("No roadmap yet.", m.act ? "Choose a mode under How this roadmap is kept, then add a cron trigger that keeps it (run.roadmap with this project; examples/roadmap has one)." : "An operator turns a project's roadmap on, and adds the trigger that keeps it.");
  } else if (m.triggers !== null && m.trigger === null) {
    add("No trigger keeps this roadmap.", html`The mode is ${m.settings.mode}, but no cron trigger names this project in <span class="code">run.roadmap</span>, so no update runs. examples/roadmap has one to copy.`);
  } else if (m.trigger?.off === true) {
    add("This roadmap is not kept now.", html`Its automation, <a class="link" href="${hrefOf("trigger", { index: m.trigger.index })}">${automationName(m.trigger, m.trigger.index)}</a>, is switched off, so no update runs until it is on again.`);
  } else if (!m.unreadable && m.stored === null && m.last === null) {
    add("The first update has not run yet.", "The roadmap appears here after its trigger's first update; until then there is nothing to keep.");
  }
  if (m.last?.outcome === "refused") add("The last update was refused.", html`${clockHtml(Date.parse(m.last.at ?? ""))}: ${roadmapUpdateText({ project: m.id, outcome: m.last.outcome, reason: m.last.reason })}. The roadmap stays as it was.`);
  if (m.last?.mirror?.outcome === "failed") add("The forge mirror was not written.", "The flow could not write the roadmap's pinned issue on the forge. pi-dispatch's store is the roadmap's truth, so nothing here changed; the next update tries again.");
  const clamped = m.log.find((row) => row?.writer?.kind === "roadmap-job");
  if ((Number.isSafeInteger(clamped?.clamped) && clamped.clamped > 0) || clamped?.clamped === true) add("The last update was clamped.", `It moved as many items from lane to lane as one update may (${m.settings?.movesPerUpdate ?? 3}); the rest stayed where they were, and the next update may move them.`);
  if (m.closed.length > 0) add(`${m.closed.length} item${m.closed.length === 1 ? " was" : "s were"} closed on the forge.`, `${m.closed.slice(0, 4).map(m.short).join(", ")}${m.closed.length > 4 ? ` and ${m.closed.length - 4} more` : ""} ${m.closed.length === 1 ? "leaves" : "leave"} the roadmap at the next update.`);
  if (!m.operator) add("As a viewer.", "You see references, lanes, statuses and pi-dispatch's facts; titles, the flow's reasons and the goals are shown to operators.");
  else if (view?.readOnly === true) add("This console takes no changes.", "Moves, pins and settings are made on a console that takes changes.");
  return states;
}

/**
 * This project's goal with its path worked out over every project that shares it, `{ goal, waits, council, short }`, or null where it has
 * none: `waits` the items of them all that wait for a person now (`forPersons`), `council` the ones with their council (`withItsCouncil`), `short` a reference as the project that holds it draws it.
 */
export function goalOf(view) {
  const m = roadmapModel(view);
  if (!m.project?.goal) return null;
  const rows = Array.isArray(view?.data?.goalRoadmaps?.rows) ? view.data.goalRoadmaps.rows : [];
  const reads = new Map([...rows.map((r) => [r.project, r.read]), [m.id, m.read]]);
  const goal = datedGoals({ projects: m.projects, reads, now: m.now }).find((g) => g.projects.includes(m.id)) ?? null;
  if (goal === null) return null;
  // Each project's own model, whole whatever repository the page is filtered to: whom its items wait for, and their short names.
  const models = goal.projects.filter((id) => reads.has(id)).map((id) => roadmapModel({ query: { id }, role: view?.role, readOnly: true, now: view?.now, data: { snapshot: view?.data?.snapshot ?? null, roadmap: reads.get(id), now: view?.data?.now, residentItems: view?.data?.residentItems ?? null } }));
  const refsWhere = (is) => new Set(models.flatMap((of) => ["now", "next", "later"].flatMap((lane) => of.lanes[lane].filter((i) => is(i.status)).map((i) => i.ref))));
  const waits = refsWhere(forPersons);
  const council = refsWhere(withItsCouncil);
  const short = (ref) => [m, ...models].map((of) => of.short(ref)).find((s) => s !== ref) ?? ref;
  return { goal, waits, council, short };
}

/**
 * `p-wrm-goal`: the project's goal, its day, its slack and its path, the form that sets it, how far the roadmap is and the words
 * the flow steers by (an operator's to read); above them every state the roadmap is in. Where the project or its file cannot be
 * read, that alone.
 */
export function roadmapGoal(view) {
  const m = roadmapModel(view);
  if (m.s === null) return card({ title: W.goalTitle, body: html`<p class="note">${snapshotMissingText(view)}</p>` });
  if (m.projects === null) return card({ title: W.goalTitle, body: say("The projects file could not be read.", "Which project this is, and its roadmap settings, are projects.json's; look at it on the Settings tab.") });
  if (m.project === null) return card({ title: W.goalTitle, body: say(`No project ${m.id}.`, html`projects.json names no project ${m.id}. <a class="link" href="${hrefOf("projects")}">See every project</a>.`) });
  const states = statesHtml(view, m);
  const goals = typeof m.settings?.goals === "string" && m.settings.goals !== "" ? m.settings.goals : null;
  const words = goals === null ? note(W.goalNone) : m.operator ? html`<h3 class="wf-h4">${W.goalsHead}</h3>${goals.split("\n").filter((l) => l.trim() !== "").map((l) => html`<p class="gps__goal">${l}</p>`)}${m.act ? note(html`<a class="link" href="${`#${GOALS_FIELD_ID}`}">${W.goalsChange}</a>`) : null}` : note(W.goalViewer);
  const own = goalOf(view);
  // Its heading as the card's, "Goal: the billing launch, 15 Jan"; its name is a person's words, which a viewer's page leaves out.
  const title = own === null ? W.goalTitle : `${W.goalTitle}${m.operator && own.goal.name !== null ? `: ${own.goal.name}` : ""}, ${goalDays(own.goal, m.now)}`;
  const shared = own === null || own.goal.projects.length < 2 ? null : note(`Shared with ${own.goal.projects.filter((id) => id !== m.id).join(", ")}: one goal, by its name.`);
  const lines = own === null ? note(m.act ? `${GOAL_DATE_WORDS.none} ${GOAL_DATE_WORDS.noneAct}` : GOAL_DATE_WORDS.none) : html`${goalLines(own.goal, { now: m.now, short: own.short, waits: own.waits, council: own.council, operator: m.operator, parts: ROADMAP_PARTS })}${shared}`;
  const form = m.act ? fold(own === null ? GOAL_DATE_WORDS.set : GOAL_DATE_WORDS.change, "its name and its day", projectGoalForm({ id: m.id, goal: m.project.goal ?? null, prefix: "wrm" }), { attrs: html` id="${GOAL_FORM_ID}"` }) : null;
  // How far it is: what closed in the last 14 days against that and what is open on Now, Next and Later, under the filter.
  const open = ["now", "next", "later"].reduce((a, lane) => a + m.lanes[lane].filter((i) => !i.closed).length, 0);
  const done = m.done.length + m.closed.length;
  const of = done + open;
  const prog = m.roadmap === null || of === 0 ? null : html`<div class="tk__prog"><svg class="pbar tone-ok" height="8" role="img" aria-label="${`${done} of ${of} on the roadmap closed`}"><rect class="pbar__bed" width="100%" height="8" rx="4.0"/>${done === 0 ? null : html`<rect class="pbar__fill" width="${ui.svgNum((done / of) * 100, 0, 100)}%" height="8" rx="4.0"/>`}</svg><small>${done} of ${of} closed</small></div>${note(`The roadmap: ${done} closed in the last ${ROADMAP_DONE_DAYS} days, ${open} open on Now, Next and Later${m.repo === null ? "" : ` of ${m.short(m.repo)}`}.`)}`;
  // Beside the goal's heading it opens the goal's own form; the words the flow steers by have their link under them.
  const edit = m.act ? html`<a class="link" href="${`#${GOAL_FORM_ID}`}">${W.editGoals}</a>` : null;
  return card({ title, end: edit, body: html`${states}${prog}${lines}${form}${m.settings === null || m.unreadable ? null : words}` });
}

// ---- Now, Next, Later ---------------------------------------------------------------------------------------------------------

/** The work lane each item's task stands in (Home's and Tasks' six), by reference, with what it cost so far. */
export function workOf(m) {
  const cards = m.s?.work?.cards;
  const out = new Map();
  if (cards === null || typeof cards !== "object") return out;
  for (const lane of WORK_LANES) for (const c of Array.isArray(cards[lane]) ? cards[lane] : []) if (typeof c?.item === "string" && !out.has(c.item)) out.set(c.item, { lane, spentMicros: Number.isSafeInteger(c.spentMicros) ? c.spentMicros : null, ...(c.creditMicros > 0 ? { creditMicros: c.creditMicros } : {}) });
  return out;
}

/**
 * An item's lane badge, as the card draws it: its task's lane where pi-dispatch works on it (In line, Working, Needs you, In
 * review, Ready to merge, Done), else what the snapshot says holds it, else Blocked or Not started. A task its council has stands in
 * the Needs you lane and is no person's yet, so it is called what that lane calls it, With the council.
 */
export function laneBadge(item, work) {
  if (item.closed) return ui.badge("ok", HOME_LANES.done.name, { icon: "done" });
  if (withItsCouncil(item.status) && (work?.lane ?? "you") === "you") return html`<span class="badge tone-idle">${ui.icon("fleet")}${COUNCIL_LANE_WORDS}</span>`;
  const lane = work?.lane ?? (item.status?.parked?.length > 0 ? "you" : item.status?.running?.length > 0 ? "work" : item.status?.held?.length > 0 ? "line" : item.pull ? "review" : null);
  if (lane !== null && Object.hasOwn(HOME_LANES, lane)) return html`<span class="${`badge tone-${HOME_LANES[lane].tone}`}">${ui.icon(HOME_LANES[lane].icon)}${HOME_LANES[lane].name}</span>`;
  return html`<span class="badge tone-idle">${ui.icon("clock")}${item.blockers.length > 0 ? "Blocked" : "Not started"}</span>`;
}

/** Who put an item into Now, when it is not a person: drive leaves it until it is pinned (the lanes' mark since #1254). */
const PLACER_WORDS = Object.freeze({ agent: "put here by an agent", job: "put here by a job", resident: "put here by a resident", "roadmap-job": "put here by the flow", unknown: "put here by an unknown writer", unrecorded: "put here before it was recorded by whom" });
const placerWords = (item) => (item.placer && item.placer !== "person" && (item.placer === "agent" || item.pinned !== "now") ? PLACER_WORDS[item.placer] ?? PLACER_WORDS.unknown : null);
const tag = (icon, words, title = null) => html`<span class="wf-tag"${title === null ? null : html` title="${title}"`}>${icon === null ? null : ui.icon(icon, { size: "sm" })}${words}</span>`;

/** The marks beside an item's badge: from a plan, pinned, who put it there, blocked, its open pull request, closed, a draft. */
export function itemTags(m, item) {
  const placer = placerWords(item);
  return [
    fromPlanTag(m.read, item.ref),
    item.pinned !== null ? tag("flag", `pinned by ${m.operator ? "you" : "a person"}`) : null,
    placer === null ? null : tag(null, placer),
    item.blockers.length > 0 ? tag("chain", `blocked by ${item.blockers.slice(0, 2).map(m.short).join(", ")}${item.blockers.length > 2 ? " and more" : ""}`, item.blockers.join(", ")) : null,
    item.pull ? tag("pr", `pull request ${m.short(item.pull)} open`, item.pull) : null,
    item.kind === "pr" ? tag(null, item.draft ? "draft pull request" : "pull request") : null,
  ];
}

/** What holds an item now, in the reader's words: a run's question or approval, a resident's question, the flow's wait, a hold. */
export function holdWords(m, item) {
  const st = item.status;
  if (!st) return [];
  const words = st.parked.map((p) => {
    if (p.by === "approval") return `parked: waiting for approval${p.action ? ` of ${p.action}` : ""}`;
    if (p.by === "resident") return m.operator ? `resident ${p.resident} asks: ${(p.cueWords ?? "Awaiting input").toLowerCase()}` : "parked: waiting for a person";
    if (p.by === "wait") return `waits for ${waitWho(p, m.operator)} since ${dayText(p.since, m.now)}`;
    return p.todo === true ? "parked: waiting for a person to do it" : "parked: waiting for an answer";
  });
  const council = withItsCouncil(st) ? [WITH_COUNCIL] : [];
  const held = st.held.slice(0, 1).map((h) => (Number.isFinite(h.until) ? html`held until ${exactTimeHtml(h.until)}` : "held: waiting for its condition"));
  const running = st.running.length > 0 ? [st.running.length > 1 ? `being worked: ${st.running.length} runs` : "being worked"] : [];
  return [...words, ...council, ...held, ...running];
}

/** pi-dispatch's facts of an item: what holds it, what it cost so far, its forecast, and what it waits on and holds up. */
function factsLine(m, item, work) {
  const refs = (list) => list.slice(0, 4).map((r, i) => html`${i > 0 ? ", " : ""}${refHtml(m, r)}`);
  const parts = [
    ...holdWords(m, item),
    work?.spentMicros > 0 || work?.creditMicros > 0 ? html`${withCreditHtml(work.spentMicros, work.creditMicros)} spent` : null,
    item.forecast ? `from ${item.forecast.start}, ${item.forecast.days} day${item.forecast.days === 1 ? "" : "s"}` : null,
    item.parent !== null ? html`part of ${refs([item.parent])}` : null,
    item.parts.length > 0 ? html`parts ${refs(item.parts)}` : null,
    item.dependsOn.length > 0 ? html`depends on ${refs(item.dependsOn)}` : null,
    item.blocks.length > 0 ? html`blocks ${refs(item.blocks)}` : null,
    item.neededBy.length > 0 ? html`needed by ${refs(item.neededBy)}` : null,
  ].filter((p) => p !== null);
  if (parts.length === 0) return null;
  return html`<p class="wf-sys__l">${ui.icon("shield", { size: "sm" })}<span class="sr">pi-dispatch's facts: </span>${parts.map((p, i) => html`${i > 0 ? "; " : ""}${p}`)}</p>`;
}

/** Where a person answers what holds an item: its run in Needs you, a resident's question on its page (an operator's). */
function answerLine(m, item) {
  const st = item.status;
  if (!st || !m.operator) return null;
  const runs = [...st.parked, ...(st.council ?? []), ...st.running].map((r) => r.jobId).filter((id) => typeof id === "string").slice(0, 2);
  const asked = st.parked.filter((p) => p.by === "resident").slice(0, 1);
  const bits = [
    st.parked.some((p) => p.by === "question" || p.by === "approval") ? html`<a class="link" href="${hrefOf("parked", {})}">Answer it in Needs you</a>` : null,
    withItsCouncil(st) ? itsCouncilLink() : null,
    ...runs.map((id) => html`<a class="link code" href="${hrefOf("run", { id })}">${id}</a>`),
    ...asked.map((p) => html`<a class="link" href="${residentQuestionHref(p.resident, p.questionId)}">Read ${p.resident}'s question</a>`),
  ].filter(Boolean);
  return bits.length === 0 ? null : html`<p class="wf-sys__l">${bits.map((b, i) => html`${i > 0 ? " · " : ""}${b}`)}</p>`;
}

/**
 * The Move menu (issue #1294) folded under an item: To the top, Up, Down, To the bottom and each other lane, each the same
 * `roadmap-move` a drop sends, applied at once with an Undo (`data-board-menu`, script.mjs), and Pin or Unpin. Each button is
 * drawn only where it moves the item. A viewer, and an operator on a console that takes no changes, get none.
 */
function moveHtml(m, item, lane, n) {
  const shown = m.lanes[lane];
  const whole = (m.roadmap?.lanes?.[lane] ?? []).map((e) => (lane === "notPlanned" ? e.ref : e));
  const at = whole.indexOf(item.ref);
  const go = (label, fields) => ui.actForm({ action: "roadmap-move", hidden: [["project", m.id], ["ref", item.ref], ...fields], label, kind: ["sm", "ghost"] });
  const buttons = [
    at > 0 ? go("To the top", [["lane", lane], ["position", "1"]]) : null,
    n > 0 ? go("Up", [["lane", lane], ["above", shown[n - 1].ref]]) : null,
    n + 1 < shown.length && n + 1 < ROADMAP_LANE_ROWS ? go("Down", [["lane", lane], ["below", shown[n + 1].ref]]) : null,
    at >= 0 && at < whole.length - 1 ? go("To the bottom", [["lane", lane], ["position", String(whole.length)]]) : null,
    ...ROADMAP_LANE_ORDER.filter((l) => l !== lane).map((l) => go(`To ${laneLabel(l)}`, [["lane", l]])),
    ui.actForm({ action: item.pinned !== null ? "roadmap-unpin" : "roadmap-pin", hidden: [["project", m.id], ["ref", item.ref]], label: item.pinned !== null ? "Unpin" : "Pin", kind: ["sm", "ghost"] }),
  ].filter(Boolean);
  return html`<details class="wf-fold rm-move"><summary>${ui.icon("chev-r", { size: "sm" })}<b>${W.move}<span class="sr"> ${item.ref}</span></b></summary><div class="wf-fold__b"><div class="tk__acts" data-board-menu>${buttons}</div><noscript><p class="wf-sys__l">${W.noscript}</p></noscript></div></details>`;
}

/**
 * One item of a lane: its reference (a link to the item's own page, issue #1363), its title (an operator's, where pi-dispatch knows it), its lane badge and its marks, the
 * flow's reason (an operator's), pi-dispatch's facts, where to answer what holds it, and the Move menu. Each item an operator's
 * board draws names itself (`data-ref`) for the board's drag; one closed on the forge is fixed there (`data-fixed`).
 */
function itemHtml(m, item, lane, n, work, titles) {
  const w = work.get(item.ref) ?? null;
  const title = m.operator && typeof titles[item.ref] === "string" && titles[item.ref] !== "" ? html`<b>${titles[item.ref]}</b>` : null;
  const why = m.operator && typeof item.why === "string" ? html`<p class="wf-sys__l">${ui.icon("edit", { size: "sm" })}<span class="sr">The flow's reason: </span>${item.why}</p>` : null;
  const move = m.act && !item.closed ? moveHtml(m, item, lane, n) : null;
  return html`<li class="rm-item"${m.act ? html` data-ref="${item.ref}"` : null}${m.act && item.closed ? html` data-fixed` : null}><a class="tk__ref" href="${roadmapItemHref(m.id, item.ref)}" title="${item.ref}">${m.short(item.ref)}</a>${title}<span class="tk__acts">${laneBadge(item, w)}${itemTags(m, item)}</span>${why}${factsLine(m, item, w)}${answerLine(m, item)}${move}</li>`;
}

/** A lane's items, or its empty sentence; where an operator may move, the list names its lane for the board's drag. */
function laneList(m, lane, work, titles) {
  const items = m.lanes[lane];
  const named = m.act ? html` data-lane="${lane}"` : null;
  if (items.length === 0) return note(lane === "now" ? W.nowEmpty : W.laneEmpty);
  return html`<ul class="rm-items"${named}>${items.slice(0, ROADMAP_LANE_ROWS).map((item, n) => itemHtml(m, item, lane, n, work, titles))}</ul>${items.length > ROADMAP_LANE_ROWS ? note(`and ${items.length - ROADMAP_LANE_ROWS} more`) : null}`;
}

/** The repository filter of a project with several, as a choice of one: each repository short, whole in its title. */
function repoFilter(m) {
  if (m.members.length <= 1) return null;
  const at = (member) => hrefOf("project-roadmap", { id: m.id, ...(member ? { repo: member } : {}), ...(m.query.view ? { view: m.query.view } : {}), ...(m.query.range ? { range: m.query.range } : {}) });
  const label = (member) => (m.short(member) === member ? member : html`<span title="${member}">${m.short(member)}</span>`);
  return ui.seg([{ label: "Every repository", href: at(null), on: m.repo === null }, ...m.members.map((member) => ({ label: label(member), href: at(member), on: member === m.repo }))], { label: "Repositories" });
}

/**
 * `p-wrm-lanes`: Now (how full, of its limit), Next and Later side by side, Not planned folded under them, the marks' legend, and
 * for an operator on a console that takes changes the board's drag, each item's Move menu, and adding: the Add box, what was
 * asked of the host that keeps the roadmap, Not on the roadmap and Make a new item.
 */
export function roadmapLanesTab(view) {
  const m = roadmapModel(view);
  if (m.project === null || m.unreadable) return null;
  const kept = m.trigger ? html`kept by <a class="link" href="${hrefOf("trigger", { index: m.trigger.index })}">${automationName(m.trigger, m.trigger.index)}</a>` : "no automation keeps it";
  const at = typeof m.stored?.at === "string" ? html`, updated ${timeHtml(Date.parse(m.stored.at), m.now)}` : null;
  const sub = html`${kept}${at}`;
  if (m.roadmap === null) return card({ title: W.lanesTitle, sub, body: html`${repoFilter(m)}${ui.empty({ status: "idle", icon: "folder", title: W.noRoadmap, body: W.noRoadmapBody })}` });
  const work = workOf(m);
  const titles = m.titles;
  const limit = Number.isSafeInteger(m.settings?.nowLimit) ? m.settings.nowLimit : null;
  const head = (lane) => html`<h3 class="wf-h3">${laneLabel(lane)}${lane === "now" && limit !== null ? ` · ${m.lanes.now.length} of ${limit}` : lane === "now" ? ` · ${m.lanes.now.length}` : ""}</h3>`;
  const lanes = ["now", "next", "later"].map((lane) => html`<section class="rm rm-lane"${m.act ? html` data-lane="${lane}"` : null}>${head(lane)}${laneList(m, lane, work, titles)}</section>`);
  const np = m.lanes.notPlanned;
  const notPlanned = fold(W.notPlanned, String(np.length), laneList(m, "notPlanned", work, titles), { cls: "rm-lane", attrs: m.act ? html` data-lane="notPlanned"` : null });
  const planned = (m.read?.plans ?? []).length > 0 && ["now", "next", "later"].some((lane) => m.lanes[lane].some((i) => fromPlanTag(m.read, i.ref) !== null));
  // The three marks, as a reader reads them: a viewer reads no title and no reason, so neither is said to them.
  const legend = html`<p class="rm-legend">${m.operator ? html`<span><b>Title</b>: from the issue</span><span>${ui.icon("edit", { size: "sm" })}the flow's reason</span>` : null}<span>${ui.icon("shield", { size: "sm" })}pi-dispatch's facts</span><span>${ui.icon("flag", { size: "sm" })}pinned by ${m.operator ? "you" : "a person"}</span></p>`;
  const body = html`${repoFilter(m)}<div class="rms rm-lanes"${m.act ? html` data-roadmap-board="${m.id}"` : null}>${lanes}</div>${notPlanned}${legend}${planned ? note(W.fromPlanNote) : null}${m.act ? addHtml(m) : null}`;
  return card({ title: W.lanesTitle, sub, body });
}

export const LANE_CHOICES = Object.freeze(ROADMAP_LANE_ORDER.map((lane) => ({ value: lane, label: laneLabel(lane) })));
export const PLACE_CHOICES = Object.freeze([{ value: "", label: "At the end" }, { value: "1", label: "At the top" }]);

/**
 * Adding on the board (issue #1294), an operator's on a console that takes changes, under the lanes: the Add box (an item's
 * reference or its forge address, a lane and where in it, `roadmap-add`), what was asked of the host that keeps the roadmap
 * (`asksHtml`), Not on the roadmap (the open items no lane holds, each with a button per lane, `roadmap-move`) and Make a new
 * item (`roadmap-make`, previewed and confirmed: it writes on the forge). The add and the moves apply at once with an Undo, as a
 * drop does (`data-board-menu`, script.mjs).
 */
function addHtml(m) {
  return html`<div class="wf-stack" data-board-menu data-board-add>${fold("Add an item", "by its reference or its address", addForm(m))}${asksHtml(m)}${notOnHtml(m)}${makeHtml(m)}</div>`;
}

/**
 * The Add box (`roadmap-add`): an item's reference or its forge address, which repository a bare `#n` is of where the project
 * has several, a lane and where in it. `item` fills the box (an item's own page, issue #1363, adds itself by its reference), and
 * `prefix` names its fields apart where a page draws two.
 */
export function addForm(m, { item = "", prefix = "rm-add" } = {}) {
  const repos = m.members;
  const pick = repos.length > 1 ? ui.field({ label: "Repository", id: `${prefix}-repo`, control: ui.select({ id: `${prefix}-repo`, name: "repository", options: [{ value: "", label: "As the item says" }, ...repos.map((r) => ({ value: r, label: r }))], value: "" }) }) : null;
  const fields = html`${ui.field({ label: "Add an item", id: `${prefix}-item`, control: ui.input({ id: `${prefix}-item`, name: "item", code: true, placeholder: "#1589, repo#1589 or its address", autocomplete: "off", spellcheck: false, value: item === "" ? null : item }) })}${pick}${ui.field({ label: "Lane", id: `${prefix}-lane`, control: ui.select({ id: `${prefix}-lane`, name: "lane", options: LANE_CHOICES, value: "next" }) })}${ui.field({ label: "Where", id: `${prefix}-place`, control: ui.select({ id: `${prefix}-place`, name: "position", options: PLACE_CHOICES, value: "" }) })}`;
  return ui.actForm({ action: "roadmap-add", hidden: [["project", m.id]], label: "Add", kind: ["sm"], fields });
}

/** Not on the roadmap, folded: each open item of the last read that no lane holds, with a button per lane. */
function notOnHtml(m) {
  const items = m.notOn;
  const go = (item, lane) => ui.actForm({ action: "roadmap-move", hidden: [["project", m.id], ["ref", item.ref], ["lane", lane]], label: `Add to ${laneLabel(lane)}`, kind: ["sm", "ghost"] });
  const list = items.length === 0
    ? note(m.facts === null ? "Not read yet: the open items show after the next read of the forge." : "Every open item of the last read is on a lane.")
    : html`<ul class="wf-att">${items.slice(0, ROADMAP_LANE_ROWS).map((item) => html`<li>${refHtml(m, item.ref)}${item.kind === "pr" ? ui.chip(item.draft === true ? "draft pull request" : "pull request") : null}<span class="tk__acts">${["now", "next", "later"].map((lane) => go(item, lane))}</span></li>`)}</ul>${items.length > ROADMAP_LANE_ROWS ? note(`and ${items.length - ROADMAP_LANE_ROWS} more: add one by its reference above`) : null}`;
  const cut = m.facts !== null && !m.complete ? note("The last read stopped short of some repository, so an item it missed is added by its reference above.") : null;
  return fold("Not on the roadmap", String(items.length), html`${note(`Open items of the last read that no lane holds: a new one waits here for ${m.you} unless the flow may add it to Later alone.`)}${list}${cut}`, { attrs: html` data-roadmap-noton` });
}

/** Make a new item, folded: a form previewed and confirmed as every action is, since it writes on the forge. */
export function makeHtml(m, { sub = "an issue on the forge, then a lane" } = {}) {
  const repos = m.members.filter((r) => ROADMAP_MAKE_FORGES.includes(r.split(":")[0]));
  if (repos.length === 0) return note("A new item is made on a repository on a forge; this project has none.");
  const pick = repos.length > 1 ? ui.field({ label: "Repository", id: "rm-make-repo", control: ui.select({ id: "rm-make-repo", name: "repository", options: repos.map((r) => ({ value: r, label: r })), value: repos[0] }) }) : html`<input type="hidden" name="repository" value="${repos[0]}">`;
  const form = html`<form class="act wf-cardform" data-action="roadmap-make" autocomplete="off"><input type="hidden" name="project" value="${m.id}">${ui.field({ label: "Title", id: "rm-make-title", control: ui.input({ id: "rm-make-title", name: "title" }), hint: `One line, up to ${ROADMAP_ASK_TITLE_MAX} characters.` })}${ui.field({ label: "Description", id: "rm-make-body", control: ui.textarea({ id: "rm-make-body", name: "body", value: "", rows: 4, maxlength: 8192 }), hint: "Optional, up to 8 KiB, written on the forge as you write it." })}${pick}${ui.field({ label: "Lane", id: "rm-make-lane", control: ui.select({ id: "rm-make-lane", name: "lane", options: LANE_CHOICES, value: "next" }) })}${ui.field({ label: "Where", id: "rm-make-place", control: ui.select({ id: "rm-make-place", name: "position", options: PLACE_CHOICES, value: "" }) })}${note("The host that keeps this roadmap opens the issue as pi-dispatch, recorded as yours, then puts it in the lane. The preview shows what it writes, and where.")}<div class="tk__acts">${ui.btn({ type: "submit", kind: ["sm"], label: "Preview", icon: "eye" })}</div></form>`;
  return fold("Make a new item", sub, form);
}

/** Whether an ask still waits for its host (a settled or expired one does not). */
const askWaits = (a) => a.state === "pending" || a.state === "taken";

/**
 * What was asked of the host that keeps the roadmap (issue #1294), newest first: each add or make being done, then its answer:
 * where it went with an Undo that takes it off the lanes again (a made issue stays open on the forge, and the line says so), or
 * why it was not placed. While one waits the list is marked (`data-roadmap-asks-pending`) and the page draws the board again
 * every few seconds until it settles (script.mjs). References, lanes and the host's own sentences; never a make's title.
 */
export function asksHtml(m) {
  if (m.asks.length === 0) return null;
  const rows = m.asks.map((a) => {
    const lane = laneLabel(a.lane);
    const made = a.kind === "make";
    if (askWaits(a)) return html`<li>${ui.badge("running", made ? "being made" : "being added")}<span>${made ? html`Being made on ${refHtml(m, a.member)}, then to ${lane}` : html`Being added: ${refHtml(m, a.ref)} to ${lane}`}</span></li>`;
    const r = a.result ?? {};
    if (a.state === "placed" && typeof r.ref === "string") {
      const undo = r.from === r.to ? null : ui.actForm({ action: "roadmap-move", hidden: [["project", m.id], ["ref", r.ref], ...(r.from === null || r.from === undefined ? [["lane", "null", "json"]] : [["lane", r.from], ...(Number.isSafeInteger(r.fromAt) ? [["position", String(r.fromAt)]] : [])]), ["back", "true", "json"]], label: "Undo", kind: ["sm", "ghost"] });
      const kept = made ? `The issue stays open on ${a.member}: nothing is deleted on a forge.` : null;
      return html`<li>${ui.badge("ok", made ? "made" : "added")}<span>${made ? html`Made ${refHtml(m, r.ref)} on ${refHtml(m, a.member)} and put it in ${laneLabel(r.to)}` : html`Added ${refHtml(m, r.ref)} to ${laneLabel(r.to)}`}${Number.isSafeInteger(r.toAt) ? `, ${r.toAt} from the top` : null}</span>${undo === null ? null : kept === null ? undo : html`<span data-board-note="${kept}">${undo}</span>`}</li>`;
    }
    const word = a.state === "unknown" ? "not known" : made ? "not made" : "not added";
    const sentence = typeof r.sentence === "string" ? r.sentence : "it was not placed";
    return html`<li>${ui.badge("attention", word)}<span>${made ? html`Make on ${refHtml(m, a.member)}` : html`Add ${refHtml(m, a.ref)}`}: ${sentence}.</span></li>`;
  });
  return html`<ul class="wf-att" aria-label="${`What ${m.you} asked the host that keeps this roadmap`}" data-roadmap-asks${m.asks.some(askWaits) ? html` data-roadmap-asks-pending` : null}>${rows}</ul>`;
}

// ---- a plan ---------------------------------------------------------------------------------------------------------------------

/** `p-wrm-plan` (#1310): each plan a person confirmed in New task, in short, newest first; nothing where there is none. */
export function roadmapPlanTab(view) {
  const m = roadmapModel(view);
  if (m.project === null || m.unreadable) return null;
  return roadmapPlans(view, m) ?? null;
}

// ---- the timeline -------------------------------------------------------------------------------------------------------------

const isoDay =(ms) => new Date(ms).toISOString().slice(0, 10);
const STATUS_WORDS = Object.freeze({ parked: "parked", council: WITH_COUNCIL, held: "held", running: "being worked" });
const nowWords = (r) => (r.parkedWho ? `waits for ${r.parkedWho}` : r.status ? STATUS_WORDS[r.status] : r.blocked ? "blocked" : "-");
const fromWords = (r) => (r.waiting ? `${isoDay(Number.isFinite(r.since) ? r.since : r.start)} (${r.status === "council" ? "asked" : "waiting since"})` : `${isoDay(r.start)}${r.estimated ? " (estimated)" : ""}`);
const DONE_FROM_WORDS = Object.freeze({ lane: "entered the roadmap", created: "opened", closed: "" });

/**
 * `p-wrm-timeline`: the roadmap as a timeline the server draws (`roadmap-gantt.mjs`): Now, Next and Later as bars and what each
 * waits on as arrows, Done (14 days) under them; the range two weeks or the whole roadmap, to the goal where it has one (`?range=`); the legend, what an
 * estimate is and what was cut, and the same facts as a table in a fold, which a screen reader and a phone read too.
 */
export function roadmapTimelineTab(view) {
  const m = roadmapModel(view);
  if (m.project === null || m.unreadable) return null;
  const range = GANTT_RANGES.includes(m.query.range) ? m.query.range : "all";
  const at = (r) => hrefOf("project-roadmap", { id: m.id, ...(m.repo ? { repo: m.repo } : {}), ...(m.query.view ? { view: m.query.view } : {}), ...(r === "all" ? {} : { range: r }) });
  const own = goalOf(view);
  // With a goal on it the whole reaches its day, as the card says.
  const seg = ui.seg(GANTT_RANGES.map((r) => ({ label: r === "all" && own !== null ? GANTT_TO_GOAL : GANTT_RANGE_WORDS[r], href: at(r), on: r === range })), { label: "Range" });
  if (m.roadmap === null) return card({ title: W.timelineTitle, end: seg, body: ui.empty({ status: "idle", icon: "folder", title: W.noRoadmap, body: "The timeline appears after the first update is kept." }) });
  const rows = roadmapTimelineRows(m, m.now);
  const done = roadmapDoneRows(m);
  const goal = own === null ? null : goalOnGantt(own.goal, { now: m.now, operator: m.operator });
  const svg = ganttSvg(m, { goal, rows, done, now: m.now, range, titles: m.titles, fromPlan: (ref) => fromPlanTag(m.read, ref) !== null, label: `${m.id}'s roadmap, Now, Next, Later and what closed in ${ROADMAP_DONE_DAYS} days` });
  const out = ganttOutside(rows, done, m.now, range, goal);
  const refs = (list) => (list.length === 0 ? "-" : html`${list.map((a, i) => html`${i ? ", " : null}<span class="code">${a}</span>`)}`);
  const table = ui.tbl({
    label: "The roadmap's order",
    stack: true,
    heads: ["Item", "Lane", "Now", "From", "Until", "Depends on", "Blocks"],
    rows: [
      ...rows.map((r) => [html`<a class="link code" href="${roadmapItemHref(m.id, r.ref)}">${r.ref}</a>${r.pinned ? " (pinned)" : ""}${r.closed ? " (closed on the forge)" : ""}`, laneLabel(r.lane), nowWords(r), fromWords(r), isoDay(r.end), refs(r.after), refs([...new Set([...r.blocks, ...r.neededBy])])]),
      ...done.map((d) => [html`<a class="link code" href="${roadmapItemHref(m.id, d.ref)}">${d.ref}</a>`, `Done (${ROADMAP_DONE_DAYS} days)`, DONE_WORDS[d.reason] ?? "closed", `${isoDay(d.began)}${DONE_FROM_WORDS[d.from] ? ` (${DONE_FROM_WORDS[d.from]})` : ""}`, isoDay(d.end), "-", "-"]),
    ],
    empty: W.timelineEmpty,
  });
  const estimated = rows.filter((r) => r.estimated && !r.waiting).length;
  const waiting = rows.filter((r) => r.waiting && r.status !== "council").length;
  const notes = [
    estimated > 0 ? `${estimated} item${estimated === 1 ? " has" : "s have"} no forecast yet: ${estimated === 1 ? "it is" : "they are"} drawn as an estimate of ${ROADMAP_ESTIMATE_DAYS} days each, in the roadmap's order, ${Number.isSafeInteger(m.settings?.nowLimit) ? m.settings.nowLimit : 2} at a time, after what ${estimated === 1 ? "it depends" : "each depends"} on.` : null,
    waiting > 0 ? `${waiting} item${waiting === 1 ? " waits" : "s wait"} for a person: drawn from the day ${waiting === 1 ? "it" : "each"} began waiting to ${ROADMAP_ESTIMATE_DAYS} days after today, and what depends on ${waiting === 1 ? "it" : "them"} after that.` : null,
    councilDrawnText(rows.filter((r) => r.waiting && r.status === "council").length),
    m.facts?.doneCut === true ? `The forge's closed lists were cut at ${ROADMAP_DONE_MAX} items, so one closed earlier in the window may be missing.` : null,
    doneUnreadOf(m.facts) > 0 ? `The closed lists of ${doneUnreadOf(m.facts)} repositor${doneUnreadOf(m.facts) === 1 ? "y" : "ies"} did not answer at the last read, so what ${doneUnreadOf(m.facts) === 1 ? "it" : "they"} closed is not shown.` : null,
    outsideWords(out, range, m.now),
    goal !== null && goal.at.some((ms) => ms < out.from || ms >= out.to) ? `The goal's day, ${goalDays(own.goal, m.now)}, lies outside the weeks drawn.` : null,
    W.timelineFoot,
    svg !== null && m.act ? W.timelineDrag : null,
  ].filter(Boolean);
  const count = rows.length + done.length;
  const body = count === 0 ? html`${note(W.timelineEmpty)}${notes.map(note)}` : html`${svg}${svg === null ? null : ganttLegend({ goals: goal !== null })}${notes.map(note)}${fold(W.asTable, `${count} row${count === 1 ? "" : "s"}`, table)}`;
  return card({ title: W.timelineTitle, end: seg, body: html`${body}${opensOn(m)}` });
}

/**
 * What the timeline leaves to its table: the whole roadmap cut at `GANTT_WEEKS_MAX` weeks, or the items outside two weeks.
 */
function outsideWords(out, range, now) {
  if (out.count === 0) return null;
  const items = `${out.count} item${out.count === 1 ? "" : "s"}`;
  const are = out.count === 1 ? "is" : "are";
  if (range === "all" && out.cut) return `The timeline draws ${GANTT_WEEKS_MAX} weeks, to ${dayText(out.to, now)}, so its bars stay readable: ${items} after that ${are} in the table below.`;
  return `${items} outside these weeks ${are} in the table below.`;
}

/**
 * Which the tab opens with first, the lanes or the timeline (`roadmap-view`, the project's default, a person's or an agent's),
 * and the press that makes it the other: an address that names a view (`?view=`) still opens that one.
 */
function opensOn(m) {
  const first = m.shownDefault === "timeline" ? "the timeline" : "the lanes";
  const other = m.shownDefault === "timeline" ? "lanes" : "timeline";
  const press = m.act ? ui.actForm({ action: "roadmap-view", hidden: [["project", m.id], ["view", other]], label: `Open it on the ${other} first`, kind: ["sm", "ghost"] }) : null;
  return html`<div class="tk__acts">${note(`This tab opens on ${first} first.`)}${press}</div>`;
}

const doneUnreadOf = (facts) => (Array.isArray(facts?.repos) ? facts.repos.filter((r) => r?.done === "unread").length : 0);

// ---- what waits for you ----------------------------------------------------------------------------------------------------

/** The council the waiting request `n` was put to, its last; null where none was, or none can have been. */
const councilAt = (m, n) => (n === null ? null : m.councils?.rows?.[n] ?? null);
const ANSWERS = Object.freeze({ apply: "Apply", keep: "Keep as is" });
const COUNCIL_UNREAD = "A council was asked about it, and what it came to could not be read: a newer release wrote its record, or the record is damaged.";

/** What the project's council made of a waiting request (#1242), with the way to its own page; nothing where it has none. */
export function councilLine(m, record) {
  if (record === null) return null;
  if (councilStands(record, m.now) === null) return html` ${COUNCIL_UNREAD}`;
  const said = m.operator ? html`Why you: ${councilWhy(record, { labelOf: (key) => ANSWERS[key] ?? null, now: m.now })}.` : councilViewerText(record, m.now);
  return html` ${said} <a class="link" href="${councilHref(m.id, record.id)}">The council's own page</a>`;
}

/** Why a request waits for a person: what the flow may not do alone. */
export const WHY_WAITS = Object.freeze({
  "into-now": "the flow may not move an item into Now alone",
  "out-of-now": "the flow may not move an item out of Now alone",
  drop: "the flow may not drop an item to Not planned alone",
  "next-later": "this roadmap does not let the flow move items between Next and Later alone",
  "add-later": "this roadmap does not let the flow add new items to Later alone",
  goals: "the goals are a person's: the flow may only propose them",
});
/** Why this request waits, on a roadmap whose flow may do `settings.alone` by itself (issue #1363), for `you`, the reader's word for a person. */
export function whyWaits(request, settings, you = "a person") {
  if (request.because === "now-full") return `Now is at its limit, so this one waits for ${you}`;
  if (request.kind === "goals" && you === "you") return "the goals are yours: the flow may only propose them";
  if (request.because === "in-work") return "a job is queued or running for it, or a question on it is open, so the flow may not take it away";
  if (request.because === "work-unread") return "what is being worked could not be read, so the flow left it where it is";
  const alone = Array.isArray(settings?.alone) ? settings.alone : [];
  if (request.kind === "drop" && request.from === "now" && alone.includes("drop") && !alone.includes("out-of-now")) return "it stands in Now, which the flow may not move an item out of alone";
  if (alone.includes(request.kind)) return "it was asked before the flow could make it alone";
  return WHY_WAITS[request.kind] ?? "the flow may not make it alone";
}

/** A request's ask, as the card's line says it: Approve moving, dropping or adding an item, or new goals. */
export function askWords(m, request) {
  if (request.kind === "goals") return "Approve new goals";
  const ref = m.short(request.ref);
  if (request.to === "notPlanned") return `Approve dropping ${ref} to Not planned`;
  if (request.from === null || request.from === undefined) return `Approve adding ${ref} to ${laneLabel(request.to)}`;
  if (request.to === "now") return `Approve moving ${ref} into Now`;
  if (request.from === "now") return `Approve moving ${ref} out of Now, to ${laneLabel(request.to)}`;
  return `Approve moving ${ref} from ${laneLabel(request.from)} to ${laneLabel(request.to)}`;
}

/**
 * One request an update left for a person, as a line of the card's list: what it asks, why it waits, the flow's reason (an
 * operator's, never where a member flagged it), what the council made of it, and Apply and Keep as is with what each does. One a
 * member flagged has the flag's triangle and its words, and both answers weigh the same.
 */
function requestHtml(m, request, n) {
  const number = n === null ? null : String(n + 1);
  const council = councilAt(m, n);
  const flagged = councilFlagged(council);
  const silent = flagged || (n !== null && m.flagUnread > 0);
  const weight = silent ? ["sm"] : ["sm", "ghost"];
  // One a member flagged has the triangle every flagged request has, and to an operator the same words (the card's line); a viewer
  // reads that a member flagged it in the council's own sentence, never who.
  const title = !flagged ? askWords(m, request) : m.operator ? html`${itemMark({ flagged })} ${NEED_FLAGGED}: ${askWords(m, request).replace(/^Approve /, "").replace(/^moving/, "move").replace(/^dropping/, "drop").replace(/^adding/, "add")}` : html`${itemMark({ flagged })} ${askWords(m, request)}`;
  const why = m.operator && !silent && typeof request.why === "string" ? `; the flow recommends it: ${request.why}` : "";
  const small = html`${whyWaits(request, m.settings, m.you)}${why}.${flagged && m.operator ? " The flow's reason is left out." : ""}${councilLine(m, council)}`;
  if (request.kind === "goals") {
    const text = m.operator ? html`<span class="gps__goal">${request.text}</span>` : html`<span>New goals, shown to operators.</span>`;
    const saved = typeof request.text === "string" && request.text === m.settings?.goals;
    const keep = number === null ? null : ui.actForm({ action: "roadmap-dismiss", hidden: [["project", m.id], ["request", number]], label: "Keep as is", kind: weight });
    const acts = m.act ? html`<span class="tk__acts">${saved ? null : ui.actForm({ action: "roadmap-settings", hidden: [["project", m.id], ["goals", String(request.text ?? "")]], label: "Use these goals", kind: ["sm"] })}${keep}</span>` : null;
    return nextRow(flagged ? "attention" : "shield", saved ? "These are your goals now" : title, html`${small}${saved && number !== null ? " Keep as is clears this request." : ""}`, html`${text}${acts}`);
  }
  const choices = html`<small><b>Apply</b>: ${m.short(request.ref)} moves to ${laneLabel(request.to)}. <b>Keep as is</b>: it stays ${request.from === null || request.from === undefined ? "off the roadmap" : `in ${laneLabel(request.from)}`}.</small>`;
  const acts = m.act ? html`<span class="tk__acts">${ui.actForm({ action: "roadmap-apply", hidden: [["project", m.id], ["request", number]], label: "Apply", kind: ["sm"] })}${ui.actForm({ action: "roadmap-dismiss", hidden: [["project", m.id], ["request", number]], label: "Keep as is", kind: weight })}</span>` : null;
  return nextRow(flagged ? "attention" : "shield", title, small, html`${choices}${acts}`);
}

/** An item a run of it, or a resident's question, parks: Answer it, where; the flow's own wait for you. */
function parkedRows(m) {
  const rows = [];
  for (const lane of ["now", "next", "later"]) {
    for (const item of m.lanes[lane]) {
      for (const p of item.status?.parked ?? []) {
        const ref = m.short(item.ref);
        if (p.by === "wait") {
          if (p.who !== "owner" && p.who !== "person") continue;
          // Whom it waits for and why are the flow's words: an operator reads them with the flow's mark, a viewer neither.
          rows.push(nextRow("parked", `${ref} waits for ${m.operator ? "you" : "a person"}`, html`the flow's update says so, since ${dayText(p.since, m.now)}${m.operator && typeof p.why === "string" ? html`. ${ui.icon("edit", { size: "sm" })}<span class="sr">The flow's reason: </span>${p.why}` : "."}`));
        } else if (p.by === "resident") {
          if (!m.operator) continue;
          rows.push(nextRow("parked", `Answer ${p.resident} about ${ref}`, html`${(p.cueWords ?? "Awaiting input").toLowerCase()}. <a class="link" href="${residentQuestionHref(p.resident, p.questionId)}">Read and answer it on its page</a>`));
        } else {
          const what = p.by === "approval" ? `Approve ${p.action ?? "what"} ${ref} asks` : `Answer ${ref}`;
          rows.push(nextRow("parked", what, html`${p.by === "approval" ? "parked: waiting for approval" : p.todo === true ? "parked: waiting for a person to do it" : "parked: waiting for an answer"}${m.operator && p.jobId ? html`, run <a class="link code" href="${hrefOf("run", { id: p.jobId })}">${p.jobId}</a>` : null}. <a class="link" href="${hrefOf("parked", {})}">Answer it in Needs you</a>`));
        }
      }
    }
  }
  return rows;
}

/** The items with their council, under what waits for a person and in no count of it: they are not finished, and nobody has to decide them yet. */
const councilRows = (m) => ["now", "next", "later"].flatMap((lane) => m.lanes[lane].filter((item) => withItsCouncil(item.status)).map((item) => nextRow("fleet", `${m.short(item.ref)} is ${WITH_COUNCIL}`, html`${NOT_YET} ${itsCouncilLink()}`)));

/**
 * `p-wrm-waiting`: what waits for you on this roadmap: the items a run or a resident parks, and the flow's waits for you; then an
 * advise-mode proposal to apply whole, or a keep-mode update's requests one by one, each with what the project's council made of it.
 */
export function roadmapWaitingTab(view) {
  const m = roadmapModel(view);
  if (m.project === null || m.unreadable) return null;
  const p = m.proposal;
  const parked = parkedRows(m);
  const rows = [...parked];
  if (p?.roadmap) {
    const changes = (Array.isArray(p.changes) ? p.changes : []).filter((c) => c.outcome === "proposed" || c.outcome === "applied");
    const list = changes.length === 0 ? null : html`<small>${changes.slice(0, 12).map((c, i) => html`${i > 0 ? "; " : ""}${c.ref === null ? `${laneLabel(c.from)} reordered` : html`${m.short(c.ref)} ${laneLabel(c.from)} to ${laneLabel(c.to)}`}`)}${changes.length > 12 ? `; and ${changes.length - 12} more` : ""}</small>`;
    const acts = m.act ? html`<span class="tk__acts">${ui.actForm({ action: "roadmap-apply", hidden: [["project", m.id]], label: "Apply the proposal", kind: ["sm"] })}${ui.actForm({ action: "roadmap-dismiss", hidden: [["project", m.id]], label: "Keep as is", kind: ["sm", "ghost"] })}</span>` : null;
    rows.push(nextRow("shield", `Apply a proposal of ${changes.length} change${changes.length === 1 ? "" : "s"}`, html`the roadmap is in advise mode: each update waits for ${m.you} to apply it whole${typeof p.at === "string" ? html`; from the update of ${clockHtml(Date.parse(p.at))}` : null}`, html`${list}${acts}`));
    if (typeof p.goalsProposal === "string") rows.push(requestHtml(m, { kind: "goals", text: p.goalsProposal }, null));
  }
  const requests = Array.isArray(p?.requests) ? p.requests : [];
  // The line before the requests where a member flagged one of them and the councils could not be read: which it is nobody can
  // say here, so no request gives the flow's reason and no answer weighs more.
  let flag = null;
  if (requests.length > 0 && m.flagUnread > 0) {
    const what = requests.length === 1 ? "this request" : `${m.flagUnread === 1 ? "one" : m.flagUnread} of these requests, and which ${m.flagUnread === 1 ? "one" : "ones"} could not be read`;
    flag = nextRow("attention", html`${itemMark({ flagged: true })} A member of the project's council flagged ${what}.`, m.operator ? `The flow's ${requests.length === 1 ? "reason is" : "reasons are"} left out.` : null);
  }
  rows.push(...requests.map((r, n) => requestHtml(m, r, n)));
  const unreached = requests.length > 0 && m.councils?.unreachable ? note("What the project's council made of them could not be read.") : null;
  const decisions = decisionsOpenOf(view, m.id);
  const council = councilRows(m);
  const later = council.length === 0 ? null : html`<ul class="wf-next">${council}</ul>`;
  if (rows.length === 0) return card({ title: W.waitingTitle(m.you), body: html`${note(decisions > 0 ? `No change to this roadmap waits for ${m.you}. ${decisions === 1 ? "One decision does" : `${decisions} decisions do`}, under Decisions.` : W.waitingNone(m.you))}${later}` });
  const at = parked.length + (p?.roadmap ? 1 : 0) + (typeof p?.goalsProposal === "string" && p?.roadmap ? 1 : 0);
  const list = flag === null ? rows : [...rows.slice(0, at), flag, ...rows.slice(at)];
  return card({ title: W.waitingTitle(m.you), sub: rows.length === 1 ? null : String(rows.length), body: html`<ul class="wf-next">${list}</ul>${later}${unreached}${p ? note(W.waitingFoot) : null}` });
}

// ---- what changed --------------------------------------------------------------------------------------------------------------

/** Where a move took an item: from a lane to a lane, or within one (a reorder). */
const movedWords = (from, to) => (from !== null && from !== undefined && from === to ? `moved within ${laneLabel(to)}` : `${laneLabel(from)} to ${laneLabel(to)}`);
/** What became of an update's change, as the old card's list said it. */
const OUTCOME_WORDS = Object.freeze({ applied: "applied", refused: "refused", proposed: "proposed" });
/** The most lines What changed draws: an update of many changes says the rest in a count. */
export const CHANGED_ROWS_MAX = 20;

/**
 * The log as the card's list: one line a change, newest first. A person's or an agent's move, an add or a make, a request
 * applied and a proposal applied are one line each; an update's row is a line for each change it made or asked for (its own
 * outcome beside it), or one line of its counts where it changed nothing by name. `{ icon, title, small, ref, row }`.
 * A central list's What changed (`lists.mjs`) says its own log's rows by the same lines.
 */
export function changeLines(m, row) {
  const ref = (r) => m.short(r);
  const one = (icon, title, extra = null) => ({ icon, title, extra, row, ref: typeof row?.ref === "string" ? row.ref : null });
  if (row?.kind === "person-move" && Array.isArray(row.changes) && row.changes.length > 1) return [one("flag", `${row.changes.length} items moved: ${row.changes.slice(0, 4).map((c) => `${ref(c.ref)} ${movedWords(c.from, c.to)}`).join(", ")}${row.changes.length > 4 ? ` and ${row.changes.length - 4} more` : ""}`)];
  if (row?.kind === "person-move" && (row.ask === "add" || row.ask === "make") && row.from === null) return [one("flag", `${ref(row.ref)} ${row.ask === "make" ? "made and added to" : "added to"} ${laneLabel(row.to)}`)];
  if (row?.kind === "person-move" || row?.kind === "apply-request") return [one("flag", `${ref(row.ref)} ${movedWords(row.from, row.to)}${row.kind === "apply-request" ? ", a request applied" : ""}`)];
  if (row?.kind === "apply-proposal") return [one("flag", `A proposal applied: ${row.applied ?? 0} change${row.applied === 1 ? "" : "s"}`)];
  const changes = Array.isArray(row?.changes) ? row.changes.filter((c) => typeof c?.ref === "string") : [];
  if (changes.length === 0) {
    const counts = [Number.isSafeInteger(row?.applied) ? `${row.applied} applied` : null, Number.isSafeInteger(row?.clamped) && row.clamped > 0 ? "clamped" : null, Number.isSafeInteger(row?.requests) && row.requests > 0 ? `${row.requests} waiting for ${m.you}` : null].filter(Boolean);
    return [one("info", `An update: ${counts.length > 0 ? counts.join(", ") : String(row?.outcome ?? "no change")}`)];
  }
  return changes.map((c) => ({ icon: c.outcome === "applied" ? "flag" : c.outcome === "request" ? "shield" : "info", title: `${ref(c.ref)} ${movedWords(c.from, c.to)}`, extra: c.outcome === "request" ? `waits for ${m.you}` : OUTCOME_WORDS[c.outcome] ?? (typeof c.outcome === "string" ? c.outcome : null), row, ref: c.ref, change: c }));
}

/**
 * `p-wrm-changed`: what changed and why, newest first, from the roadmap's own log: each change with what became of it, who made
 * it and when, and for an operator the flow's reason for where the item stands now. The newest line of an item that still stands
 * where that change put it has its Undo, which moves it back (`roadmap-move`, a person's move, as the board's Undo is).
 */
export function roadmapChangedTab(view) {
  const m = roadmapModel(view);
  if (m.project === null || m.unreadable) return null;
  // Issue #1573: a decision an update asks no more, in its place among the moves: an operator's to read, as what it asked is.
  const gone = m.operator ? (goalDecisionsOf(view)?.rows.find((row) => row.project === m.id)?.left ?? []) : [];
  if (m.log.length === 0 && gone.length === 0) return card({ title: W.changedTitle, body: note(W.changedNone) });
  const laneNow = new Map(ROADMAP_LANE_ORDER.flatMap((lane) => (m.roadmap?.lanes?.[lane] ?? []).map((e) => [lane === "notPlanned" ? e?.ref : e, lane])));
  const lines = m.log.flatMap((row) => changeLines(m, row));
  for (const d of gone) {
    const older = lines.findIndex((l) => !(Date.parse(l.row?.at ?? "") > d.at));
    lines.splice(older === -1 ? lines.length : older, 0, { icon: "info", title: `Asked no more: ${d.question}`, extra: "its update left this decision out", row: { at: new Date(d.at).toISOString() }, ref: null, asked: true });
  }
  const seen = new Set();
  const rows = lines.slice(0, CHANGED_ROWS_MAX).map((l) => {
    const from = l.change ? l.change.from : l.row?.from;
    const to = l.change ? l.change.to : l.row?.to;
    const moved = l.ref !== null && (l.change ? l.change.outcome === "applied" : l.row?.kind === "person-move" || l.row?.kind === "apply-request") && from !== to && to !== undefined;
    // An item's newest line alone may be undone, and only while the item stands where that change put it.
    const undo = m.act && moved && !seen.has(l.ref) && laneNow.get(l.ref) === to ? ui.actForm({ action: "roadmap-move", hidden: [["project", m.id], ["ref", l.ref], ...(from === null || from === undefined ? [["lane", "null", "json"]] : [["lane", from]]), ["back", "true", "json"]], label: "Undo", kind: ["sm", "ghost"] }) : null;
    if (l.ref !== null) seen.add(l.ref);
    const why = m.operator && l.ref !== null && typeof m.roadmap?.why?.[l.ref] === "string" ? html`; ${m.roadmap.why[l.ref]}` : null;
    const small = html`${l.extra === null || l.extra === undefined ? null : html`${l.extra}; `}${l.asked ? null : html`${writerText(l.row)}, `}${exactTimeHtml(Date.parse(l.row?.at ?? ""))}${why}`;
    return nextRow(l.icon, l.title, small, undo === null ? null : html`<span class="tk__acts">${undo}</span>`);
  });
  const more = lines.length > CHANGED_ROWS_MAX ? note(`and ${lines.length - CHANGED_ROWS_MAX} more changes in the log`) : null;
  return card({ title: W.changedTitle, sub: m.log.length === 0 ? null : `the newest ${m.log.length} in the log`, body: html`<ul class="wf-next">${rows}</ul>${more}` });
}

// ---- how the roadmap is kept ---------------------------------------------------------------------------------------------------

/** The modes, in the card's order, each with its word and what it means, to `you` or to a reader who is not the one it waits for. */
export const ROADMAP_KEEP_MODES = Object.freeze([
  ["off", "Off", () => "no update is judged or kept"],
  ["advise", "Advise", (you) => `each update is a proposal ${you === "you" ? "you apply" : "a person applies"} whole`],
  ["keep", "Keep", (you) => `pi orders Next and Later, with a reason each, within what it may change alone; the rest waits for ${you}`],
  ["drive", "Drive", () => "as keep, and drive records which item in Now it would start; it starts one only once its real starts are on"],
]);
const KEEP_MODES_BY = Object.freeze(Object.fromEntries(ROADMAP_KEEP_MODES.map(([value, word, what]) => [value, { word, what }])));
/** What a project may leave to the flow, in the old card's words, with what bounds it. */
const ALONE_ROWS = Object.freeze([
  ["reorder", "Reorder Next and Later", null],
  ["next-later", "Move items between Next and Later", (r) => `up to ${r.movesPerUpdate} an update`],
  ["add-later", "Add new items to Later", null],
  // Issue #1363: off until a person switches them on. Into Now and out of it are one switch: an update that could only fill Now, or
  // only empty it, would leave it at its limit or bare.
  ["now", "Move items into or out of Now", (r) => `Now holds at most ${r.nowLimit}; one being worked stays, and drive starts none the flow put there`, ROADMAP_ALONE_NOW],
  ["drop", "Drop an item to Not planned", (r, you) => `with its reason, also one ${you} placed; a pinned one and one being worked stay, and ${you} can move it back`],
]);
/** Whether `alone` holds everything a row's switch stands for. */
const rowOn = ([key, , , kinds = [key]], alone) => kinds.every((kind) => alone.includes(kind));
/** What is never the flow's to do alone, in any mode. */
const NEVER_ALONE = Object.freeze([
  ["Change the goals", "never: it may only propose them"],
]);
/** What a roadmap never does, in any mode (the old RoadmapSettings card's list, as pi-dispatch holds it). */
export const ROADMAP_NEVER = Object.freeze([
  "Close, edit or label an issue, or set a milestone: a label is a forge event that can start runs",
  "Merge or approve anything (CONST-MERGE-NEVER-AUTOMATIC)",
  "Move an item a person pinned",
  "Start an item it put in Now itself: drive leaves it until a person pins it to Now, or moves it into Now from another lane; ordering it inside Now is neither",
  "Start a run outside drive, or past the Now limit",
]);
/** Drive's words after the last update: what it would start, or why nothing (`roadmap-drive.mjs`'s closed reasons). */
export const DRIVE_WORDS = Object.freeze({
  "next-in-now": "the next issue in Now that nothing works on",
  "now-empty": "nothing: Now is empty",
  "now-full": "nothing: Now already holds as many items being worked as its limit",
  "nothing-to-start": "nothing: every item in Now is being worked, is a pull request, or was not read",
  "not-placed-by-a-person": "nothing in Now that a person, an agent, a job or a resident put there: an item only the flow's update put there starts once it is pinned to Now, or moved into it from another lane",
  "waits-for-blockers": "nothing yet: the first item in Now it could start waits for what blocks it to close",
  "waits-for-machine": "nothing yet: the first item in Now it could start waits for the machine it was placed on",
  "no-trigger": "nothing: no label trigger that is switched on opts in to this project's drive (run.roadmapDrive)",
  "queue-unread": "not known: the queues could not be read",
});
/** What became of drive's real start after the last update (roadmap-drive-start.mjs's closed words). */
const DRIVE_START_WORDS = Object.freeze({
  started: "started",
  off: "not started: real starts are off",
  stopped: "not started: every project's drive is stopped",
  paused: "not started: the queues are paused",
  "no-trigger": "not started: no drive trigger that is switched on serves its repository",
  "not-open": "not started: the item is not open",
  "not-in-now": "not started: the item left Now",
  "not-a-persons": "not started: no person put it in Now",
  blocked: "not started: what blocks it is not closed",
  busy: "not started: it is being worked",
  "now-full": "not started: Now already holds as many items being worked as its limit",
  claimed: "not started: drive started it once already since somebody last moved it into Now",
  "machine-away": "not started: the machine it was placed on is not running. It goes once that one is back; to start it on another, take it out of Now and put it back",
  "machine-paused": "not started: the queue of the machine it was placed on is paused, and it goes once that is resumed",
  unrecorded: "not started: the audit file could not be written",
  unread: "not started: the forge or Valkey could not be read",
  refused: "not started",
});

/** The goal's form on the goal panel, which Edit goals beside its heading opens. */
export const GOAL_FORM_ID = "wrm-goal-form";
/** The fold of the words the flow steers by, which the link under them on the goal panel opens, and the box in it. */
export const GOALS_FIELD_ID = "wrm-goals";
const GOALS_BOX_ID = "wrm-goals-box";
/** The limits as a row each: the setting, its words, what it bounds, and the projects file's bounds. */
const LIMIT_ROWS = Object.freeze([
  ["nowLimit", "Now holds at most", "items at once", 1, 10],
  ["movesPerUpdate", "Moves an update may make", "from lane to lane, alone", 0, 20],
]);
/** What the flow may change alone, in words: the switches ticked, else that every change waits for a person. */
const aloneSay = (alone, r, you) => (alone.length === 0 ? `nothing: every change waits for ${you}` : ALONE_ROWS.filter((row) => rowOn(row, alone)).map(([, words, sub]) => `${words.charAt(0).toLowerCase()}${words.slice(1)}${sub === null ? "" : `, ${sub(r, you)}`}`).join("; "));

/**
 * What the fleet chat may do on a roadmap, as its tools do it (chat-service.mjs, each an action of action-policy.mjs): what it
 * applies at once is what an agent of the person's may do as they do; what writes to the forge they confirm; the goals, the
 * mode and what the flow may change alone stay theirs. In the words of a person who uses it, and of a reader who does not.
 */
const chatMay = (you, mine = you === "you") => [
  ["done", "Reads the roadmap and says what is next, and why"],
  ["edit", `Moves, adds or pins an item as an agent of ${mine ? "yours" : "the person it works for"}, at once, with its Undo`],
  ["done", `Applies a request that waits, one into Now included, or the whole proposal, or keeps the roadmap as it is: at once, as ${you} would`],
  ["bolt", `In drive mode, switches real starts on once the shadow record is at its bar, and off; or stops every project's drive, which only ${mine ? "you resume" : "a person resumes"}`],
  ["plus", `Proposes a new issue, which ${mine ? "you confirm" : "a person confirms"} before it is made on the forge`],
  ["comment", `Drafts ${mine ? "your" : "the"} goals for ${you} to save; the mode and what the flow may change alone are ${mine ? "yours" : "a person's"}, and it changes none of them`],
];

/** The roadmap's Runs line: its automation's schedule, the daily hour, and the events that start an update 15 minutes on. */
function runsWords(m) {
  const t = m.trigger;
  const at = Number.isSafeInteger(m.settings?.hour) ? `every day at ${String(m.settings.hour).padStart(2, "0")}:00 UTC, ` : "";
  const by = t ? html`by <a class="link" href="${hrefOf("trigger", { index: t.index })}">${automationName(t, t.index)}</a>${typeof t.pattern === "string" ? html` (<span class="code">${t.pattern}</span>)` : null}${t.off === true ? ", switched off" : null}; ` : "no automation keeps it yet; ";
  return html`${by}${at}and 15 minutes after a failed or parked run of it, or an item on its lanes closed on the forge`;
}

/** When the roadmap is kept, in short, for its fold: the daily hour, else its automation's. */
const runsSub = (m) => (Number.isSafeInteger(m.settings?.hour) ? `every day at ${String(m.settings.hour).padStart(2, "0")}:00 UTC` : m.trigger ? "by its automation" : "no automation keeps it yet");

/** The flow its automation runs, where, and on which model: the trigger's own fields, as Automations shows them. */
function flowWords(m) {
  const t = m.trigger;
  if (!t) return "none: no automation keeps this roadmap";
  return html`${typeof t.flow === "string" ? html`<span class="code">${t.flow}</span>` : "its flow"}${typeof t.folder === "string" ? html` in <span class="code">${t.folder}</span>` : null}, on ${typeof t.model === "string" ? html`<span class="code">${t.model}</span>` : "the deployment's model"}`;
}

/** The label automations that opt in to this project's drive (`run.roadmapDrive`): what drive starts a run with. */
function driveWith(m) {
  const rows = (m.triggers ?? []).filter((t) => t?.type === "label" && t.roadmapDrive === m.id);
  if (m.triggers === null) return "not known: the triggers file could not be read";
  if (rows.length === 0) return "no label automation opts in yet (run.roadmapDrive with this project), so drive starts nothing";
  return html`${rows.slice(0, 3).map((t, i) => html`${i > 0 ? ", " : null}<a class="link" href="${hrefOf("trigger", { index: t.index })}">${automationName(t, t.index)}</a>${t.off === true ? " (switched off)" : null}`)}`;
}

/**
 * Drive's part of How this roadmap is kept, in drive mode: its shadow record against its bar (10 starts compared, at least 9
 * the same), what it would start after the last update or why nothing, its last start, and for an operator on a console that
 * takes changes its switches: real starts on (only at the bar; below it the press is drawn shut with how far is left), off,
 * and stop or resume every project's drive.
 */
function driveHtml(m) {
  const d = m.read?.drive ?? {};
  const journal = Array.isArray(d.journal) ? d.journal : [];
  const compared = (Array.isArray(d.compared) ? d.compared : []).slice(0, DRIVE_BAR.compared);
  const bar = shadowBar(compared);
  const real = d.real ?? null;
  const stopped = d.stopped ?? null;
  const last = journal[0] ?? null;
  const refs = (list) => list.filter((r) => typeof r === "string").slice(0, 8).map((r, i) => html`${i === 0 ? null : ", "}${r.startsWith("unknown:") ? "a task of its plan whose issue is not known" : r === DRIVE_LINKS_UNREAD ? "its own \"blocked by\" links, which could not be read whole" : refHtml(m, r)}`);
  const waits = last?.reason === "waits-for-blockers" && typeof last.waits?.ref === "string" && Array.isArray(last.waits.on) ? html`: ${refHtml(m, last.waits.ref)} waits for ${refs(last.waits.on)}` : null;
  const machine = last?.reason === "waits-for-machine" && typeof last.waits?.ref === "string" ? html`: ${refHtml(m, last.waits.ref)}` : null;
  const check = typeof last?.would === "string" && Array.isArray(last.check) && last.check.length > 0 ? html`, once ${refs(last.check)} ${last.check.length === 1 ? "reads" : "read"} closed just before it starts` : null;
  const would = last ? html`${typeof last.would === "string" ? html`${refHtml(m, last.would)}, ` : null}${DRIVE_WORDS[last.reason] ?? "not known"}${waits}${machine}${check}` : "nothing yet: no update has been kept in drive mode";
  const lastStart = last && typeof last.start === "string" ? html`${DRIVE_START_WORDS[last.start] ?? last.start}${typeof last.startedJob === "string" ? html`, run <a class="link code" href="${hrefOf("run", { id: last.startedJob })}">${last.startedJob}</a>` : null}` : null;
  // Issue #1321: what the last update passed over because its own machine holds it up, which the start of the next one would hide.
  const passed = (Array.isArray(last?.passed) ? last.passed : []).filter((p) => typeof p?.ref === "string" && Object.hasOwn(DRIVE_START_WORDS, p.start ?? "")).slice(0, 8);
  const passedOver = passed.length === 0 ? null : html`${passed.map((p, i) => html`${i === 0 ? null : "; "}${refHtml(m, p.ref)}, ${DRIVE_START_WORDS[p.start]}`)}`;
  const state = stopped ? `stopped for every project${typeof stopped.by === "string" ? ` by ${stopped.by}` : ""}; a person resumes it` : real ? `on${typeof real.by === "string" ? `, switched on by ${real.by}` : ""}` : "off: drive only records what it would start";
  const same = bar.same;
  const progress = html`<div class="tk__prog"><svg class="${`pbar tone-${bar.met ? "ok" : "running"}`}" height="8" role="img" aria-label="${`${same} of ${DRIVE_BAR.compared} starts the same`}"><rect class="pbar__bed" width="100%" height="8" rx="4.0"/>${same === 0 ? null : html`<rect class="pbar__fill" width="${ui.svgNum((same / DRIVE_BAR.compared) * 100, 0, 100)}%" height="8" rx="4.0"/>`}</svg><small>${same} of ${DRIVE_BAR.compared}</small></div>`;
  const left = Math.max(0, DRIVE_BAR.compared - compared.length);
  const shut = ui.btn({ kind: ["sm"], label: "Switch real starts on", disabled: true });
  const acts = m.act
    ? html`<div class="tk__acts">${real ? ui.actForm({ action: "roadmap-drive-off", hidden: [["project", m.id]], label: "Switch real starts off", kind: ["sm"] }) : bar.met && !stopped ? ui.actForm({ action: "roadmap-drive-on", hidden: [["project", m.id]], label: "Switch real starts on", kind: ["sm", "danger"] }) : shut}${stopped ? ui.actForm({ action: "roadmap-drive-resume", hidden: [["project", m.id]], label: "Resume drive", kind: ["sm", "ghost"] }) : ui.actForm({ action: "roadmap-drive-stop", hidden: [["project", m.id]], label: "Stop every project's drive", kind: ["sm", "ghost"] })}</div>`
    : null;
  const rows = compared.length === 0 ? note("No start has been compared yet: each one a person starts is compared with what drive would have started just before it.") : html`<ul class="wf-att">${compared.map((c) => html`<li>${refHtml(m, c.started)}<span>started; drive would have started ${typeof c.would === "string" ? refHtml(m, c.would) : "nothing"}: ${c.same ? "the same" : "another"}</span></li>`)}</ul>`;
  const toGo = bar.met ? "met: real starts may be switched on" : `real starts open at ${DRIVE_BAR.same} of the last ${DRIVE_BAR.compared} the same${left > 0 ? `; ${left} more start${left === 1 ? "" : "s"} to compare` : `; ${DRIVE_BAR.same - same} more the same to go`}`;
  // Issue #1363: the bar, its two facts and the switches stand open; the record behind them is folded, so the side column
  // stays about as long as the lanes beside it.
  const record = html`${props([lastStart ? ["Last start", lastStart] : null, ["Shadow record", `${same} of the last ${compared.length} the same; ${toGo}`], ["Starts with", driveWith(m)]])}${rows}${note("Drive starts an item a person, an agent, a job or a resident moved into Now, or one pinned there; one only the flow put there waits for either.")}`;
  return html`<h3 class="wf-h4">Drive</h3>${progress}${props([["Real starts", state], ["Would start now", would], passedOver ? ["Passed over", passedOver] : null])}${note("Anyone of the project, an agent included, may switch real starts on at the bar, or off.")}${acts}${fold("Drive's record", `${same} of the last ${compared.length} the same`, record)}`;
}

/** The newest update of the flow the log holds, for Last update: its run, where the log names one. */
const lastUpdateRun = (m) => m.log.find((row) => row?.writer?.kind === "roadmap-job" && typeof row.writer.jobId === "string")?.writer.jobId ?? null;

/**
 * `p-wrm-keep`: how this roadmap is kept. For an operator on a console that takes changes, the settings as controls in one form
 * (`roadmap-settings`): the mode, the limits and what the flow may change alone, previewed with Preview changes, where a change
 * that only narrows applies at once with its Undo (`atOnce`, the planner's `narrows`) and one that widens waits for a Confirm;
 * the goals in a form of their own, saved with a Confirm, or drafted with the fleet chat. For everyone, when and how it runs,
 * its pinned issue, drive's shadow record and switches in drive mode, what the fleet chat may do and what never happens. A
 * viewer reads the settings as words and never the goals.
 */
export function roadmapKeep(view) {
  const m = roadmapModel(view);
  if (m.project === null) return null;
  // A project with no roadmap block reads as the projects file's defaults, so a first save from the form keeps them.
  const r = m.settings ?? ROADMAP_DEFAULTS;
  const mode = KEEP_MODES_BY[r.mode] ?? KEEP_MODES_BY.off;
  const alone = Array.isArray(r.alone) ? r.alone : [];
  // Issue #1363: Last update opens the update's own page (the WorkRoadmapRun card), wherever an update has been recorded.
  const end = m.last === null && lastUpdateRun(m) === null ? null : html`<a class="link" href="${hrefOf("project-roadmap-update", { id: m.id })}">Last update</a>`;
  const runs = [["Runs", runsWords(m)], ["Flow", flowWords(m)], ["Pinned issue", "one issue the flow writes after each update; pi-dispatch records what the flow says and never reads it back"]];
  const never = fold("Never, in any mode", "what no update does", html`<ul class="wf-next">${ROADMAP_NEVER.map((words) => html`<li>${ui.icon("shield", { size: "sm" })}<span>${words}</span></li>`)}</ul>`);
  const chat = fold("The Assistant", "what it may do here", html`<ul class="wf-next">${chatMay(m.you).map(([icon, words]) => html`<li>${ui.icon(icon, { size: "sm" })}<span>${words}</span></li>`)}</ul>`);
  const driving = r.mode === "drive" && !m.unreadable ? driveHtml(m) : null;
  if (!m.act) {
    const may = aloneSay(alone, r, m.you);
    const goals = m.operator && typeof r.goals === "string" && r.goals !== "" ? ["Goals", r.goals] : null;
    return card({ title: W.keepTitle, end, body: html`${props([["Mode", `${mode.word}: ${mode.what(m.you)}`], ["Limits", `Now holds at most ${r.nowLimit}; at most ${r.movesPerUpdate} moves an update`], ["It may change alone", may], goals, ...runs])}${driving}${chat}${never}` });
  }
  const modes = html`<div class="seg" role="radiogroup" aria-label="Mode">${ROADMAP_KEEP_MODES.map(([value, word]) => html`<label><input type="radio" name="wrm-mode" data-key="mode" value="${value}"${value === r.mode ? html` checked` : null}>${word}</label>`)}</div>`;
  const box = (name, value, label, min, max) => html`<input class="wf-box" type="number" name="${name}" value="${String(value)}" min="${String(min)}" max="${String(max)}" data-type="int" aria-label="${label}" autocomplete="off">`;
  const sw = (row, [key, words] = row) => html`<label class="wf-sw"><input type="checkbox" name="${`alone-${key}`}" aria-label="${words}"${rowOn(row, alone) ? html` checked` : null}></label>`;
  const rows = html`<ul class="setl">${ALONE_ROWS.map((row) => html`<li class="setr"><span><b>${row[1]}</b>${row[2] === null ? null : html`<small>${row[2](r, m.you)}</small>`}</span>${sw(row)}</li>`)}${NEVER_ALONE.map(([words, why]) => html`<li class="setr"><span><b>${words}</b><small>${why}</small></span><span class="wf-sys__l">never alone</span></li>`)}</ul>`;
  const limits = html`<ul class="setl">${LIMIT_ROWS.map(([name, words, sub, min, max]) => html`<li class="setr"><span><b>${words}</b><small>${sub}</small></span>${box(name, r[name], words, min, max)}</li>`)}</ul>`;
  const settings = html`<form class="act wf-cardform" data-action="roadmap-settings" data-at-once autocomplete="off"><input type="hidden" name="project" value="${m.id}"><input type="hidden" name="aloneSet" value="1">${modes}${note(`${mode.word}: ${mode.what(m.you)}.`)}<h3 class="wf-h4">Limits</h3>${limits}${fold(W.aloneTitle, `${ALONE_ROWS.filter((row) => rowOn(row, alone)).length} of ${ALONE_ROWS.length} switched on`, html`${rows}${note("Anything it may not change alone waits for you under Waiting for you, or for the project's council when roadmap is in its mandate.")}`)}<div class="tk__acts">${ui.btn({ type: "submit", kind: ["primary", "sm"], label: "Preview changes", icon: "eye" })}</div>${note("Narrowing (a lower mode or limit, a box unticked) applies at once, with its Undo; widening waits for your Confirm.")}</form>${fold(W.runsTitle, runsSub(m), props(runs))}`;
  const goalsForm = html`<form class="act wf-cardform" data-action="roadmap-settings" autocomplete="off"><input type="hidden" name="project" value="${m.id}">${ui.field({ label: "Your goals", id: GOALS_BOX_ID, control: ui.textarea({ id: GOALS_BOX_ID, name: "goals", value: typeof r.goals === "string" ? r.goals : "", rows: 4, maxlength: 600 }), hint: "Up to 600 characters, in a few lines. The flow steers by them and may only propose a change." })}<div class="tk__acts">${ui.btn({ type: "submit", kind: ["sm"], label: "Save goals", icon: "done" })}${view.chatDeclared === true ? ui.btn({ kind: ["ghost", "sm"], label: "Draft them with the Assistant", href: "/chat", icon: "comment", say: `Draft the goals of ${m.id}'s roadmap. Ask me first what it should reach, by when, and what comes first.` }) : null}</div></form>${typeof r.goals === "string" && r.goals !== "" ? ui.actForm({ action: "roadmap-settings", hidden: [["project", m.id], ["clearGoals", "true", "json"]], label: "Clear the goals", kind: ["sm", "ghost"] }) : null}`;
  // Folded, as the drive's record is: the link under the words on the goal panel opens it by its id (the console script's openNamedFold).
  const goals = fold("Your goals", typeof r.goals === "string" && r.goals !== "" ? "set: the flow steers by them" : "none yet", goalsForm, { attrs: html` id="${GOALS_FIELD_ID}"` });
  return card({ title: W.keepTitle, end, body: html`${settings}${goals}${driving}${chat}${never}` });
}
