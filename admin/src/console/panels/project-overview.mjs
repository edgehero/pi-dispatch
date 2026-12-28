/**
 * A project's Overview as the WorkProject card draws it (issue #1363, `/projects/<id>`): its goal, its board in short, how work runs in
 * it, what it delivered, its views; what waits for a person, its health, what it knows, its council, its recent runs, what it spent and
 * its settings in short. `?view=<id>` draws one of the project's own views alone and `?proposal=<key>` one that waits to be adopted, so a
 * page draws one view at a time however many there are.
 *
 * NO SECOND READER. The board is `shortBoardOf`'s, the goal `goal-part.mjs`'s, a view `project-view-draw.mjs`'s, health #1316's, knowledge
 * #1317's, the council's record the count its own page reads, what was delivered #1308's (`project-pages-load.mjs`). Each is read apart:
 * one that failed says so in its own panel and the rest stands.
 *
 * WHO SEES WHAT. A viewer and an agent read references, lanes, statuses, numbers and closed words. A goal's name, a task's title, a view's
 * title, a skill's own words for its steps and a note that waits are a person's, a stranger's or a model's: an operator reads them. Forms
 * are drawn for an operator on a console that takes changes.
 */
import { councilOn } from "@edgehero/pi-dispatch/council-settings";
import { PROJECT_VIEW_DEFAULT_ID } from "@edgehero/pi-dispatch/project-view";
import { DELIVERED_DAYS } from "../../project-outcomes.mjs";
import { usd2 } from "../../panel.mjs";
import { creditOf } from "./spend-parts.mjs";
import { projectStartsOf } from "../../skills-view.mjs";
import { OUTCOME_KEY_WORDS, listed, shortRef } from "../../words.mjs";
import { localShort } from "@edgehero/pi-dispatch/local-item";
import { hrefOf } from "../addresses.mjs";
import { councilHref, councilModeText } from "../council-part.mjs";
import { councilKindNamed } from "../../council-words.mjs";
import { followUpSettingsOf } from "../../follow-up-view.mjs";
import { goalDays, goalLinkTo, GOAL_DATE_WORDS, missingWords, newGoalHref, slackWords } from "../goal-part.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { foldHtml, itemMark, itemWordOf } from "../needs-you.mjs";
import { madeText, projectViewCard, projectViewsSaid, shapeText, viewName } from "../project-view-draw.mjs";
import { customViewNumbers } from "../project-view-custom-draw.mjs";
import { VIEW_FORM_FIRST } from "../project-view-form.mjs";
import { projectViewEntry } from "../project-view-page.mjs";
import { ROADMAP_DONE_DAYS, WITH_COUNCIL } from "../roadmap-status.mjs";
import { shortBoardOf } from "../task-board.mjs";
import { startsHtml } from "./automation.mjs";
import { changesOffered, clockHtml, count, durText, exactTimeHtml, outcomeParts, plural, runLink, snapshotMissingText, timeHtml, triggerNameAt, waitHtml } from "./common.mjs";
import { decisionsOpenOf, decisionsUnreadOf } from "./goal-decisions.mjs";
import { askItemOf, needsItemsOf, needsOf, pageMarks, projectsByJob, runMark, slotOf } from "./overview.mjs";
import { card, forPersons, withItsCouncil, healthAmount, healthBound, healthTitle, healthUnknownWords, line, membersShort, NEXT_TRY, operatorOf, projectTag, spendRow, spendWords, windowWords, youOf } from "./project-list-parts.mjs";
import { knowledgeFormHref, originHtml, PROJECT_KNOWLEDGE_WORDS } from "./project-knowledge.mjs";
import { mainCard, mainWaits } from "./main-check.mjs";
import { listedResidentsOf } from "./residents.mjs";
import { OUTCOME_STATES } from "./outcome-parts.mjs";
import { lastWeekText } from "./week.mjs";
import { overviewProgress } from "./project-progress.mjs";
import { goalOf } from "./roadmap-tab.mjs";
import { roadmapModel } from "./roadmap.mjs";
import { projectBoard, titleOf } from "./tasks.mjs";
import { grantNow, grantPart } from "./automation-merging.mjs";

/** The page's own words, for the ledger, the docs and the tests. */
export const PROJECT_OVERVIEW_WORDS = Object.freeze({
  goalTitle: "Goal",
  roadmapNone: "No roadmap yet: it keeps what is Now, Next and Later here, and the way to the goal.",
  roadmapStart: "Start its roadmap",
  roadmapUnread: `Its roadmap could not be read, so what is Now and Next is not known. ${NEXT_TRY}`,
  roadmapFirst: "Its roadmap has had no update yet, so what is Now and Next is not known.",
  steers: "What its roadmap steers by",
  steersViewer: "A person wrote what its roadmap steers by; an operator reads it.",
  decisionsUnread: "Whether its goal waits for a decision could not be read.",
  chainsNone: "Nothing starts work here yet.",
  chainsStart: "New automation",
  chainsUnread: "The triggers file could not be read, so what starts work here is not known.",
  chainsAny: "An automation that names no repository starts work in any repository its forge sends events from, so it stands here too.",
  chainsFoot: "The boxes are each automation's own fields.",
  deliveredTitle: `Delivered, last ${DELIVERED_DAYS} days`,
  deliveredUnread: `What became of its pull requests could not be read. ${NEXT_TRY}`,
  deliveredOff: OUTCOME_STATES.off[2],
  deliveredWaits: OUTCOME_STATES["not-started"][2],
  deliveredNone: "No pull request of its runs in that time.",
  deliveredPart: "Some of what ran may be missing, so each number is at least that much.",
  forTitle: "What last week was for",
  forMore: "The week",
  viewsTitle: "Views",
  viewsNew: "New view",
  viewsAsk: "ask pi to propose one",
  viewsNote: "A view is a board, a table, a matrix or counts of what this project already has.",
  youNone: "Nothing here waits for a person.",
  youUnread: `What waits for a person could not be read, so nothing here says that nothing does. ${NEXT_TRY}`,
  healthNone: "No health targets. A target says what must stay true, such as a green main branch, and is measured without a model.",
  healthStart: "Set a target",
  healthUnread: `Its health could not be read, so nothing here says it is well. ${NEXT_TRY}`,
  repairNever: "Repairs are recorded and none is started.",
  knowledgeUnread: `What it knows could not be read. ${NEXT_TRY}`,
  knowledgeNone: "No standing answer yet. An answer you keep is read by every later job here, so pi does not ask it again.",
  knowledgeStart: "Keep an answer",
  councilNone: "No council. A few models can look at what pi asks here first, and you still decide.",
  councilNoneViewer: "No council. A few models can look at what pi asks here first, and a person still decides.",
  councilStart: "Set up a council",
  heldUnread: "What is held for its runs is not known.",
  runsFoot: "Council runs and roadmap updates are among them.",
  runsNone: "No run of it is kept.",
  runsPart: "None in what was read, and the run history was not read whole.",
  settingsPart: `What its runs load, its secrets and its limits could not be read. ${NEXT_TRY}`,
  settingsTitle: "Settings in short",
  unread: `The project's own numbers could not be read. ${NEXT_TRY}`,
});
const W = PROJECT_OVERVIEW_WORDS;

const idOf = (view) => view?.query?.id ?? null;
const own = (view) => (view?.data?.projectView?.state === "ready" ? view.data.projectView : null);
const agentOf = (view) => view?.role === "agent";
const declaredOf = (view) => (Array.isArray(view?.data?.snapshot?.projects?.projects) ? view.data.snapshot.projects.projects.find((p) => p?.id === idOf(view)) ?? null : null);
/** Which automations start work here, and which one keeps its roadmap (`projectStartsOf`): the load's, else read from the page's own snapshot. */
const startsOf = (view) => (view?.data?.projectStarts !== undefined ? view.data.projectStarts : projectStartsOf(view?.data?.snapshot ?? null, idOf(view)));
const settingsAt = (view, panel) => `${hrefOf("project", { id: idOf(view) })}#${panel}`;
const link = (href, words) => html`<a class="link" href="${href}">${words}</a>`;
const goalLine = (icon, body) => html`<p class="wf-goal">${ui.icon(icon, { size: "sm" })}<span>${body}</span></p>`;
const start = (href, label, icon = null) => html`<div class="tk__acts">${ui.btn({ href, kind: ["sm"], icon, label })}</div>`;
const props = (rows) => html`<dl class="wf-props">${rows.filter(Boolean).map(([k, v]) => html`<div><dt>${k}</dt><dd><span>${v}</span></dd></div>`)}</dl>`;
const row = (mark, title, small) => html`<li>${mark}<span><b>${title}</b>${small === null ? null : html`<small>${small}</small>`}</span></li>`;
const joined = (parts, between = " · ") => parts.filter((p) => p !== null && p !== undefined && p !== "").map((p, i) => html`${i > 0 ? between : null}${p}`);

// ---- the head -----------------------------------------------------------------------------------------------------------------

/** Its name, or its id where it has none; a name is the project file's, which every role reads in the sidebar. */
export const projectHomeTitle = (view) => own(view)?.project?.name || declaredOf(view)?.name || idOf(view) || "Project";
/** Whether anything read says there is such a project: with neither the projects file nor the project's own read, the page answers 503. */
export const projectHomeKnown = (view) => declaredOf(view) !== null || own(view) !== null || view?.data?.projectView?.state === "ready";

/** Under the project's name: its tag, where its work is, how many tasks are open and what this week cost. */
export function projectHomeHeadline(view) {
  const s = view?.data?.snapshot ?? null;
  const p = declaredOf(view);
  const spend = own(view)?.spend ?? null;
  const { used, share, paid } = spendWords(spend);
  const board = s === null ? null : shortBoardOf(s, idOf(view), view.now);
  return html`${projectTag(idOf(view), s)} ${joined([p === null ? null : membersShort(p.members), board === null ? null : `${board.read === "partial" ? "at least " : ""}${plural(board.flight, "task")}`, used === null ? null : `${paid}${share === null ? "" : ` of ${usd2(share)}`} ${windowWords(spend.window).toLowerCase()}`])}`;
}

export function projectHomeEnd(view) {
  return changesOffered(view) ? html`<div class="wf-head__end">${ui.btn({ href: hrefOf("task-new", { project: idOf(view) }), kind: ["primary"], icon: "plus", label: "New task" })}</div>` : null;
}

// ---- the goal -----------------------------------------------------------------------------------------------------------------

/** What an item of Now has to say beside its reference: whom it waits for or that it is with its council, what blocks it, or its open pull request. */
function itemWords(view, m, item) {
  const waits = forPersons(item.status) ? `waits for ${youOf(view)}` : withItsCouncil(item.status) ? WITH_COUNCIL : null;
  const blocked = item.blockers.length > 0 ? `blocked by ${item.blockers.slice(0, 2).map(m.short).join(", ")}${item.blockers.length > 2 ? " and more" : ""}` : null;
  const said = [waits, blocked, item.pull ? "its pull request is open" : null, item.closed ? "closed on the forge" : null, item.pinned !== null ? `pinned by ${youOf(view)}` : null].filter((w) => w !== null);
  return html`<span class="code" title="${item.ref}">${m.short(item.ref)}</span>${said.length === 0 ? null : ` (${said.join(", ")})`}`;
}
const laneLine = (view, m, lane, max) => {
  const items = m.lanes[lane];
  if (items.length === 0) return lane === "now" ? "nothing is being worked" : "nothing planned";
  return html`${joined(items.slice(0, max).map((i) => itemWords(view, m, i)), ", ")}${items.length > max ? ` and ${items.length - max} more` : null}`;
};

/** `p-wp-goal`: its goal with the day, the slack and the path, the decisions it waits for, Now and Next, and the way to its own page. */
export const overviewGoal = (view) => {
  const m = roadmapModel(view);
  const id = idOf(view);
  if (m.s === null) return card({ title: W.goalTitle, body: line(snapshotMissingText(view)) });
  if (m.project === null) return card({ title: W.goalTitle, body: line(W.unread) });
  const roadmap = hrefOf("project-roadmap", { id });
  const on = m.settings !== null && m.settings.mode !== "off";
  const got = goalOf(view);
  const parts = [];
  if (got === null) parts.push(line(!Array.isArray(view.data.goals?.goals) ? GOAL_DATE_WORDS.unread : GOAL_DATE_WORDS.none));
  else {
    const g = got.goal;
    parts.push(html`<p class="wf-q">${m.operator && g.name !== null ? g.name : "Its goal"}, ${goalDays(g, m.now)}</p>`);
    const open = ["now", "next", "later"].reduce((n, lane) => n + m.lanes[lane].filter((i) => !i.closed).length, 0);
    const done = m.done.length + m.closed.length;
    if (on && m.roadmap !== null && done + open > 0) {
      parts.push(html`<div class="tk__prog"><svg class="pbar tone-ok" height="8" role="img" aria-label="${`${done} of ${done + open} on the roadmap closed`}"><rect class="pbar__bed" width="100%" height="8" rx="4.0"/>${done === 0 ? null : html`<rect class="pbar__fill" width="${ui.svgNum((done / (done + open)) * 100, 0, 100)}%" height="8" rx="4.0"/>`}</svg><small>${done} of ${done + open} closed in ${ROADMAP_DONE_DAYS} days</small></div>`);
    }
    const slack = slackWords(g);
    const { path } = g.got;
    const named = path.slice(0, 4).map((r) => `${got.short(r.ref)}${got.waits.has(r.ref) ? ` (waits for ${youOf(view)})` : got.council.has(r.ref) ? ` (${WITH_COUNCIL})` : ""}`);
    const way = path.length === 0 ? null : ` On its path: ${named.length === 1 ? named[0] : `${named.slice(0, -1).join(", ")}, then ${named.at(-1)}`}${path.length > named.length ? ` and ${path.length - named.length} more` : ""}.`;
    parts.push(goalLine("flag", html`<b>${slack.charAt(0).toUpperCase()}${slack.slice(1)}.</b>${way}`));
    // A roadmap that is on and has had no update yet is said once, below, and not as one that is not kept.
    const first = on && !m.unreadable && m.roadmap === null;
    parts.push(...missingWords(first ? { ...g, got: { ...g.got, projects: g.got.projects.filter((p) => p.id !== id) } } : g, got.short).map(line));
    if (g.projects.length > 1) parts.push(line(`Work in ${g.projects.filter((p) => p !== id).join(", ")} is for it too.`));
  }
  const waits = decisionsOpenOf(view, id);
  if (decisionsUnreadOf(view, id)) parts.push(line(W.decisionsUnread));
  else if (waits > 0) parts.push(goalLine("flag", link(`${roadmap}#p-wrm-decisions`, `Its goal waits for ${plural(waits, "decision")}`)));
  if (!on) parts.push(line(W.roadmapNone), m.act ? start(`${roadmap}#p-wrm-keep`, W.roadmapStart, "flag") : null);
  else if (m.unreadable) parts.push(line(W.roadmapUnread));
  else if (m.roadmap === null) parts.push(line(W.roadmapFirst));
  else {
    const limit = Number.isSafeInteger(m.settings.nowLimit) ? `, ${m.lanes.now.length} of ${m.settings.nowLimit}` : "";
    parts.push(goalLine("layers", html`<b>Now${limit}:</b> ${laneLine(view, m, "now", 6)}. <b>Next:</b> ${laneLine(view, m, "next", 3)}.`));
  }
  if (on && typeof m.settings.goals === "string" && m.settings.goals.trim() !== "") {
    const change = m.act ? line(link(`${roadmap}#p-wrm-goal`, "Change these words on its roadmap")) : null;
    parts.push(m.operator ? foldHtml(W.steers, html`${m.settings.goals.split("\n").filter((l) => l.trim() !== "").map((l) => html`<p class="gps__goal">${l}</p>`)}${change}`) : line(W.steersViewer));
  }
  if (got !== null) parts.push(line(html`${goalLinkTo(got.goal, GOAL_DATE_WORDS.change)}${got.more > 0 ? html`. It has ${plural(got.more, "more goal")}: <a class="link" href="${hrefOf("goals", { project: id })}">all its goals</a>` : null}`));
  else if (m.act) parts.push(start(newGoalHref(id), GOAL_DATE_WORDS.set, "flag"));
  return card({ title: W.goalTitle, end: link(roadmap, "Roadmap"), body: html`${parts}` });
};

// ---- the board ----------------------------------------------------------------------------------------------------------------

/** `p-wp-board`: the project's work by lane, or the view the project chose to open with in its place. */
export const overviewBoard = (view) => {
  const entry = projectViewEntry(view.data?.projectViews ?? null);
  return entry.id === PROJECT_VIEW_DEFAULT_ID ? projectBoard(view) : projectViewCard(entry, view, { id: "wpv" });
};
/** `p-wp-numbers`: what that view's page is given where it is one of its own (issue #1329), apart from the frame, which new numbers never load again. */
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

/** `p-wp-chains`: each automation that starts work here with its boxes and its skill's steps, then its council and its roadmap. */
export const overviewChains = (view) => {
  const id = idOf(view);
  const s = view.data?.snapshot ?? null;
  const p = declaredOf(view);
  const title = `How work runs in ${id}`;
  const end = link(hrefOf("project-skills", { id }), "Skills");
  if (s === null) return card({ title, end, body: line(snapshotMissingText(view)) });
  const zoneOf = (t) => view.data?.scheduleZones?.[t.id]?.zone ?? null;
  const list = Array.isArray(s.triggers?.triggers) && !s.triggers.invalid && !s.triggers.unreadable ? s.triggers.triggers : null;
  const m = roadmapModel(view);
  const starts = startsOf(view);
  const keeper = (list ?? []).find((t) => t.index === starts?.roadmap) ?? null;
  const mine = (list ?? []).filter((t) => t !== keeper && starts?.here.includes(t.index));
  const rows = mine.slice(0, CHAINS_SHOWN).map((t) => {
    const { boxes, steps } = chainOf(view, t);
    return chainRow(html`<a class="link" href="${hrefOf("trigger", { index: t.index })}">${triggerNameAt(view, t.index, `trigger ${t.index + 1}`)}</a>${t.off === true ? ", off" : null}`, startsHtml(t, zoneOf(t)), boxes, steps);
  });
  if (p?.council && councilOn(p.council)) rows.push(chainRow(link(councilHref(id), `${id} council`), "a question pi parks", [`${p.council.members?.length ?? p.council.memberCount ?? "its"} models vote`, p.council.mode === "decide" ? "it settles what it may" : `${youOf(view)}, whatever they say`]));
  if (m.settings !== null && m.settings.mode !== "off" && keeper !== null) rows.push(chainRow(html`${link(hrefOf("project-roadmap", { id }), `${id} roadmap`)}${keeper.off === true ? ", off" : null}`, startsHtml(keeper, zoneOf(keeper)), [m.settings.mode === "advise" ? "proposes Now and Next" : "updates Now and Next", ...(m.settings.mode === "drive" ? ["starts the next item"] : [])]));
  const unread = starts === null ? line(list === null ? W.chainsUnread : W.unread) : null;
  const more = mine.length > CHAINS_SHOWN ? line(html`And ${mine.length - CHAINS_SHOWN} more, on ${link(hrefOf("automation"), "Automations")}.`) : null;
  if (rows.length === 0) return card({ title, end, body: unread !== null ? unread : html`${line(W.chainsNone)}${changesOffered(view) ? start(hrefOf("trigger-add"), W.chainsStart, "plus") : null}` });
  return card({ title, end, body: html`${unread}<ul class="cr">${rows}</ul>${more}${mine.some((t) => starts.anywhere?.includes(t.index)) ? line(W.chainsAny) : null}${line(W.chainsFoot)}` });
};

// ---- what was delivered -------------------------------------------------------------------------------------------------------

const stat = (label, value, small = null) => html`<div class="wf-stat"><span>${label}</span><b>${value}</b>${small === null ? null : html`<small>${small}</small>`}</div>`;

/** `p-wp-delivered`: what became of its pull requests, from the outcomes report. */
export const overviewDelivered = (view) => {
  const got = view.data?.projectsDelivered ?? null;
  const tile = html`<div class="stts stts--2"><article class="stt">${ui.mark()}<div><b>${W.forTitle}</b><p>${lastWeekText(view.data?.lastWeek)} ${link(`${hrefOf("outcomes", { of: idOf(view) })}#p-wo-week`, W.forMore)}</p></div></article></div>`;
  const end = html`<a class="link" href="${hrefOf("outcomes", { days: String(DELIVERED_DAYS), project: idOf(view) })}">Outcomes</a>`;
  const say = (words) => card({ title: W.deliveredTitle, end, body: html`${line(words)}${tile}` });
  if (got === null || got.state === "unread") return say(W.deliveredUnread);
  if (got.state === "off") return say(W.deliveredOff);
  if (got.state === "not-started") return say(W.deliveredWaits);
  const d = got.projects[idOf(view)] ?? null;
  const part = got.partial || d?.partial === true;
  // Where the records begin inside these days, they are whole from there on: that is no "at least".
  const cut = Number.isFinite(got.cutFromMs) ? html`These begin at ${exactTimeHtml(got.cutFromMs)}: what ran before is in none of them.` : null;
  if (d === null || !(d.pullRequests > 0)) return say(html`${part ? "None in what was read. Some of what ran may be missing." : W.deliveredNone}${cut === null ? null : html` ${cut}`}`);
  const least = part ? "at least " : "";
  const not = "not known";
  // "At least 0" says nothing, so a part that counted none is not known.
  const floored = (n, short = part) => (short && n === 0 ? not : `${short ? "at least " : ""}${count(n)}`);
  const stats = [
    stat("Merged", floored(d.merged ?? 0), `of ${least}${plural(d.pullRequests, "pull request")}`),
    stat("First pass", d.firstPassShare === null ? not : `${Math.round(d.firstPassShare * 100)}%`, "merged as pi first pushed it"),
    stat("To merge", d.timeToMergeMs === null ? not : durText(d.timeToMergeMs).replace(/ 0[smh]$/, ""), "median"),
    stat("Per merged change", d.costPerMergedMicros === null ? not : usd2(d.costPerMergedMicros), d.creditPerMergedMicros > 0 ? `and ${creditOf(d.creditPerMergedMicros)}, all its runs` : "all its runs"),
    stat("Reverted", d.reverted === null ? not : floored(d.reverted, part || d.afterUnknown > 0)),
  ];
  const rest = [
    d.open > 0 ? `${count(d.open)} ${d.open === 1 ? "is" : "are"} still open` : null,
    d.closedUnmerged > 0 ? `${count(d.closedUnmerged)} ${d.closedUnmerged === 1 ? "was" : "were"} closed unmerged` : null,
  ].filter((w) => w !== null);
  const unsaid = [
    d.costUnknown > 0 ? `The cost of ${count(d.costUnknown)} merged ${d.costUnknown === 1 ? "one" : "ones"} is not known.` : null,
    d.costInDoubt > 0 ? `The cost of ${count(d.costInDoubt)} merged ${d.costInDoubt === 1 ? "one" : "ones"} may be more: a run nobody followed may have worked on ${d.costInDoubt === 1 ? "it" : "them"}.` : null,
    d.afterUnknown > 0 ? `What followed ${count(d.afterUnknown)} ${d.afterUnknown === 1 ? "merge" : "merges"} is not known.` : null,
    d.firstPassUnknown > 0 ? `Whether ${count(d.firstPassUnknown)} ${d.firstPassUnknown === 1 ? "was" : "were"} merged as first pushed is not known.` : null,
    d.timeToMergeUnknown > 0 ? `How long ${count(d.timeToMergeUnknown)} took is not known.` : null,
  ].filter((w) => w !== null);
  const foot = [rest.length === 0 ? null : `Of ${plural(d.pullRequests, "pull request")}, ${listed(rest)}.`, ...unsaid, part ? W.deliveredPart : null].filter((w) => w !== null).join(" ");
  return card({ title: W.deliveredTitle, end, body: html`<div class="wf-stats">${stats}</div>${foot === "" ? null : line(foot)}${cut === null ? null : line(cut)}${tile}` });
};

// ---- views --------------------------------------------------------------------------------------------------------------------

/** How many views, and how many proposals, are listed here. */
export const VIEWS_SHOWN = 8;
const viewHref = (view, id) => hrefOf("project-views", { id: idOf(view), view: id });
const shapeOf = (spec) => (spec === null ? "a view this release cannot draw" : shapeText(spec));
const openWith = (view, entry, kind = ["sm", "ghost"]) => ui.actForm({ action: "project-view-default", hidden: [["project", idOf(view)], ["view", entry.id]], label: "Open with it", kind });

/** `p-wp-views`: what the project may open with, which one it does, and each proposal with the way to look at it. */
export const overviewViews = (view) => {
  const state = view.data?.projectViews ?? null;
  const act = changesOffered(view);
  const chosen = projectViewEntry(state).id;
  const kept = Array.isArray(state?.views) ? state.views : [];
  const readable = state !== null && !state.unread && !state.wrong;
  const built = html`<li>${ui.icon("layers", { size: "sm" })}<span><b>${link(viewHref(view, PROJECT_VIEW_DEFAULT_ID), "Board")}</b><small>${chosen === PROJECT_VIEW_DEFAULT_ID ? "the default: tasks by lane" : "tasks by lane"}</small></span>${act && readable && chosen !== PROJECT_VIEW_DEFAULT_ID ? openWith(view, { id: PROJECT_VIEW_DEFAULT_ID }) : null}</li>`;
  // The one it opens with is listed also where it stands past the last one named.
  const at = kept.findIndex((v) => v.id === chosen);
  const listedViews = at < VIEWS_SHOWN ? kept.slice(0, VIEWS_SHOWN) : [...kept.slice(0, VIEWS_SHOWN - 1), kept[at]];
  const each = listedViews.map((v) => html`<li>${ui.icon("eye", { size: "sm" })}<span><b>${link(viewHref(view, v.id), viewName(v, view))}</b><small>${chosen === v.id ? "the default: " : null}${shapeOf(v.spec)}, ${madeText(v, view)}</small></span>${act && v.spec !== null && chosen !== v.id ? openWith(view, v) : null}</li>`);
  const proposals = Array.isArray(state?.proposals) ? state.proposals : [];
  const asked = proposals.slice(0, VIEWS_SHOWN).map((v) => html`<li>${ui.mark("decide", { you: operatorOf(view) })}<span><b>${viewName(v, view)}</b><small>${shapeOf(v.spec)}, ${madeText(v, view)}${Number.isFinite(Date.parse(v.at ?? "")) ? html`, ${timeHtml(Date.parse(v.at), view.now)}` : null}</small></span>${ui.btn({ href: hrefOf("project-views", { id: idOf(view), proposal: v.key }), kind: ["sm"], label: "Look at it" })}</li>`);
  const more = [kept.length > VIEWS_SHOWN ? plural(kept.length - VIEWS_SHOWN, "more view") : null, proposals.length > VIEWS_SHOWN ? plural(proposals.length - VIEWS_SHOWN, "more proposal") : null].filter((w) => w !== null);
  // Where no Assistant is switched on, nothing on this page would take the words with it, as on Automations.
  const asks = (listedResidentsOf(view)?.fleetChat ?? null) === null ? null : html`<span class="tk__note">or <a class="link" href="${hrefOf("chat")}" data-chat-say="${`Propose a view of the project ${idOf(view)}: `}">${W.viewsAsk}</a></span>`;
  const ask = act && readable ? html`<div class="tk__acts">${ui.btn({ href: `${hrefOf("project-views", { id: idOf(view), form: VIEW_FORM_FIRST })}#p-wv-form`, kind: ["sm"], icon: "plus", label: W.viewsNew })}${asks}</div>` : null;
  return card({ title: W.viewsTitle, body: html`${projectViewsSaid(state)}<ul class="vw">${built}${each}${asked}</ul>${more.length === 0 ? null : line(`And ${listed(more)}.`)}${readable && kept.length + proposals.length === 0 ? line(W.viewsNote) : null}${ask}` });
};

// ---- what waits ---------------------------------------------------------------------------------------------------------------

/** How many things that wait are named; the rest are counted. */
export const WAITS_SHOWN = 6;

/** `p-wp-you`: what of this project waits for a person, in Needs you's own order and words. */
export const overviewYou = (view) => {
  const s = view.data?.snapshot ?? null;
  const id = idOf(view);
  const title = operatorOf(view) ? "What waits for you" : "What waits for a person";
  const end = link(hrefOf("parked"), "Needs you");
  if (s === null) return card({ title, end, body: line(snapshotMissingText(view)) });
  const need = needsOf(s, { now: view.now });
  const unread = !need.questionsKnown;
  const items = needsItemsOf(need, view, projectsByJob(s)).filter((it) => it.project === id);
  // One the project's council looks at first is not a person's yet, so it is none of the items, and it is said here with its run.
  const withCouncil = need.withCouncil.filter((p) => p.project === id);
  const held = need.onHold.filter((p) => p.project === id).length;
  const each = items.slice(0, WAITS_SHOWN).map((it) => {
    // What is asked about, by its task's title to an operator, then the request's own words; a viewer reads what kind of request it is.
    const task = it.request === undefined ? null : askItemOf(view, it.request);
    const title_ = (task === null ? null : titleOf(view, task)) ?? (operatorOf(view) && it.title !== null && it.title !== undefined ? it.title : itemWordOf(it, !operatorOf(view)));
    const ref = typeof it.refHref === "string" ? link(it.refHref, it.ref) : it.ref;
    const small = joined([ref, title_ === itemWordOf(it, !operatorOf(view)) ? null : itemWordOf(it, !operatorOf(view)).toLowerCase(), Number.isFinite(it.at) ? html`for ${waitHtml(it.at, view.now)}` : "since when is not known", typeof it.jobId === "string" ? html`in ${runLink(it.jobId, { pulse: true })}` : null], ", ");
    return row(itemMark(it, { viewer: !operatorOf(view) }), title_, small);
  });
  const more = items.length > WAITS_SHOWN ? line(html`And ${items.length - WAITS_SHOWN} more in ${link(hrefOf("parked"), "Needs you")}.`) : null;
  const later = held === 0 ? null : line(`${plural(held, "To do")} ${held === 1 ? "is" : "are"} held until a day, in line.`);
  // A pull request that takes a merge out is no request, and still a person's to merge (#1581).
  const main = mainWaits(view, declaredOf(view)?.members ?? []);
  const first = withCouncil.length === 0 ? null : line(html`${plural(withCouncil.length, "request")} ${withCouncil.length === 1 ? "is" : "are"} with its council first: ${withCouncil.slice(0, 3).map((p, i) => html`${i === 0 ? null : ", "}${typeof p.jobId === "string" ? runLink(p.jobId, { pulse: true }) : "a run"}`)}${withCouncil.length > 3 ? ` and ${withCouncil.length - 3} more` : null}.`);
  return card({ title, sub: items.length === 0 ? null : `${unread ? "at least " : ""}${count(items.length)}`, end, body: html`${unread ? line(W.youUnread) : items.length === 0 && main.length === 0 ? line(W.youNone) : null}${each.length === 0 ? null : html`<ul class="htl">${each}</ul>`}${main.map((one) => line(one))}${more}${first}${later}` });
};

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

/** `p-wp-health`: each target against its bound, off ones first, and what a repair would have started. */
export const overviewHealth = (view) => {
  const got = view.data?.healthByProject ?? null;
  const at = settingsAt(view, "p-wps-health");
  if (got === null || got.state !== "read") return card({ title: "Health", body: line(W.healthUnread) });
  const p = got.projects[idOf(view)] ?? null;
  const targets = p?.targets ?? [];
  if (targets.length === 0) return card({ title: "Health", body: html`${line(W.healthNone)}${changesOffered(view) ? start(at, W.healthStart, "plus") : null}${repairHtml(view, p?.repair ?? null)}` });
  const order = { off: 0, unknown: 1, met: 2 };
  const sorted = [...targets].sort((a, b) => order[a.state] - order[b.state]);
  const every = p.everyMinutes === null ? null : line(`Measured without a model, every ${plural(p.everyMinutes, "minute")}.`);
  return card({ title: "Health", end: ui.btn({ href: at, kind: ["sm", "ghost"], icon: "config", label: "Targets" }), body: html`<ul class="htl">${sorted.map((t) => targetLi(t, view.now))}</ul>${every}${repairHtml(view, p.repair)}` });
};

// ---- what it knows ------------------------------------------------------------------------------------------------------------

/** `p-wp-knowledge`: how many answers stand, how many wait to be looked at again, and the first note pi proposes. */
export const overviewKnowledge = (view) => {
  const id = idOf(view);
  const k = view.data?.projectKnowledge ?? null;
  const title = `What ${id} knows`;
  const rules = hrefOf("project-knowledge", { id });
  if (k === null || k.state !== "read") return card({ title, body: line(W.knowledgeUnread) });
  const op = operatorOf(view);
  const act = changesOffered(view);
  const answers = k.answers === null ? "How many answers stand is not known." : k.answers === 0 ? null : html`<b>${plural(k.answers, "standing answer")}</b> that jobs and the council read.`;
  const again = k.reconfirm === null ? " Whether one has to be looked at again is not known." : k.reconfirm === 0 ? null : ` ${count(k.reconfirm)} ${k.reconfirm === 1 ? "is" : "are"} held back until ${op ? "you look" : "a person looks"} at ${k.reconfirm === 1 ? "it" : "them"} again.`;
  const notes = k.notes === null ? line("Whether a note waits is not known.") : k.unreadable > 0 ? line(PROJECT_KNOWLEDGE_WORDS.unreadable(k.unreadable)) : null;
  const proposals = op && Array.isArray(k.proposals) ? k.proposals : [];
  const first = proposals[0] ?? null;
  const waiting = k.notes > 0 && first === null ? line(`${plural(k.notes, "note")} pi proposed ${k.notes === 1 ? "waits" : "wait"} for ${youOf(view)}.`) : k.notes > 1 ? line(html`And ${plural(k.notes - 1, "more note")} ${k.notes === 2 ? "waits" : "wait"}. ${link(rules, "Read them")}`) : null;
  const none = k.answers === 0 ? html`<p class="wf-say">${W.knowledgeNone}</p>${act && first === null ? start(knowledgeFormHref(id, "add"), W.knowledgeStart, "plus") : null}` : null;
  return card({ title, end: op && k.answers > 0 ? link(rules, `All ${count(k.answers)}`) : null, body: html`${none ?? html`<p class="wf-say">${answers}${again}</p>`}${notes}${first === null ? null : noteHtml(view, first, act)}${waiting}` });
};

/** A note a model proposed, whole, with the press that makes it an answer; its words are a model's, so an operator's alone. */
function noteHtml(view, n, act) {
  const id = idOf(view);
  const sources = n.sources.map((s) => s.path).filter((path) => path !== null);
  const from = joined([n.runId === null ? null : html`from ${originHtml(n.runId)}`, n.at === null ? null : timeHtml(n.at, view.now)], ", ");
  const whole = n.id !== null && n.title !== null && n.text !== null;
  const acts = !act || !whole ? null : html`<div class="tk__acts">${ui.actForm({ action: "knowledge-adopt", hidden: [["project", id], ["id", n.id]], label: "Adopt", kind: ["sm", "primary"], icon: "done" })}${ui.btn({ href: knowledgeFormHref(id, "note", n.id), kind: ["sm"], label: "Edit, then adopt" })}${ui.actForm({ action: "knowledge-dismiss", hidden: [["project", id], ["id", n.id]], label: "Dismiss", kind: ["sm", "ghost"] })}</div>`;
  return html`<div class="kn"><span class="kn__h"><span class="wf-pi wf-pi--sm" aria-label="pi">pi</span><b>pi proposes a note${n.title === null ? null : `: ${n.title}`}</b><small>${from}</small></span><p>${n.text ?? "Its words could not be read."}</p>${sources.length === 0 ? null : html`<span class="kn__s">Source: ${sources.map((path, i) => html`${i > 0 ? ", " : null}<code class="wf-mono">${path}</code>`)}</span>`}${acts}</div>`;
}

// ---- its council --------------------------------------------------------------------------------------------------------------

/** `p-wp-council`: its mode and record, what it may decide, what today's came to and whose notes it reads. */
export const overviewCouncil = (view) => {
  const id = idOf(view);
  const p = declaredOf(view);
  const at = settingsAt(view, "p-wps-council");
  if (view.data?.snapshot === null || view.data?.snapshot === undefined || p === null) return card({ title: "Council", body: line(W.unread) });
  const c = p.council ?? null;
  if (c === null) return card({ title: "Council", body: html`${line(operatorOf(view) ? W.councilNone : W.councilNoneViewer)}${changesOffered(view) ? start(at, W.councilStart, "fleet") : null}` });
  const t = view.data.councilTallies?.[id] ?? null;
  const on = councilOn(c);
  const record = !on ? null : t === null ? "its record could not be read" : t.would > 0 ? `${count(t.agreed)} of ${count(t.would)}${c.mode === "shadow" ? " toward its bar" : " as you chose"}` : "nothing it would have settled yet";
  const may = [...(c.mandate?.classes ?? []), ...(c.mandate?.gates ?? [])];
  const today = t?.today ?? null;
  const day = today === null || today.councils === null ? "not known" : today.councils === 0 ? "none" : `${count(today.settled)} ${c.mode === "decide" ? "settled" : "it would have settled"}, ${count(today.split)} it split on, of ${count(today.councils)}`;
  const notes = c.hasNotes === true || (typeof c.notes === "string" && c.notes !== "");
  return card({ title: "Council", end: ui.btn({ href: at, kind: ["sm", "ghost"], icon: "config", label: "Settings" }), body: html`${props([
    ["Mode", joined([councilModeText(c, view.data.councilStands), record], ": ")],
    ["May decide", may.length === 0 ? "nothing: every request is yours" : may.map(councilKindNamed).join(", ")],
    on ? ["Today", day] : null,
    ["Decision notes", notes ? "written by a person" : "none"],
  ])}${line(link(councilHref(id), "Its councils"))}` });
};

// ---- runs, spend, settings ----------------------------------------------------------------------------------------------------

const RUN_WHAT = Object.freeze({ council: "council", roadmap: "roadmap" });

/** A run that failed or was refused: the badge and why, on one line of small words, so with a space between that a table's cell does not need. */
const endedBadly = (record) => { const { why } = outcomeParts(record); return html`${ui.outcomeBadge(record.outcome, record.reason)}${why === null ? null : html` ${why}`}`; };

/** `p-wp-runs`: its newest runs with what each came to, council runs and roadmap updates among them, and the way to all of them. */
export const overviewRuns = (view) => {
  const id = idOf(view);
  const p = own(view);
  const title = "Recent runs";
  if (p === null || !Array.isArray(p.recent)) return card({ title, end: link(hrefOf("project-runs", { id }), "Its runs"), body: line(agentOf(view) ? "Its runs are on its Runs tab." : W.unread) });
  const marks = pageMarks(view);
  const each = p.recent.map((r) => {
    // One that failed or was refused is told from the rest at a glance, as on every other list of runs, with why.
    const word = ["failed", "refused"].includes(r.outcome) ? endedBadly({ outcome: r.outcome === "refused" ? "policy" : r.outcome, reason: r.reason }) : r.note ?? OUTCOME_KEY_WORDS[r.outcome]?.word ?? "outcome not known";
    const plan = Number.isSafeInteger(r.planListMicros) ? (r.planListMicros > 0 ? `${usd2(r.planListMicros, { spent: true })} at list price on a plan` : "on a plan") : null;
    const paid = Number.isSafeInteger(r.micros) ? `${r.costFloor ? "at least " : ""}${usd2(r.micros, { spent: true })}` : "cost not known";
    // Issue #1606: what the credit of a plan paid is on no bill, so the run says that amount and not $0.00.
    const cost = Number.isSafeInteger(r.creditMicros) ? creditOf(r.creditMicros) : plan === null ? paid : r.micros === 0 && !r.costFloor ? plan : `${paid}, ${plan}`;
    return row(slotOf(view, runMark(r, marks)), html`${runLink(r.jobId, { pulse: true })} ${joined([RUN_WHAT[r.what] ?? null, r.target === null ? null : localShort(r.target) ?? r.target], ", ")}`, joined([word, r.at === null ? null : timeHtml(r.at, view.now), cost], ", "));
  });
  const all = Number.isSafeInteger(p.totalRuns) ? `${p.historyIncomplete ? "At least" : "All"} ${count(p.totalRuns)} of its runs` : "Its runs";
  return card({ title, end: link(hrefOf("project-runs", { id }), all), body: each.length === 0 ? line(p.historyIncomplete ? W.runsPart : W.runsNone) : html`<ul class="htl">${each}</ul>${p.historyIncomplete ? line("The run history was not read whole, so a newer one may be missing.") : null}${line(W.runsFoot)}` });
};

/** `p-wp-spend`: what it paid in the budget's window, what is held, and its floor and weight in the split. */
export const overviewSpend = (view) => {
  const id = idOf(view);
  const p = own(view);
  const end = link(hrefOf("insights-budget-split"), "Budget split");
  const s = p?.spend ?? null;
  if (s === null) return card({ title: "Spend this week", end, body: line(W.unread) });
  const words = spendWords(s);
  const held = words.held ?? (words.heldKnown ? null : W.heldUnread);
  const a = p.allocation ?? null;
  const money = (v) => (Number.isSafeInteger(v) ? usd2(v) : "not known");
  const split = a === null ? null : a.unset ? "No budget is set, so it has no share." : a.problem ? "Its share could not be read." : a.split === null ? `Its floor is ${money(a.floorMicros)}. No split has been published.` : `Its floor is ${money(a.floorMicros)} and its weight is ${a.weight ?? "not known"} in this ${a.window}'s split.`;
  return card({ title: `Spend ${windowWords(s.window).toLowerCase()}`, end, body: html`${spendRow({ label: id, spend: s })}${[words.why === null ? held : `${held} ${words.why}`, words.plans, words.credit, split].filter((w) => w !== null).map(line)}` });
};

/** `p-wp-settings`: its members and what its runs get, in short, and the way to change them. */
export const overviewSettings = (view) => {
  const id = idOf(view);
  const p = own(view);
  const declared = declaredOf(view);
  const end = ui.btn({ href: hrefOf("project", { id }), kind: ["sm", "ghost"], icon: "config", label: "Settings" });
  if (p === null && declared === null) return card({ title: W.settingsTitle, end, body: line(W.unread) });
  const starts = startsOf(view)?.here.length ?? null;
  const b = p?.bundle ?? null;
  // As the Settings page has it: a triggers file that is not there binds no bundle, and a reader who gets no names gets how many.
  const names = Array.isArray(b?.last?.variables) ? b.last.variables.length : b?.last?.variablesCount;
  const secrets = p === null || p.bundleKnown === undefined ? null : p.bundleKnown === false && p.triggersFile !== "does not exist" ? "not known" : b === null ? "no bundle" : `bundle ${b.id}${Number.isSafeInteger(names) ? `, ${plural(names, "name")} when it was last received` : ""}`;
  const lost = p === null && !agentOf(view) ? line(W.settingsPart) : null;
  return card({ title: W.settingsTitle, end, body: html`${props([
    ["Members", declared === null ? "not known" : membersShort(declared.members, 6)],
    p === null ? null : ["Its runs load", p.loads?.top ?? "not known"],
    secrets === null ? null : ["Secrets", secrets],
    p !== null && Array.isArray(p.limits) ? ["Limits", p.limitsUnreadable ? "not known" : p.limits.length === 0 ? "none of its own" : `${count(p.limits.length)} of its own`] : null,
    ["Automations", starts === null ? "not known" : starts === 0 ? "none can start work here" : `${count(starts)} can start work here`],
  ])}${lost}` });
};

/** `p-wam-main` (issue #1581): whether the default branch of each of its repositories works after a merge, where an automation tests that. */
export const overviewMain = (view) => mainCard(view, declaredOf(view)?.members ?? []);

/** The page's panels in the card's order, and how they stand: one view alone has the page to itself. */
export const PROJECT_HOME_PANELS = Object.freeze([
  ["p-wp-goal", overviewGoal], ["p-wp-progress", overviewProgress], ["p-wp-board", overviewBoard], ["p-wp-chains", overviewChains], ["p-wp-delivered", overviewDelivered], ["p-wp-views", overviewViews], ["p-wp-numbers", overviewNumbers],
  ["p-wp-you", overviewYou], ["p-wam-main", overviewMain], ["p-wp-health", overviewHealth], ["p-wp-knowledge", overviewKnowledge], ["p-wp-council", overviewCouncil], ["p-wp-runs", overviewRuns], ["p-wp-spend", overviewSpend], ["p-wp-settings", overviewSettings],
]);
export const PROJECT_HOME_LAYOUT = Object.freeze([{ cls: "wf-cols wf-cols--even", items: [{ cls: "wf-stack", items: ["p-wp-goal", "p-wp-progress", "p-wp-board", "p-wp-chains", "p-wp-delivered", "p-wp-views", "p-wp-numbers"] }, { cls: "wf-stack", items: ["p-wp-you", "p-wam-main", "p-wp-health", "p-wp-knowledge", "p-wp-council", "p-wp-runs", "p-wp-spend", "p-wp-settings"] }] }]);
