/**
 * A project's Overview as the WorkProjectCalm card draws it (issues #1363 and #1708, `/projects/<id>`): one line on top only where something is
 * off, what waits for a person with the first request to answer here, the goal with its open tasks, what works, what is next, what was
 * delivered, and a line for each thing that is looked at now and then.
 *
 * NO SECOND READER. What waits is the list Tasks has (`queueOf`) of this project alone, the goal and what is next are the roadmap's rows
 * (`roadRows`), a view `project-view-draw.mjs`'s, health #1316's, knowledge #1317's, the council's record the count its own page reads, what
 * was delivered #1308's (`project-pages-load.mjs`). Each is read apart: one that failed says so in its own place and the rest stands.
 *
 * WHO SEES WHAT. A viewer and an agent read references, lanes, statuses, numbers and closed words. A goal's name, a task's title, a view's
 * title, a skill's own words for its steps and a note that waits are a person's, a stranger's or a model's: an operator reads them. Forms
 * are drawn for an operator on a console that takes changes.
 */
import { councilOn } from "@edgehero/pi-dispatch/council-settings";
import { PROJECT_VIEW_DEFAULT_ID } from "@edgehero/pi-dispatch/project-view";
import { mainRowsFor } from "../../main-check-view.mjs";
import { DELIVERED_DAYS } from "../../project-outcomes.mjs";
import { usd2 } from "../../panel.mjs";
import { creditOf } from "./spend-parts.mjs";
import { projectStartsOf } from "../../skills-view.mjs";
import { listed, shortRef } from "../../words.mjs";
import { hrefOf } from "../addresses.mjs";
import { councilHref, councilModeText } from "../council-part.mjs";
import { councilKindNamed } from "../../council-words.mjs";
import { followUpSettingsOf } from "../../follow-up-view.mjs";
import { GOAL_DATE_WORDS, goalsOfProject, newGoalHref } from "../goal-part.mjs";
import { dayLine, goalMark, isDone, stateOf } from "../goals-draw.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { foldHtml, markHtml } from "../needs-you.mjs";
import { projectViewCard, projectViewsSaid, viewName } from "../project-view-draw.mjs";
import { customViewNumbers } from "../project-view-custom-draw.mjs";
import { VIEW_FORM_FIRST } from "../project-view-form.mjs";
import { projectViewEntry } from "../project-view-page.mjs";
import { startsHtml } from "./automation.mjs";
import { changesOffered, clockHtml, count, exactTimeHtml, plural, runLink, snapshotMissingText, timeHtml, triggerNameAt } from "./common.mjs";
import { needsNotes } from "./overview.mjs";
import { NEEDS_WORDS_OF_PAGE, askFirst, askNext, decisionNotes, decisionsMissing, queueOf } from "./needs.mjs";
import { card, healthAmount, healthBound, healthTitle, healthUnknownWords, line, longAge, NEXT_TRY, operatorOf, spendRow, spendWords, windowWords, youOf } from "./project-list-parts.mjs";
import { PROJECT_KNOWLEDGE_WORDS, knowledgeFormHref, originHtml } from "./project-knowledge.mjs";
import { mainBranchOf, mainFactsOf, mainWaits, mainWay, mainWho } from "./main-check.mjs";
import { listedResidentsOf } from "./residents.mjs";
import { OUTCOME_STATES } from "./outcome-parts.mjs";
import { overviewWorks } from "./project-progress.mjs";
import { roadRows } from "./roadmap-goals.mjs";
import { itemMarkHtml, itemStateWord, roadmapItemHref, workOf } from "./roadmap-tab.mjs";
import { lastWeekText } from "./week.mjs";
import { roadmapModel } from "./roadmap.mjs";
import { grantNow, grantPart } from "./automation-merging.mjs";

/** The page's own words, for the ledger, the docs and the tests. */
export const PROJECT_OVERVIEW_WORDS = Object.freeze({
  youTitle: "Needs you",
  youViewer: "Waits for a person",
  goalTitle: "Goal",
  goalChange: "Change the goal",
  goalNone: "Say what this works toward.",
  goalNoneViewer: "No goal has been set.",
  goalWaits: "Its tasks come with the first update of the roadmap.",
  goalIdle: "No task of its roadmap is for it yet.",
  roadmapNone: "No roadmap yet. It keeps what is next, and the way to the goal.",
  roadmapStart: "Start its roadmap",
  roadmapUnread: `Its roadmap could not be read. ${NEXT_TRY}`,
  roadmapFirst: "Its roadmap has had no update yet.",
  nextTitle: "Next",
  nextNone: "Nothing is planned after what is in Now.",
  noGoal: "no goal",
  mainUnread: "Whether main works could not be read.",
  chainsNone: "Nothing starts work here yet.",
  chainsStart: "New automation",
  chainsUnread: "The triggers file could not be read, so what starts work here is not known.",
  chainsAny: "An automation that names no repository starts work in any repository its forge sends events from, so it stands here too.",
  // Issue #1865: the repository such a rule names is for its work items alone.
  chainsComments: "An automation for comments on Azure DevOps takes those of every repository there, whatever one it names, so it stands here too.",
  chainsFoot: "The boxes are each automation's own fields.",
  deliveredTitle: "Delivered",
  deliveredSub: plural(DELIVERED_DAYS, "day"),
  deliveredUnread: `What became of its pull requests could not be read. ${NEXT_TRY}`,
  deliveredOff: OUTCOME_STATES.off[2],
  deliveredWaits: OUTCOME_STATES["not-started"][2],
  deliveredNone: "No pull request of its runs in that time.",
  deliveredPart: "Some of what ran may be missing.",
  weekTitle: "The week",
  weekSay: "what each task was for",
  viewsNew: "New view",
  viewsAsk: "Ask pi to propose one",
  viewsNote: "A view is a board, a table, a matrix or counts of what this project already has.",
  healthNone: "No health targets. A target says what must stay true, such as a green main branch, and is measured without a model.",
  healthStart: "Set a target",
  healthUnread: `Its health could not be read, so nothing here says it is well. ${NEXT_TRY}`,
  repairNever: "Repairs are recorded and none is started.",
  councilNone: "No council. A few models can look at what pi asks here first, and you still decide.",
  councilNoneViewer: "No council. A few models can look at what pi asks here first, and a person still decides.",
  councilStart: "Set up a council",
  unread: `The project's own numbers could not be read. ${NEXT_TRY}`,
});
const W = PROJECT_OVERVIEW_WORDS;

const idOf = (view) => view?.query?.id ?? null;
const own = (view) => (view?.data?.projectView?.state === "ready" ? view.data.projectView : null);
const agentOf = (view) => view?.role === "agent";
const declaredOf = (view) => (Array.isArray(view?.data?.snapshot?.projects?.projects) ? view.data.snapshot.projects.projects.find((p) => p?.id === idOf(view)) ?? null : null);
/** Which automations start work here, and which one keeps its roadmap (`projectStartsOf`): the load's, else read from the page's own snapshot. */
const startsOf = (view) => (view?.data?.projectStarts !== undefined ? view.data.projectStarts : projectStartsOf(view?.data?.snapshot ?? null, idOf(view)));
const link = (href, words) => html`<a class="link" href="${href}">${words}</a>`;
const start = (href, label, icon = null) => html`<div class="tk__acts">${ui.btn({ href, kind: ["sm"], icon, label })}</div>`;
const props = (rows) => html`<dl class="wf-props">${rows.filter(Boolean).map(([k, v]) => html`<div><dt>${k}</dt><dd><span>${v}</span></dd></div>`)}</dl>`;
const row = (mark, title, small) => html`<li>${mark}<span><b>${title}</b>${small === null ? null : html`<small>${small}</small>`}</span></li>`;
const firstUp = (text) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
const firstDown = (text) => `${text.charAt(0).toLowerCase()}${text.slice(1)}`;
const more = (href, words) => html`<a class="cl-more" href="${href}">${words}</a>`;
const joined = (parts, between = " · ") => parts.filter((p) => p !== null && p !== undefined && p !== "").map((p, i) => html`${i > 0 ? between : null}${p}`);

// ---- the head -----------------------------------------------------------------------------------------------------------------

/** Its name, or its id where it has none; a name is the project file's, which every role reads in the sidebar. */
export const projectHomeTitle = (view) => own(view)?.project?.name || declaredOf(view)?.name || idOf(view) || "Project";
/** Whether anything read says there is such a project: with neither the projects file nor the project's own read, the page answers 503. */
export const projectHomeKnown = (view) => declaredOf(view) !== null || own(view) !== null || view?.data?.projectView?.state === "ready";

// ---- what is off ----------------------------------------------------------------------------------------------------------------

/** What is wrong with the project now, the worst first: a main that fails, then a health target that is off. The rest of it says each. */
export function overviewOff(view) {
  const say = (bold, words, href = null) => html`<p class="calm-off">${ui.icon("attention", { size: "sm" })}<span><b>${bold}</b>${words === null ? null : ` ${words}`}</span>${href === null ? null : link(href, "Open")}</p>`;
  const facts = mainFactsOf(view);
  const members = declaredOf(view)?.members ?? [];
  const rows = facts?.state === "read" ? mainRowsFor(facts, members).filter((r) => !r.off) : [];
  const failing = rows.filter((r) => r.word === "fails").sort((a, b) => (a.since ?? 0) - (b.since ?? 0));
  if (failing.length > 0) {
    const [r] = failing;
    const branch = mainBranchOf(r);
    const where = failing.length === 1 ? null : ` and ${count(failing.length - 1)} more`;
    return say(`${branch === "main" ? "Main" : branch}${members.length > 1 && typeof r.repo === "string" ? ` of ${r.repo}` : ""} is red${r.since === null ? "" : ` for ${longAge(view.now - r.since)}`}.`, `${mainWho(r, !operatorOf(view)).replace(/^(?!pi )./, (c) => c.toUpperCase())}${where === null ? "" : `, ${where.trim()}`}.`, hrefOf("project-main", { id: idOf(view), ...(rows.length > 1 ? { of: r.id } : {}) }));
  }
  const unread = (facts !== null && facts.state !== "read") || rows.some((r) => r.word === "unread");
  const off = targetsOf(view).filter((t) => t.state === "off");
  if (off.length > 0) return say(`${off.length === 1 ? "A health target is" : `${count(off.length)} health targets are`} off.`, `${firstUp(healthTitle(off[0]))}. Its target is ${healthBound(off[0])}.${unread ? ` ${W.mainUnread}` : ""}`, `#${HEALTH_ID}`);
  return unread ? say(W.mainUnread, NEXT_TRY) : null;
}

// ---- what waits -----------------------------------------------------------------------------------------------------------------

/** What of this project waits for a person: the first request to answer here, two more as lines, of the list Tasks has of it. */
export function overviewYou(view) {
  const s = view.data?.snapshot ?? null;
  const id = idOf(view);
  const operator = operatorOf(view);
  const title = operator ? W.youTitle : W.youViewer;
  if (s === null) return card({ title, body: line(snapshotMissingText(view)) });
  const got = queueOf(view);
  const { need, items, counted, first, next } = got;
  // A pull request that takes a merge out is no request, and still a person's to merge (#1581).
  const main = mainWaits(view, declaredOf(view)?.members ?? []);
  // One the project's council looks at first is not a person's yet, so it is none of the items, and it is said here with its run.
  const council = need.withCouncil.filter((p) => p.project === id);
  const held = need.onHold.filter((p) => p.project === id).length;
  const at = council.length === 0 ? null : line(html`${plural(council.length, "request")} ${council.length === 1 ? "is" : "are"} with its council first: ${council.slice(0, 3).map((p, i) => html`${i === 0 ? null : ", "}${typeof p.jobId === "string" ? runLink(p.jobId, { pulse: true }) : "a run"}`)}${council.length > 3 ? ` and ${council.length - 3} more` : null}.`);
  const notes = html`${main.map((one) => line(one))}${at}${held === 0 ? null : line(`${plural(held, "To do")} ${held === 1 ? "is" : "are"} held until a day, in line.`)}${decisionNotes(got)}${needsNotes(s, view, need, items, { brief: true })}`;
  if (first === null) {
    const short = need.unread.length > 0 || s.work?.read !== "whole" || counted === null || counted.atLeast || decisionsMissing(got);
    if (!short && main.length > 0) return card({ title, body: notes });
    return html`<div class="wf-card hm-none"><p class="tln__h tone-${short ? "attention" : "ok"}">${short ? markHtml("failed") : ui.mark("ready")}<span>${short ? NEEDS_WORDS_OF_PAGE.emptyRead : operator ? NEEDS_WORDS_OF_PAGE.emptyTitle : NEEDS_WORDS_OF_PAGE.emptyViewer}</span></p>${notes}</div>`;
  }
  const all = more(hrefOf("parked", { project: id }), counted === null || (counted.count < 2 && !counted.atLeast) ? "All on Tasks" : `${counted.atLeast ? "At least" : "All"} ${count(counted.count)} on Tasks`);
  return card({ title, body: html`${askFirst(view, first, { tag: false })}${askNext(view, next, { tag: false })}${all}${notes}` });
}

// ---- the goal, and what is next -------------------------------------------------------------------------------------------------

/** How many tasks of the goal, and how many items of Next, are named here. */
export const GOAL_TASKS_SHOWN = 3;
export const NEXT_SHOWN = 3;
const goalRowsOf = (view) => (Array.isArray(view.data?.goals?.goals) ? view.data.goals.goals : null);
const nameFor = (view, g) => (operatorOf(view) && g.name !== null ? g.name : "A goal");
const titleIn = (m, ref) => (m.operator && typeof m.titles[ref] === "string" && m.titles[ref] !== "" ? m.titles[ref] : m.short(ref));
const itemLine = (view, m, item, work, small) => ({ mark: itemMarkHtml(m, item, work.get(item.ref) ?? null), title: titleIn(m, item.ref), small, href: roadmapItemHref(idOf(view), item.ref) });
/** What an item's line says beside its title: whom or what it waits for, else what its mark says. */
function itemSays(m, item, work) {
  const word = firstDown(itemStateWord(m, item, work.get(item.ref) ?? null));
  return word === "blocked" ? `blocked by ${m.short(item.blockers[0])}${item.blockers.length > 1 ? ` and ${count(item.blockers.length - 1)} more` : ""}` : word;
}
/** Why the lanes are not there to read, in words, or null where they are. */
const lanesTrouble = (m) => (m.s === null || m.project === null ? W.unread : m.settings === null || m.settings.mode === "off" ? W.roadmapNone : m.unreadable ? W.roadmapUnread : m.roadmap === null ? W.roadmapFirst : null);

/** The goal the project works toward first, with its open tasks here: the one whose day comes first of those that have a task on its roadmap. */
export function overviewGoal(view) {
  const m = roadmapModel(view);
  const id = idOf(view);
  if (m.s === null) return card({ title: W.goalTitle, body: line(snapshotMissingText(view)) });
  const goals = goalRowsOf(view);
  if (goals === null) return card({ title: W.goalTitle, body: line(GOAL_DATE_WORDS.unread) });
  const work = workOf(m);
  const trouble = lanesTrouble(m);
  const here = goalsOfProject(view.data.goals, id).map((g) => goals.find((x) => x.id === g.id)).filter((g) => g !== undefined);
  if (here.length === 0) {
    const now = trouble === null ? m.lanes.now.filter((i) => !i.closed) : [];
    const lines = ui.lineList(now.slice(0, GOAL_TASKS_SHOWN).map((i) => itemLine(view, m, i, work, itemSays(m, i, work))));
    return card({ title: now.length > 0 ? "Now" : W.goalTitle, end: now.length > GOAL_TASKS_SHOWN ? link(hrefOf("project-roadmap", { id }), `All ${count(now.length)}`) : null, body: html`${line(changesOffered(view) ? W.goalNone : W.goalNoneViewer)}${lines}${changesOffered(view) ? start(newGoalHref(id), GOAL_DATE_WORDS.set, "plus") : null}` });
  }
  const rows = trouble === null ? roadRows({ ...view, query: { id, rows: "all" } }).rows : [];
  const openOf = (g) => { const row = rows.find((r) => r.g.id === g.id); return row === undefined ? [] : [...row.items.now, ...row.items.next, ...row.items.later].filter((i) => !i.closed); };
  const g = here.find((one) => openOf(one).length > 0) ?? here[0];
  const tasks = openOf(g);
  const { today } = view.data.goals;
  const ups = g.helps.map((up) => goals.find((x) => x.id === up)).filter((x) => x !== undefined);
  const helps = ups.length === 0 ? null : html`<p class="gh">Helps ${ups.map((x, i) => html`${i === 0 ? null : i === ups.length - 1 ? " and " : ", "}<a href="${hrefOf("goal", { id: x.id })}">${nameFor(view, x)}</a>`)}</p>`;
  const lines = ui.lineList(tasks.slice(0, GOAL_TASKS_SHOWN).map((i) => itemLine(view, m, i, work, itemSays(m, i, work))));
  const hidden = tasks.length - GOAL_TASKS_SHOWN, others = here.length - 1;
  const rest = [hidden > 0 ? `${count(hidden)} more` : null, others > 0 ? `${hidden > 0 ? "" : "And "}${plural(others, "other goal")}` : null].filter((w) => w !== null);
  return card({
    title: html`<a href="${hrefOf("goal", { id: g.id })}">${nameFor(view, g)}</a>`, sub: dayLine(g, today, { by: "by" }), end: changesOffered(view) ? link(`${hrefOf("goal", { id: g.id, form: "change" })}#p-wgp-form`, W.goalChange) : null,
    body: html`${operatorOf(view) && typeof g.why === "string" ? html`<p class="ask1__t">${g.why}</p>` : null}${helps}${lines ?? line(trouble === W.roadmapFirst ? W.goalWaits : trouble ?? W.goalIdle)}${rest.length === 0 ? null : more(others > 0 ? hrefOf("goals", { project: id }) : hrefOf("goal", { id: g.id }), rest.join(", and "))}`,
  });
}

/** What comes after Now on its roadmap, each with the goal it is for. */
export function overviewNext(view) {
  const m = roadmapModel(view);
  const id = idOf(view);
  const roadmap = hrefOf("project-roadmap", { id });
  const trouble = lanesTrouble(m);
  if (trouble !== null) return card({ title: W.nextTitle, end: trouble === W.roadmapNone ? null : link(roadmap, "Roadmap"), body: html`${line(trouble)}${trouble === W.roadmapNone && m.act ? start(`${roadmap}#p-wrm-keep`, W.roadmapStart, "flag") : null}` });
  const items = m.lanes.next.filter((i) => !i.closed);
  const work = workOf(m);
  const goals = goalRowsOf(view);
  const rows = goals === null ? [] : roadRows({ ...view, query: { id, rows: "all" } }).rows;
  const goalFor = (item) => rows.find((r) => r.items.next.some((i) => i.ref === item.ref))?.g ?? null;
  const says = (item) => { const g = goalFor(item); return goals === null ? itemSays(m, item, work) : g === null ? W.noGoal : operatorOf(view) ? nameFor(view, g) : "for a goal"; };
  const hidden = items.length - NEXT_SHOWN;
  return card({ title: W.nextTitle, end: link(roadmap, "Roadmap"), body: html`${ui.lineList(items.slice(0, NEXT_SHOWN).map((i) => itemLine(view, m, i, work, says(i)))) ?? line(W.nextNone)}${hidden > 0 ? more(roadmap, `${count(hidden)} more`) : null}` });
}

// ---- the view it opens with -----------------------------------------------------------------------------------------------------

/** The view the project opens with, where a person chose one in place of this page's own. */
export const overviewView = (view) => {
  const entry = projectViewEntry(view.data?.projectViews ?? null);
  return entry.id === PROJECT_VIEW_DEFAULT_ID ? null : projectViewCard(entry, view, { id: "wpv" });
};
/** What that view's page is given where it is one of its own (issue #1329), apart from the frame, which new numbers never load again. */
export const overviewNumbers = (view) => customViewNumbers(projectViewEntry(view.data?.projectViews ?? null), view);

// ---- how work runs ------------------------------------------------------------------------------------------------------------

/** How many automations are drawn; the rest are counted. */
export const CHAINS_SHOWN = 8;
const arrow = html`<i class="cr__a" aria-hidden="true">→</i>`;
const chainRow = (name, starts, boxes, steps = null) => html`<li><span class="cr__n"><b>${name}</b><small>${starts}</small></span><span class="cr__p">${boxes.map((b, i) => html`${i > 0 ? arrow : null}<span>${b}</span>`)}${steps === null ? null : html`<small class="cr__s">${ui.icon("skill", { size: "sm" })}${steps}</small>`}</span></li>`;

/** What a skill says of its steps, from the read its Skills tab makes; an agent's read has how many alone. */
function stepsOf(view, name) {
  const v = view.data?.projectSkills ?? null;
  const skill = Array.isArray(v?.rows) ? v.rows.find((r) => r?.skill?.name === name)?.skill ?? null : null;
  if (skill === null) return { n: null, words: v === null ? `what ${name} declares could not be read` : v.whole === true ? `${name} is in no repository or folder of it` : `where ${name} is has not been read yet` };
  const n = Array.isArray(skill.steps) ? skill.steps.length : Number.isSafeInteger(skill.stepCount) ? skill.stepCount : 0;
  if (n === 0) return { n, words: `${name} declares no steps: its runs show the phases pi names` };
  return { n, words: `${name} declares ${plural(n, "step")}${Array.isArray(skill.steps) ? `: ${skill.steps.map((s) => s.name).join(", ")}` : ""}` };
}

/** An automation's boxes: its skill, then what its own fields add. Nothing is drawn for a field that is not set. */
function chainOf(view, t) {
  const flow = typeof t.flow === "string" ? t.flow : null;
  const steps = flow === null ? null : stepsOf(view, flow);
  const first = t.type === "after_merge" && t.main?.proof === "checks" ? "the repository's own checks" : flow === null ? (typeof t.command === "string" || t.hasCommand === true ? "a command" : "the deployment's skill") : steps.n > 0 ? `${flow}: ${plural(steps.n, "step")}` : flow;
  const grant = t.mergeGrant !== null && typeof t.mergeGrant === "object" ? t.mergeGrant : null;
  const follow = agentOf(view) ? null : followUpSettingsOf(t, { deployment: null });
  const repairs = follow !== null && follow.none === undefined && follow.unset !== true;
  const review = grant?.review || (t.review && typeof t.review.flow === "string");
  const boxes = [first];
  if (grant !== null || review || repairs || t.mayMerge === true) {
    boxes.push("checks");
    if (review) boxes.push("review");
    boxes.push(["merges", "unknown"].includes(grantNow(grant, { kind: t.forge ?? t.runKind }).state) ? `its merge grant merges${grantPart(grant) === null ? "" : ` ${grantPart(grant)} changes`}, once its record allows it` : t.mayMerge === true ? "its agent may merge" : operatorOf(view) ? "you merge" : "a person merges");
  }
  return { boxes, steps: steps?.words ?? null };
}

/** How work runs here: each automation that starts work with its boxes and its skill's steps, then its council and its roadmap. */
function chainsWay(view) {
  const id = idOf(view);
  const s = view.data?.snapshot ?? null;
  const p = declaredOf(view);
  const way = (small, body) => ({ icon: "chain", title: `How work runs in ${id}`, small, body: html`${body}${line(link(hrefOf("project-skills", { id }), "The skills it uses"))}`, id: "how-work-runs" });
  if (s === null) return way("not known", line(snapshotMissingText(view)));
  const zoneOf = (t) => view.data?.scheduleZones?.[t.id]?.zone ?? null;
  const list = Array.isArray(s.triggers?.triggers) && !s.triggers.invalid && !s.triggers.unreadable ? s.triggers.triggers : null;
  const m = roadmapModel(view);
  const starts = startsOf(view);
  const keeper = (list ?? []).find((t) => t.index === starts?.roadmap) ?? null;
  const mine = (list ?? []).filter((t) => t !== keeper && starts?.here.includes(t.index)), wide = mine.filter((t) => starts.anywhere?.includes(t.index));
  const council = p?.council && councilOn(p.council);
  const road = m.settings !== null && m.settings.mode !== "off" && keeper !== null;
  const rows = mine.slice(0, CHAINS_SHOWN).map((t) => {
    const { boxes, steps } = chainOf(view, t);
    return chainRow(html`<a class="link" href="${hrefOf("trigger", { index: t.index })}">${triggerNameAt(view, t.index, `trigger ${t.index + 1}`)}</a>${t.off === true ? ", off" : null}`, startsHtml(t, zoneOf(t)), boxes, steps);
  });
  if (council) rows.push(chainRow(link(councilHref(id), `${id} council`), "a question pi parks", [`${p.council.members?.length ?? p.council.memberCount ?? "its"} models vote`, p.council.mode === "decide" ? "it settles what it may" : `${youOf(view)}, whatever they say`]));
  if (road) rows.push(chainRow(html`${link(hrefOf("project-roadmap", { id }), `${id} roadmap`)}${keeper.off === true ? ", off" : null}`, startsHtml(keeper, zoneOf(keeper)), [m.settings.mode === "advise" ? "proposes Now and Next" : "updates Now and Next", ...(m.settings.mode === "drive" ? ["starts the next item"] : [])]));
  const unread = starts === null ? line(list === null ? W.chainsUnread : W.unread) : null;
  const over = mine.length > CHAINS_SHOWN ? line(html`And ${mine.length - CHAINS_SHOWN} more, on ${link(hrefOf("automation"), "Automations")}.`) : null;
  if (rows.length === 0) return way(unread !== null ? "could not be read" : "nothing starts work yet", unread !== null ? unread : html`${line(W.chainsNone)}${changesOffered(view) ? start(hrefOf("trigger-add"), W.chainsStart, "plus") : null}`);
  return way(unread !== null ? "could not be read" : listed([mine.length > 0 ? plural(mine.length, "automation") : null, council ? "a council" : null, road ? "a roadmap" : null].filter((w) => w !== null)), html`${unread}<ul class="cr">${rows}</ul>${over}${wide.some((t) => typeof t.repository !== "string") ? line(W.chainsAny) : null}${wide.some((t) => typeof t.repository === "string") ? line(W.chainsComments) : null}${line(W.chainsFoot)}`);
}

// ---- what was delivered -------------------------------------------------------------------------------------------------------

/** What the project paid in the budget's window, against its share, with what a plan carried beside it. */
function paidHtml(view) {
  const s = own(view)?.spend ?? null;
  if (s === null) return line(W.unread);
  const words = spendWords(s);
  return html`${spendRow({ label: `Paid ${windowWords(s.window).toLowerCase()}`, spend: s, brief: true })}${[words.why === null ? words.held : `${words.held ?? "What is held for its runs is not known."} ${words.why}`, words.plans, words.credit].filter((w) => w !== null).map(line)}${s.shareMicros === null || s.shareMicros === undefined ? null : line(link(hrefOf("insights-budget-split"), "Budget split"))}`;
}

/** What became of its pull requests in 30 days, what it paid, and its goals that were completed or proven last, each with its day. */
export function overviewDelivered(view) {
  const got = view.data?.projectsDelivered ?? null;
  const id = idOf(view);
  const goals = goalRowsOf(view) ?? [];
  const at = (g) => g.steps?.proven?.at ?? g.steps?.completed?.at ?? 0;
  const over = goals.filter((g) => g.ended === undefined && isDone(g) && g.projects.includes(id)).sort((a, b) => at(b) - at(a)).slice(0, 2);
  const tail = html`${paidHtml(view)}${ui.lineList(over.map((g) => ({ mark: goalMark(stateOf(g), operatorOf(view)), title: nameFor(view, g), small: firstDown(dayLine(g, view.data.goals.today)), href: hrefOf("goal", { id: g.id }) })))}`;
  const end = link(hrefOf("outcomes", { days: String(DELIVERED_DAYS), project: id }), "Outcomes");
  const say = (words) => card({ title: W.deliveredTitle, sub: W.deliveredSub, end, body: html`${line(words)}${tail}` });
  if (got === null || got.state === "unread") return say(W.deliveredUnread);
  if (got.state === "off") return say(W.deliveredOff);
  if (got.state === "not-started") return say(W.deliveredWaits);
  const d = got.projects[id] ?? null;
  const part = got.partial || d?.partial === true;
  // Where the records begin inside these days, they are whole from there on: that is no "at least".
  const cut = Number.isFinite(got.cutFromMs) ? html`These begin at ${exactTimeHtml(got.cutFromMs)}: what ran before is in none of them.` : null;
  if (d === null || !(d.pullRequests > 0)) return say(html`${part ? "None in what was read. Some of what ran may be missing." : W.deliveredNone}${cut === null ? null : html` ${cut}`}`);
  // "At least 0" says nothing, so a part that counted none is not known.
  const floored = (n, short = part) => (short && n === 0 ? "not known" : `${short ? "at least " : ""}${count(n)}`);
  const each = d.costPerMergedMicros === null ? null : html`<span><b>${usd2(d.costPerMergedMicros)}</b> each${d.creditPerMergedMicros > 0 ? `, and ${creditOf(d.creditPerMergedMicros)}` : null}</span>`;
  const total = html`<p class="wk__tot"><span><b>${floored(d.merged ?? 0)}</b> merged</span>${each}<span><b>${d.reverted === null ? "not known" : floored(d.reverted, part || d.afterUnknown > 0)}</b> reverted</span></p>`;
  const doubt = d.costUnknown > 0 || d.costInDoubt > 0 ? "What some of them cost is not known, or may be more." : null;
  return card({ title: W.deliveredTitle, sub: W.deliveredSub, end, body: html`${total}${part ? line(W.deliveredPart) : null}${doubt === null ? null : line(doubt)}${cut === null ? null : line(cut)}${tail}` });
}

// ---- views --------------------------------------------------------------------------------------------------------------------

/** Which view the project opens with where that is not this page's own, each proposal that waits, and the way to a new one. */
function viewWays(view) {
  const id = idOf(view);
  const state = view.data?.projectViews ?? null;
  const act = changesOffered(view);
  const readable = state !== null && !state.unread && !state.wrong;
  const chosen = projectViewEntry(state);
  const opens = chosen.id === PROJECT_VIEW_DEFAULT_ID ? null : { icon: "eye", title: `Opens with ${viewName(chosen, view)}`, small: "the view on this page", href: hrefOf("project-views", { id, view: chosen.id }) };
  const proposals = Array.isArray(state?.proposals) ? state.proposals : [];
  const asked = proposals.length === 0 ? null : { icon: ui.mark("decide", { you: operatorOf(view) }), title: proposals.length === 1 ? "A view waits to be adopted" : `${count(proposals.length)} views wait to be adopted`, small: viewName(proposals[0], view), href: hrefOf("project-views", { id, proposal: proposals[0].key }) };
  if (!act || !readable) return [opens, asked];
  const href = `${hrefOf("project-views", { id, form: VIEW_FORM_FIRST })}#p-wvc-form`;
  // Where no Assistant is switched on, nothing on this page would take the words with it, as on Automations.
  if ((listedResidentsOf(view)?.fleetChat ?? null) === null) return [opens, asked, { icon: "plus", title: W.viewsNew, small: "a board, a table or counts", href }];
  const ask = html`<a class="btn btn--sm btn--ghost" href="${hrefOf("chat")}" data-chat-say="${`Propose a view of the project ${id}: `}">${W.viewsAsk}</a>`;
  return [opens, asked, { icon: "plus", title: W.viewsNew, small: "or let pi draw one", body: html`${line(W.viewsNote)}<div class="tk__acts">${ui.btn({ href, kind: ["sm"], icon: "plus", label: W.viewsNew })}${ask}</div>`, id: "new-view" }];
}

// ---- health -------------------------------------------------------------------------------------------------------------------

/** Why a repair would not have started, after "nothing was started". */
const REPAIR_WORDS = Object.freeze({
  "no-trigger": "no automation would take it", "being-worked": "it was being worked already", "open-pull-request": "a pull request for it was open",
  "day-cap": "the project's day cap was reached", unread: "one of the checks could not be made",
});
const issueWords = (t) => t.issues.filter((i) => i.number !== null && i.state !== null).map((i) => `filed as ${shortRef(`${String(i.repo).replace(/^[a-z]+:/, "")}#${i.number}`)}${i.state === "closed" ? ", closed" : i.state === "opening" ? ", being opened" : ", open"}`);

function targetLi(t, now) {
  const tone = t.state === "off" ? "attention" : t.state === "met" ? "ok" : "idle";
  // A value that is not known now is no title: the last one is said under it, with its time. A probe's name keeps its own letters.
  const said = healthTitle(t.state === "unknown" ? { ...t, value: null } : t);
  const title = `${t.measure === "probe" ? said : `${said.charAt(0).toUpperCase()}${said.slice(1)}`}${t.state === "unknown" ? ": not known now" : ""}`;
  const small = joined([
    `target: ${healthBound(t)}`,
    t.state === "off" ? (t.offSince === null ? "off, since when is not known" : html`off since ${clockHtml(t.offSince, now)}`) : null,
    t.state === "unknown" ? html`${healthUnknownWords(t)}${t.unknown?.since === null || t.unknown === null ? null : html`, since ${clockHtml(t.unknown.since, now)}`}` : null,
    t.state === "unknown" && t.offSince !== null ? html`it was off since ${clockHtml(t.offSince, now)}` : null,
    ...issueWords(t),
    t.state !== "unknown" && t.at !== null ? html`checked ${timeHtml(t.at, now)}` : t.valueAt !== null && t.state === "unknown" ? html`${t.value === null ? "last measured" : `last ${healthAmount(t, t.value)},`} ${timeHtml(t.valueAt, now)}` : null,
  ]);
  return html`<li class="tone-${tone}"><span class="dot"></span><span><b>${title}</b><small>${small}</small></span></li>`;
}

/** What a repair would have started: the last ten starts of a person beside what the record said, and the last verdicts. */
function repairHtml(view, r) {
  if (r === null) return null;
  const issue = (ref) => (ref === null ? "an issue" : shortRef(ref.replace(/^[a-z]+:/, "")));
  const compared = r.compared.map((c) => row(ui.mark(c.same ? "ready" : "fix"), c.same ? "It would have started the same" : "It would not have started the same", html`${c.started === null ? null : html`${issue(c.started)}, `}${c.jobId === null ? null : html`${runLink(c.jobId, { pulse: true })}, `}${c.at === null ? "when is not known" : timeHtml(c.at, view.now)}`));
  const verdicts = r.verdicts.slice(0, 3).map((v) => line(html`${v.would ? html`${v.trigger === null ? "An automation" : triggerNameAt(view, v.trigger, `trigger ${v.trigger + 1}`)} would have started ${issue(v.issue)}` : html`Nothing would have started ${issue(v.issue)}: ${REPAIR_WORDS[v.reason] ?? REPAIR_WORDS.unread}`}${v.at === null ? "." : html`, ${timeHtml(v.at, view.now)}.`}`));
  const sub = r.count === 0 ? "none compared yet" : `${r.matched} of ${r.count} the same`;
  return html`${foldHtml("What a repair would have started", html`${compared.length === 0 ? line("A start by a person on one of these issues is compared with what the record said before it. None has been yet.") : html`<ul class="htl">${compared}</ul>`}${verdicts}`, { sub })}${line(W.repairNever)}`;
}

const HEALTH_ID = "its-health";
const targetsOf = (view) => { const got = view.data?.healthByProject ?? null; return got?.state === "read" ? got.projects[idOf(view)]?.targets ?? [] : []; };

/** Each target against its bound, off ones first, and what a repair would have started. */
function healthWay(view) {
  const got = view.data?.healthByProject ?? null;
  const at = hrefOf("project-health", { id: idOf(view) });
  const way = (icon, small, body) => ({ icon, title: "Health", small, body, id: HEALTH_ID });
  if (got === null || got.state !== "read") return way(markHtml("failed"), "could not be read", line(W.healthUnread));
  const p = got.projects[idOf(view)] ?? null;
  const targets = targetsOf(view);
  if (targets.length === 0) return way("shield", "no targets yet", html`${line(W.healthNone)}${changesOffered(view) ? start(at, W.healthStart, "plus") : null}${repairHtml(view, p?.repair ?? null)}`);
  const order = { off: 0, unknown: 1, met: 2 };
  const sorted = [...targets].sort((a, b) => order[a.state] - order[b.state]);
  const off = targets.filter((t) => t.state === "off").length, unknown = targets.filter((t) => t.state === "unknown").length;
  const small = off > 0 ? `${count(off)} of ${plural(targets.length, "target")} ${off === 1 ? "is" : "are"} off` : unknown > 0 ? `${count(unknown)} of ${plural(targets.length, "target")} not known now` : targets.length === 1 ? "its target is met" : `all ${count(targets.length)} targets are met`;
  const every = p.everyMinutes === null ? null : line(`Measured without a model, every ${plural(p.everyMinutes, "minute")}.`);
  return way(off > 0 ? ui.mark("fix") : unknown > 0 ? "clock" : ui.mark("ready"), small, html`<ul class="htl">${sorted.map((t) => targetLi(t, view.now))}</ul>${every}${repairHtml(view, p.repair)}<div class="tk__acts">${ui.btn({ href: at, kind: ["sm", "ghost"], icon: "config", label: "Targets" })}</div>`);
}

// ---- what it knows ------------------------------------------------------------------------------------------------------------

/** How many answers stand, how many wait to be looked at again, and the first note pi proposes, to settle here. */
function knowsWay(view) {
  const id = idOf(view);
  const k = view.data?.projectKnowledge ?? null;
  const title = `What ${id} knows`;
  const rules = hrefOf("project-knowledge", { id });
  if (k === null || k.state !== "read") return { icon: "info", title, small: "could not be read", href: rules };
  const op = operatorOf(view);
  const act = changesOffered(view);
  const stand = k.answers === null ? "how many answers stand is not known" : k.answers === 0 ? "nothing kept yet" : plural(k.answers, "answer");
  const again = k.reconfirm === null ? "whether one is to look at again is not known" : k.reconfirm > 0 ? `${count(k.reconfirm)} to look at again` : null;
  const first = op && Array.isArray(k.proposals) ? k.proposals[0] ?? null : null;
  if (first === null) return { icon: "info", title, small: k.notes === null ? "whether a note waits is not known" : k.notes > 0 ? `${plural(k.notes, "note")} ${k.notes === 1 ? "waits" : "wait"} for ${youOf(view)}` : again === null || k.answers === 0 ? stand : k.reconfirm === null ? `${stand}, ${again}` : again, href: rules };
  const others = k.notes > 1 ? `${plural(k.notes - 1, "more note")} ${k.notes === 2 ? "waits" : "wait"}. ` : "";
  return { icon: ui.mark("decide", { you: op }), title, small: k.notes > 1 ? `pi proposes ${count(k.notes)} notes` : "pi proposes a note", id: "what-it-knows", body: html`${noteHtml(view, first, act)}${line(html`${others}${stand === "nothing kept yet" ? null : `${firstUp(stand)}${again === null ? "" : `, ${again}`}. `}${link(rules, "All it knows")}`)}` };
}

/** A note a model proposed, whole, with the press that makes it an answer; its words are a model's, so an operator's alone. */
function noteHtml(view, n, act) {
  const id = idOf(view);
  const sources = n.sources.map((s) => s.path).filter((path) => path !== null);
  const from = joined([n.runId === null ? null : html`from ${originHtml(n.runId)}`, n.at === null ? null : timeHtml(n.at, view.now)], ", ");
  const whole = n.id !== null && n.title !== null && n.text !== null;
  const acts = !act || !whole ? null : html`<div class="tk__acts">${ui.actForm({ action: "knowledge-adopt", hidden: [["project", id], ["id", n.id]], label: "Adopt", kind: ["sm", "primary"], icon: "done" })}${ui.btn({ href: knowledgeFormHref(id, "note", n.id), kind: ["sm"], label: "Edit, then adopt" })}${ui.actForm({ action: "knowledge-dismiss", hidden: [["project", id], ["id", n.id]], label: "Dismiss", kind: ["sm", "ghost"] })}</div>`;
  return html`<div class="kn"><span class="kn__h"><span class="wf-pi wf-pi--sm" aria-label="pi">pi</span><b>${n.title ?? "A note"}</b><small>${from}</small></span><p>${n.text ?? "Its words could not be read."}</p>${sources.length === 0 ? null : html`<span class="kn__s">Source: ${sources.map((path, i) => html`${i > 0 ? ", " : null}<code class="wf-mono">${path}</code>`)}</span>`}${acts}</div>`;
}

// ---- its council --------------------------------------------------------------------------------------------------------------

/** Its mode and record, what it may decide, what today's came to and whose notes it reads. */
function councilWay(view) {
  const id = idOf(view);
  const p = declaredOf(view);
  const at = hrefOf("project-council", { id: idOf(view) });
  const way = (small, body) => ({ icon: "fleet", title: "Council", small, body, id: "its-council" });
  if (view.data?.snapshot === null || view.data?.snapshot === undefined || p === null) return way("not known", line(W.unread));
  const c = p.council ?? null;
  if (c === null) return way("none", html`${line(operatorOf(view) ? W.councilNone : W.councilNoneViewer)}${changesOffered(view) ? start(at, W.councilStart, "fleet") : null}`);
  const t = view.data.councilTallies?.[id] ?? null;
  const on = councilOn(c);
  const ratio = on && t !== null && t.would > 0 ? `${count(t.agreed)} of ${count(t.would)}` : null;
  const record = !on ? null : t === null ? "its record could not be read" : ratio === null ? "nothing it would have settled yet" : `${ratio}${c.mode === "shadow" ? " toward its bar" : " as you chose"}`;
  const may = [...(c.mandate?.classes ?? []), ...(c.mandate?.gates ?? [])];
  const today = t?.today ?? null;
  const day = today === null || today.councils === null ? "not known" : today.councils === 0 ? "none" : `${count(today.settled)} ${c.mode === "decide" ? "settled" : "it would have settled"}, ${count(today.split)} it split on, of ${count(today.councils)}`;
  const notes = c.hasNotes === true || (typeof c.notes === "string" && c.notes !== "");
  const mode = councilModeText(c, view.data.councilStands);
  return way([firstDown(mode), ratio].filter((w) => w !== null).join(", "), html`${props([
    ["Mode", joined([mode, record], ": ")],
    ["May decide", may.length === 0 ? "nothing: every request is yours" : may.map(councilKindNamed).join(", ")],
    on ? ["Today", day] : null,
    ["Decision notes", notes ? "written by a person" : "none"],
  ])}<div class="tk__acts">${ui.btn({ href: councilHref(id), kind: ["sm", "ghost"], label: "Its councils" })}${ui.btn({ href: at, kind: ["sm", "ghost"], icon: "config", label: "Settings" })}</div>`);
}

// ---- the rest of it -----------------------------------------------------------------------------------------------------------

/** What the project's own page has besides, a line each with its value now. */
export function overviewRest(view) {
  const id = idOf(view);
  const week = { icon: "pie", title: W.weekTitle, small: `${W.weekSay}; ${lastWeekText(view.data?.lastWeek)}`, href: `${hrefOf("outcomes", { of: id })}#p-woc-week` };
  return card({ title: `The rest of ${id}`, body: html`${ui.ways([chainsWay(view), mainWay(view, declaredOf(view)?.members ?? [], id), healthWay(view), councilWay(view), knowsWay(view), week, ...viewWays(view)])}${projectViewsSaid(view.data?.projectViews ?? null)}${(view.data?.projectKnowledge?.unreadable ?? 0) > 0 ? line(PROJECT_KNOWLEDGE_WORDS.unreadable(view.data.projectKnowledge.unreadable)) : null}` });
}

/** The page's panels in the card's order, and how they stand. */
export const PROJECT_HOME_PANELS = Object.freeze([
  ["p-wprc-off", overviewOff], ["p-wprc-you", overviewYou], ["p-wprc-goal", overviewGoal], ["p-wprc-view", overviewView], ["p-wprc-numbers", overviewNumbers], ["p-wprc-works", overviewWorks],
  ["p-wprc-next", overviewNext], ["p-wprc-done", overviewDelivered], ["p-wprc-rest", overviewRest],
]);
const pair = (a, b) => Object.freeze({ cls: "wf-cols wf-cols--even", slotAfter: true, items: Object.freeze([a, b].map((id) => Object.freeze({ cls: "wf-stack", items: Object.freeze([id]) }))) });
export const PROJECT_HOME_LAYOUT = Object.freeze(["p-wprc-off", pair("p-wprc-you", "p-wprc-goal"), "p-wprc-view", "p-wprc-numbers", "p-wprc-works", pair("p-wprc-next", "p-wprc-done"), "p-wprc-rest"]);
