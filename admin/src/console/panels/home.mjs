/**
 * Home (issue #1356, the WorkHome card): what needs you, what pi is doing, what comes next, and one line of health, in
 * the card's frames (`wf-card`). It replaces the overview's panels at `/`. Each panel keeps the card's id; a part whose
 * source is not built yet keeps its title and shows one tile naming the issue that fills it, with no button.
 *
 * Where a panel draws what the overview drew (Needs you's items, the pins, the residents, the day's spend, each
 * project's Now, the agent writes), it calls the same reads and words, so two pages cannot say different things of one
 * fact. Every panel is drawn on a first run too, under the setup steps (the card's First run state).
 */
import { OUTCOME_STATES } from "./outcome-parts.mjs";
import { deliveredNote } from "./spend-parts.mjs";
import { html } from "../html.mjs";
import { loginsDrawn, loginsOf, planOf } from "./logins.mjs";
import * as ui from "../kit.mjs";
import { WORK_LANES } from "@edgehero/pi-dispatch/work-lanes";
import { ARTIFACT_PINS_MAX } from "@edgehero/pi-dispatch/artifact-pins";
import { artifactFileHref, artifactFrameHref, artifactPageHref } from "../../artifact-links.mjs";
import { outcomeKey, shortRef } from "../../words.mjs";
import { hrefOf } from "../addresses.mjs";
import { decisionsWait } from "./goal-decisions.mjs";
import { faultOverLines } from "./fault.mjs";
import { homeHealthLine } from "./home-health.mjs";
import { mainRowsFor } from "../../main-check-view.mjs";
import { homeMainLine, mainFactsOf } from "./main-check.mjs";
import { usd2 } from "../../panel.mjs";
import { NEED_GROUP_WORDS, NEEDS_YOU_HELP, NEEDS_YOU_HOME_MAX, needItemHtml } from "../needs-you.mjs";
import { goalDays, slackWords } from "../goal-part.mjs";
import { WITH_COUNCIL, itemStatuses, shortRefOf, statusWordOf } from "../roadmap-status.mjs";
import { needsOffTask, waitsForCouncil, withCouncilText } from "../task-board.mjs";
import { explainWait, waitContextOf, waitShort } from "../wait-words.mjs";
import { RUN_ID_RE, ageText, canAct, count, moneyHtml, plural, progressText, snapshotMissingText, timeHtml, unaskedQueuesText, waitingFloor } from "./common.mjs";
import { TIMELINE_DEFAULTS, timelineModel } from "../timeline.mjs";
import { UNREAD, activeUnread, activeUnreadText, healthOf, hostsOf, hrefTo, needsCountOf, needsItemsOf, needTabsOf, needsNotes, needsOf, projectSlot, projectsByJob, slotsOf, spendTodayFacts, waitingOf } from "./overview.mjs";
import { WORK_LANE_REFS, workItemOfRun } from "../../work-view.mjs";
import { PINS_UNREAD_TEXT, pinnedBy, subjectOf } from "./pins.mjs";
import { agentWritesLine } from "./agent-writes.mjs";
import { OVERVIEW_RESIDENTS_UNASKED_TEXT, OVERVIEW_RESIDENTS_UNKNOWN_TEXT, listedResidentsOf, overviewResidentsView } from "./residents.mjs";
import { parkedResidentIds } from "./parked.mjs";
import { asksSuggestion } from "./runs.mjs";
import { planWindowSummary } from "../../pool-cost-words.mjs";
import { START_WORDS, suggestionItem, suggestsTitle } from "./dispatcher-starts.mjs";

const DAY_MS = 24 * 60 * 60 * 1000;

/** The lanes as the strip draws them: name, icon and tone (the WorkHome card's `p-wh-flow`), and a reference's state. */
export const HOME_LANES = Object.freeze({
  line: Object.freeze({ name: "In line", icon: "hourglass", tone: "idle", state: "in line" }),
  work: Object.freeze({ name: "Working", icon: "running", tone: "running", state: "being worked" }),
  you: Object.freeze({ name: "Needs you", icon: "parked", tone: "parked", state: "waits for you" }),
  review: Object.freeze({ name: "In review", icon: "pr", tone: "attention", state: "in review" }),
  merge: Object.freeze({ name: "Ready to merge", icon: "done", tone: "ok", state: "ready to merge" }),
  done: Object.freeze({ name: "Done", icon: "done", tone: "ok", state: "done" }),
});

/** Each panel's own words, exported for the ledger and the tests. */
export const HOME_WORDS = Object.freeze({
  flowTitle: "Where the work is",
  flowUnread: "The lanes could not be read, so where the work is is not known. The next refresh tries again.",
  flowPartial: "Part of the work could not be read, so a lane may hold more.",
  flowEmpty: "No task is in flight.",
  noProblems: "No problems.",
  noOtherProblems: "The machines, the sign-ins and the always-on automations have no problem.",
  youTitle: "Needs you",
  youSub: "the most urgent first",
  allTasks: "All on Tasks",
  clearSub: "0, nothing needs you",
  clearTitle: "All clear",
  clearElse: "Nothing else needs you",
  clearText: "No questions, failures or refusals in the last 24 hours.",
  workTitle: "pi is working on",
  workEmpty: "Nothing is running.",
  workBoard: "On the board",
  flowBoard: "Open the board",
  spentLater: "spent: shown when the run ends",
  suggestAsk: "Answer what runs keep asking",
  suggestFrom: "from Zero touch",
  suggestRead: "Read the draft",
  suggestDraft: "Draft a fix",
  suggestFoot: "What runs keep asking is from the last 7 days. Nothing changes until you confirm it on Zero touch.",
  suggestNone: "Nothing to suggest",
  suggestNoneText: "What your runs keep asking, and the schedules your learning automations suggest, show here.",
  suggestUnread: "What learning automations suggest could not be read, so whether one waits is not known. The next refresh tries again.",
  pinsTitle: "Pinned",
  activityTitle: "What pi did",
  activitySub: "newest first",
  activityEmpty: "No run ended today.",
  activityUnread: "Today's runs could not be read.",
  activityPartial: "Part of today's runs could not be read, so this may leave some out.",
  activityFloor: "The run history read may not reach back to the start of today, so earlier runs may be missing.",
  alwaysOn: "Always on",
  allActivity: "All activity",
  weekTitle: "Last 7 days",
  weekUnread: "The spend by day could not be read.",
  weekNone: "What each day cost is not known here.",
  weekPartial: "Part of the spend history could not be read, so a day may show less than it cost.",
  weekBars: "Bars: pull requests merged. ",
  weekNote: "Under each day: what pi spent that UTC day, for the whole deployment. By project, window and machine on the ",
  nextTitle: "Coming up",
  nextSub: "from your roadmaps",
  nextNow: "Now on each roadmap",
  nextEmpty: "Nothing is in line.",
  lineUnread: "The jobs in line could not be read.",
  roadmapsUnread: "The roadmaps could not be read.",
  plansUnread: "The open plans could not be read, so whether one has a date is not known.",
  pinsEmpty: "Nothing is pinned. A kept page or file is pinned from its run's page or its always-on automation's page.",
  runsTitle: "What ran, and what is next",
  runsTimeline: "Timeline",
});

/** Issue #1476: the windows Home's run timeline offers, and its own, which the Timeline page's default (24h) is not. */
export const HOME_RUNS_ZOOMS = Object.freeze(["1h", "3h", "24h"]);
export const HOME_RUNS_ZOOM = "3h";

/** The most running jobs "pi is working on" lists, the most activity rows, and the most rows Coming up lists. */
export const HOME_WORK_MAX = 6;
export const HOME_ACTIVITY_MAX = 6;
export const HOME_NEXT_MAX = 3;

/**
 * Home's greeting (the card's heading): the part of the day by the console's clock, which is UTC on every page (a page
 * is drawn on the server, which knows no reader's zone), and the signed-in name where the session has one.
 */
export function homeGreeting(session, now) {
  const hour = Number.isFinite(now) ? new Date(now).getUTCHours() : null;
  const part = hour === null ? "Hello" : hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  return typeof session?.name === "string" && session.name !== "" ? `${part}, ${session.name}` : part;
}

/** A card in the WorkHome card's frame: its head (title, a sub line, an end) and its body. */
export function wfCard({ title, help = null, sub = null, end = null, body, cls = "", label = null }) {
  return html`<div class="wf-card${cls ? ` ${cls}` : ""}"${label === null ? null : html` aria-label="${label}"`}><div class="wf-card__h"><h2>${title}</h2>${help === null ? null : ui.tip(help)}${sub !== null ? html`<span class="wf-card__sub">${sub}</span>` : null}${end !== null ? html`<span class="wf-card__end">${end}</span>` : null}</div>${body}</div>`;
}

/** One state tile: a word and a sentence, no button (a part whose source is not built yet, or All clear). */
function stateTile(title, text, mark = null) {
  return html`<article class="stt">${mark ?? ui.mark()}<div><b>${title}</b><p>${text}</p></div></article>`;
}

/** A panel that draws from the snapshot: where it was not read, its frame says so (never a 0). */
function homePanel(title, render) {
  return (view) => {
    const s = view?.data?.snapshot;
    if (!s) return wfCard({ title, body: html`<p class="wf-sys__l">${snapshotMissingText(view)}</p>` });
    return render(s, view);
  };
}

/**
 * A project's tag in the card's colour (`projectSlot`). `cut` is for a column of tags (the runs in short): there an id past
 * the column's width is cut with an ellipsis (`rsum__name`), with the whole id in the tag's title.
 */
export function ptagHtml(project, s, { cut = false } = {}) {
  if (typeof project !== "string") return null;
  const slot = projectSlot(project, s);
  const cls = `wf-ptag${slot === null ? "" : ` wf-ptag--${slot}`}`;
  return cut ? html`<span class="${cls}" title="${project}"><span class="rsum__name">${project}</span></span>` : html`<span class="${cls}">${project}</span>`;
}

/** The line under a lane's count. */
function laneLine(lane, l, now, untracked = 0) {
  // The running jobs that work on no task (a local or scheduled run): "pi is working on" lists them, so the lane says so.
  if (lane === "work" && untracked > 0) return l.count === 0 ? `${plural(untracked, "run")} with no task` : `running now; ${plural(untracked, "run")} with no task`;
  if (lane === "done") return l.count === 0 ? "none in 24 hours" : html`in 24 hours${Number.isSafeInteger(l.spentMicros) ? html`, ${moneyHtml(l.spentMicros, { spent: true })} spent on them` : null}`;
  if (l.count === 0) return "none";
  if (lane === "line") return Number.isSafeInteger(l.oldestSince) && Number.isFinite(now) ? `the longest waits ${ageText(now - l.oldestSince)}` : plural(l.count, "task");
  if (lane === "work") return "running now";
  if (lane === "you") return plural(l.count, "task");
  if (lane === "review") return "checks or a review pending";
  return "merging is yours";
}

/**
 * Issue #1461: what Needs you lists beside the lane's tasks, under the lane's count: "and 2 requests without a task", "at least"
 * where a read behind the one number was not made. Null for none.
 */
export const offTaskText = (n, atLeast = false) => (Number.isSafeInteger(n) && n > 0 ? `and ${atLeast ? "at least " : ""}${plural(n, "request")} without a task` : null);

/**
 * Where the work is: the six lanes of #1309 as one strip, each with its count, a line and up to three references, and
 * under it one line of health (the machines' problems Needs you counts, the hosts' slots, and the day's spend against
 * its cap). Needs you counts tasks; where the list of that name holds more that stands on no task (a failed job, a machine,
 * an always-on automation's question that names no item), its line says how many (issue #1461), so the two numbers are read
 * together.
 */
export const homeFlow = homePanel(HOME_WORDS.flowTitle, (s, view) => {
  const block = s.work ?? null;
  const need = needsOf(s, { now: view.now });
  const needItems = needsItemsOf(need, view, projectsByJob(s));
  const mains = homeMainLine(mainFactsOf(view), { now: view.now, viewer: view.role !== "operator", projectOf: (r) => (Array.isArray(s.projects?.projects) ? s.projects.projects : []).find((p) => mainRowsFor({ rows: [r] }, p?.members).length > 0)?.id ?? null });
  const unwell = homeHealthLine(view.data?.healthByProject, view.now);
  const targets = mains === null && unwell === null ? null : html`${mains}${unwell}`;
  const health = html`${healthLine(s, view, need, needItems, targets !== null)}${targets}${faultOverLines(view)}`;
  // A snapshot not asked for the lanes (no block) says nothing of them; one whose read failed says so (never a 0).
  if (block === null) return wfCard({ title: HOME_WORDS.flowTitle, cls: "fl", label: HOME_WORDS.flowTitle, body: health });
  if (block.read === "unreadable" || block.lanes === null || typeof block.lanes !== "object") return wfCard({ title: HOME_WORDS.flowTitle, cls: "fl", label: HOME_WORDS.flowTitle, body: html`<p class="wf-sys__l">${HOME_WORDS.flowUnread}</p>${health}` });
  const total = WORK_LANES.reduce((n, lane) => n + (block.lanes[lane]?.count ?? 0), 0);
  const untracked = (Array.isArray(s.active) ? s.active : []).filter((row) => row && typeof row.jobId === "string" && workItemOfRun(row) === null).length;
  // Needs you holds the tasks only a person can move, and its references are theirs; what a council has for now is said beside (#1240).
  const held = waitsForCouncil(s, view.now);
  const yours = Array.isArray(block.cards?.you) ? block.cards.you.filter((card) => !held(card)) : null;
  const withCouncil = yours === null ? 0 : block.cards.you.length - yours.length;
  // Issue #1461: what the list counts beside the lane's tasks, by the one number (`needsCountOf`); not said where the questions were not read.
  const listed = needsCountOf(need);
  const off = listed === null ? null : offTaskText(needsOffTask(s, needItems, listed.count), listed.atLeast);
  const steps = WORK_LANES.map((lane) => {
    const read = block.lanes[lane] ?? { count: 0, refs: [] };
    const l = lane === "you" && withCouncil > 0 ? { ...read, count: yours.length, refs: yours.slice(0, WORK_LANE_REFS).map(({ item }) => ({ item })) } : read;
    const w = HOME_LANES[lane];
    // A lane opens on the board (#1357); Done is folded there, so its link opens it.
    const href = `${hrefTo(view, "tasks", lane === "done" ? { all: lane } : null) ?? "/tasks"}#lane-${lane}`;
    const youLine = lane === "you" ? [l.count > 0 || off ? plural(l.count, "task") : null, withCouncilText(l.count, withCouncil), off].filter((t) => t !== null).join(", ") : "";
    return html`<a class="fl__s tone-${w.tone}${lane === "you" ? " fl__s--you" : ""}" href="${href}"><span class="fl__l">${ui.icon(w.icon, { size: "sm" })}${w.name}</span><b>${count(l.count)}</b><small>${youLine !== "" ? youLine : laneLine(lane, l, view.now, untracked)}</small><span class="fl__refs">${(l.refs ?? []).filter((r) => typeof r?.item === "string").map((r) => html`<i title="${r.item}">${shortRef(r.item)}</i>`)}</span><span class="fl__t" aria-hidden="true"></span></a>`;
  });
  const projects = Number.isSafeInteger(block.projects) && block.projects > 0 ? ` in ${plural(block.projects, "project")}` : "";
  // Over lanes read in part, no "no task" sentence: the part not read may hold some.
  const sub = total === 0 ? (block.read === "partial" ? null : HOME_WORDS.flowEmpty) : `${plural(total, "task")}${projects}, left to right`;
  const end = html`<a class="link" href="${hrefTo(view, "tasks") ?? "/tasks"}">${HOME_WORDS.flowBoard}</a>`;
  return wfCard({ title: HOME_WORDS.flowTitle, sub, end, cls: "fl", label: HOME_WORDS.flowTitle, body: html`<div class="fl__row">${steps}</div>${block.read === "partial" ? html`<p class="wf-sys__l">${HOME_WORDS.flowPartial}</p>` : null}${health}` });
});

/** `more` is whether a line of the health targets stands under this one: nothing is then called fine as a whole, in words or in green (issue #1316). One line of health: the machines' problems (Needs you's own items of those kinds), the hosts' slots, the day's spend. */
function healthLine(s, view, need, listed, more) {
  const health = healthOf(s, view, need, listed);
  const problems = health.problems.map((it) => String(it.short ?? it.title));
  // What the line stands on and could not read is named, never "No problems." over it (the reads Needs you names).
  const unread = health.unread.map(({ label }) => label);
  const registryRead = Array.isArray(s.hostBudgets) && !s.queue?.fleetDegraded;
  const hosts = Array.isArray(s.hostBudgets) ? s.hostBudgets.filter((h) => h && typeof h.name === "string") : [];
  const slots = hosts.map((h) => slotsOf(h)).reduce((acc, sl) => ({ busy: acc.busy + (sl.unknown ? 0 : sl.run + sl.hold), cap: acc.cap + (Number.isSafeInteger(sl.total) ? sl.total : 0) }), { busy: 0, cap: 0 });
  const day = Array.isArray(s.dollars?.rows) ? s.dollars.rows.find((r) => r?.ledger === "deployment" && r.window === "day") ?? null : null;
  const spent = day !== null && Number.isSafeInteger(day.counterMicros) ? html` · ${moneyHtml(day.counterMicros, { spent: true })}${Number.isSafeInteger(day.capMicros) ? html` of ${moneyHtml(day.capMicros)}` : null} today` : null;
  const machines = registryRead ? plural(hosts.length, "machine") : "machines not known";
  const facts = html`<span class="fl__hm">${machines}${registryRead && slots.cap > 0 ? ` · ${count(slots.busy)} of ${count(slots.cap)} slots busy` : ""}${spent}</span>`;
  const notRead = unread.length === 0 ? null : ` Not read: ${unread.length === 1 ? unread[0] : `${unread.slice(0, -1).join(", ")} and ${unread[unread.length - 1]}`}, so a problem may be missing.`;
  const words = problems.length === 0
    ? html`<span>${notRead === null ? (more ? HOME_WORDS.noOtherProblems : HOME_WORDS.noProblems) : notRead.trim()}</span>`
    : html`<span><b>${plural(problems.length, "problem")}:</b> ${problems.slice(0, 3).join("; ")}${problems.length > 3 ? `; and ${count(problems.length - 3)} more` : ""}.${notRead}</span>`;
  return html`<p class="fl__h tone-${problems.length === 0 && notRead === null ? (more ? "idle" : "ok") : "attention"}"><span class="dot"></span>${words}${facts}<a class="link" href="${hrefTo(view, "system") ?? "/system"}">System</a></p>`;
}

/**
 * Home's Needs you rows: what `needsOf` found as items, in their order, and the most urgent `NEEDS_YOU_HOME_MAX` of them,
 * the ones the card draws. ONE place, so the load reads words for exactly the rows `homeYou` draws (`homeResidentIds`).
 */
function homeNeedRows(s, view) {
  const need = needsOf(s, { now: view.now });
  const items = needsItemsOf(need, view, projectsByJob(s));
  const tab = needTabsOf(view, "overview", need, items);
  return { need, items, tab, shown: tab.listed.slice(0, NEEDS_YOU_HOME_MAX) };
}

/**
 * Issue #1462: the open always-on automations' questions among the rows Home's Needs you draws, by record id, whose own
 * words an operator's load reads (`questionChoices`' `words`, the read the board and Needs you make for theirs): at most
 * `NEEDS_YOU_HOME_MAX`, none where no such question is among them. The rows and their order rest on what every role reads,
 * so they are found over a viewer's view, as Needs you finds its own (`needsReads`), and are the rows an operator's page
 * draws. REJECTED: the 5 most urgent questions (`needsYouRequestIds`), which reads the words of a question that failed jobs
 * or a machine push past the five, on every tick of a live page; the load's choice-label read leaves these questions out
 * for the same reason, as Home draws no button for one. Where no always-on automation asks anything, no item is built.
 */
export function homeResidentIds(snapshot, now, query = {}) {
  if (snapshot === null || typeof snapshot !== "object" || parkedResidentIds(snapshot).length === 0) return [];
  const { shown } = homeNeedRows(snapshot, { role: "viewer", now, query, data: { snapshot } });
  return parkedResidentIds({ parked: shown.filter((it) => it.kind === "resident-question").map((it) => it.request) });
}

/** The tab Home's Needs you has open, for the load that reads the words of its rows and no others; the same for every role. */
export const homeKind = (snapshot, now, query = {}) => (snapshot === null || typeof snapshot !== "object" ? null : homeNeedRows(snapshot, { role: "viewer", now, query, data: { snapshot } }).tab.on);

/**
 * Needs you: the Needs you items (WorkNeedsYou), the most urgent first, in the three a person tells apart (issue #1573), at most five of
 * the tab open, with All on Tasks (Tasks' Needs you, which lists them all); All clear where every read was made and nothing needs you.
 */
export const homeYou = homePanel(HOME_WORDS.youTitle, (s, view) => {
  const { need, items, tab, shown } = homeNeedRows(s, view);
  // The one number (`needsCountOf`), with "at least" where a part of what it stands on was not read; none without the questions.
  const counted = needsCountOf(need);
  const { count: total, atLeast } = counted ?? { count: 0, atLeast: true };
  const end = html`<a class="link" href="${hrefTo(view, "parked") ?? "/parked"}">${HOME_WORDS.allTasks}</a>`;
  // All clear by Needs you's one rule (`need.clear`, the headline's too): every read made, nothing to answer or fix, and
  // the last 24 hours read whole with no failure or refusal. Nothing to show but a day that is not clear says 0 and why.
  if (need.clear) return wfCard({ title: HOME_WORDS.youTitle, help: NEEDS_YOU_HELP, sub: HOME_WORDS.clearSub, end, body: html`${stateTile(decisionsWait(s) ? HOME_WORDS.clearElse : HOME_WORDS.clearTitle, HOME_WORDS.clearText, ui.mark("ready"))}${needsNotes(s, view, need, items, NEEDS_YOU_HOME_MAX)}` });
  const zero = need.read && !need.noWorker && items.length === 0 && need.questionsMore === 0 && need.fix === 0 && need.merges === 0;
  const sub = zero ? HOME_WORDS.clearSub : counted === null ? HOME_WORDS.youSub : `${atLeast ? "at least " : ""}${plural(total, "request")}, ${tab.inTab > shown.length ? `${count(shown.length)} of ${count(tab.inTab)} ${NEED_GROUP_WORDS[tab.on].tail} shown` : HOME_WORDS.youSub}`;
  return wfCard({ title: HOME_WORDS.youTitle, help: NEEDS_YOU_HELP, sub, end, body: html`${total === 0 && items.length === 0 ? null : tab.tabs}${shown.length > 0 ? html`<ul class="nys">${shown.map((it, i) => needItemHtml(it, { now: view.now, viewer: view?.role !== "operator", solid: i === 0 }))}</ul>` : total > 0 && tab.inTab === 0 ? html`<p class="wf-sys__l">${NEED_GROUP_WORDS[tab.on].none}</p>` : null}${needsNotes(s, view, need, tab.listed, NEEDS_YOU_HOME_MAX, { on: tab.on })}` });
});

/**
 * A running job's step: its phase as a bar ("phase 3 of 5"), else its turn and steps, else nothing. A viewer reads no
 * tool a run has running (its name is the run's), so its step leaves it out.
 */
function stepHtml(p, now, operator) {
  if (p === null || typeof p !== "object" || p.ended === true || p.absent === true) return null;
  const f = p.phase;
  if (f && Number.isSafeInteger(f.index) && Number.isSafeInteger(f.count) && f.count > 0 && f.index >= 0 && f.index < f.count) {
    const words = `phase ${f.index + 1} of ${f.count}`;
    const pct = (((f.index + 1) / f.count) * 100).toFixed(1);
    return html`<div class="tk__prog"><svg class="pbar tone-running" height="6" role="img" aria-label="${words}"><rect class="pbar__bed" width="100%" height="6" rx="3.0"/><rect class="pbar__fill" width="${pct}%" height="6" rx="3.0"/></svg><small>${words}</small></div>`;
  }
  const text = progressText(operator ? p : { ...p, running: null }, now);
  return text === "-" ? null : html`<div class="tk__prog"><small>${text}</small></div>`;
}

/**
 * pi is working on: each running job, the oldest first: its project and reference, for an operator what it runs now,
 * its step, how long, its limit (the hold its run reserved) and that its spend is shown when the run ends (the owner's
 * decision of 11 Dec: a run's spend is settled once, at its end). A viewer reads no sentence (the card's viewer copy).
 */
export const homeWork = homePanel(HOME_WORDS.workTitle, (s, view) => {
  const active = (Array.isArray(s.active) ? s.active : []).filter((row) => row && typeof row.jobId === "string").sort((a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0));
  const holds = view.data?.activeHolds ?? {};
  const operator = view?.role === "operator";
  const rows = active.slice(0, HOME_WORK_MAX).map((row) => {
    const ref = typeof row.target === "string" && row.target !== "" ? row.target : row.jobId;
    const p = row.progress ?? null;
    const tool = typeof p?.running?.tool === "string" && p.running.tool !== "" && p.ended !== true ? p.running.tool : null;
    // A project's council is a job too (#1240), and no work on an item: its row names what it is, its id on hover.
    const council = COUNCIL_JOB_RE.test(row.jobId);
    const say = operator ? html`<p class="tk__say tone-running">${ui.icon("running", { size: "sm" })}<span>${council ? "Votes on what a run asked" : tool === null ? "Working" : `${tool} running`}</span></p>` : null;
    const limit = Number.isSafeInteger(holds[row.jobId]) ? html`<span>limit ${moneyHtml(holds[row.jobId])}</span>` : null;
    const age = Number.isSafeInteger(row.startedAt) && Number.isFinite(view.now) ? html`<span>${ageText(view.now - row.startedAt)}</span>` : null;
    return html`<li class="wf-row"><div class="wf-row__m"><div class="tk__top">${ui.mark()}${ptagHtml(row.project, s)}<a class="link" href="${(workItemOfRun(row) === null ? null : hrefTo(view, "task", { item: workItemOfRun(row) })) ?? hrefTo(view, "run", { id: row.jobId }) ?? "#"}"><span class="tk__ref"${!council && shortRef(ref) === ref ? null : html` title="${ref}"`}>${council ? "A council" : shortRef(ref)}</span></a></div>${say}${stepHtml(p, view.now, operator)}</div><div class="wf-row__n">${age}${limit}<span>${HOME_WORDS.spentLater}</span></div></li>`;
  });
  const more = active.length > HOME_WORK_MAX ? html`<p class="wf-sys__l">And ${count(active.length - HOME_WORK_MAX)} more on <a class="link" href="${hrefTo(view, "system") ?? "/system"}#p-ws-machines">System</a>.</p>` : null;
  // A list of running jobs not read whole (issue #962): no "Nothing is running" and no whole count, but what was read.
  const unread = activeUnreadText(s, active.length);
  const sub = unread === null ? count(active.length) : active.length === 0 ? "not known" : `${count(active.length)} or more`;
  const list = rows.length === 0 ? (unread === null ? html`<p class="wf-sys__l">${HOME_WORDS.workEmpty}</p>` : null) : html`<ul class="wf-rows">${rows}</ul>${more}`;
  const end = html`<a class="link" href="${hrefTo(view, "tasks") ?? "/tasks"}">${HOME_WORDS.workBoard}</a>`;
  return wfCard({ title: HOME_WORDS.workTitle, sub, end, body: html`${list}${unread === null ? null : html`<p class="wf-sys__l">${unread}</p>`}` });
});

/** How many of what the learning automations suggest Home draws; the rest are on their own automations' pages. */
export const HOME_SUGGESTIONS = 3;
/**
 * pi suggests, an operator's: first the question its runs keep asking that pi drafted a fix for, or can (issue #1314, `asksSuggestion`), whose
 * button opens the group on Zero touch, where the draft is read and every write is confirmed; then the automations a learning automation
 * suggested (#1268), the newest first. Where neither has one it says so, and never while the second could not be read.
 */
export function homeSuggest(view) {
  if (view?.role !== "operator") return html``;
  const W = HOME_WORDS, s = asksSuggestion(view);
  const got = view.data?.suggestions ?? null;
  const list = Array.isArray(got?.rows) ? got.rows : [];
  const line = (text) => html`<p class="wf-sys__l">${text}</p>`;
  const asks = () => {
    const { group: g, ready } = s;
    const said = `${g.name === null ? "A question that has no name yet" : `"${g.name}"`} came up in ${plural(g.asked.runs, "run")}${g.repo === null ? "" : ` of ${g.repo}`} this week. ${ready ? "pi drafted a sentence for the instructions." : "pi can draft a sentence for the instructions, as a paid run you confirm."}`;
    const label = ready ? W.suggestRead : W.suggestDraft;
    return html`<li class="sg">${ui.icon("comment", { size: "sm" })}<div class="sg__m"><b>${W.suggestAsk}</b><p>${said}</p><small>${W.suggestFrom}</small><div class="tk__acts"><a class="btn btn--sm" href="${`${hrefOf("zero-touch", { days: "7" })}#p-wzt-asks`}">${label}</a></div></div></li>`;
  };
  const items = [...(s === null ? [] : [asks()]), ...list.slice(0, HOME_SUGGESTIONS).map((p) => suggestionItem(view, p.dispatcher, p))];
  const unread = got?.unreadable ? line(W.suggestUnread) : null;
  if (items.length === 0) return wfCard({ title: suggestsTitle(), body: unread ?? stateTile(W.suggestNone, W.suggestNoneText) });
  const more = list.length > HOME_SUGGESTIONS ? html`<p class="wf-sys__l">${count(list.length - HOME_SUGGESTIONS)} more on <a class="link" href="${hrefOf("dispatchers")}">Dispatchers</a>.</p>` : null;
  const sub = unread === null ? count(list.length + (s === null ? 0 : 1)) : null;
  return wfCard({ title: suggestsTitle(), sub, body: html`<ul class="sgs">${items}</ul>${more}${s === null ? null : line(W.suggestFoot)}${list.length > 0 && canAct(view) ? line(START_WORDS.suggestsNote) : null}${unread}` });
}

/**
 * Pinned: the pins, the same on every console (issue #1192), in the card's rows: a page or text in its 150 px sealed
 * frame, an image small, any other file as its name with Download; Unpin, with its preview, an operator's. Not drawn
 * where nothing is pinned.
 */
export function homePins(view) {
  const read = view?.data?.pins;
  if (read === undefined || read === null) return html``;
  if (read.unread) return wfCard({ title: HOME_WORDS.pinsTitle, body: html`<p class="wf-sys__l">${PINS_UNREAD_TEXT}</p>` });
  const pins = Array.isArray(read.pins) ? read.pins : [];
  // Every panel keeps its place (the card): nothing pinned is said, in the panel's frame.
  if (pins.length === 0 && !(read.unreadable > 0)) return wfCard({ title: HOME_WORDS.pinsTitle, body: html`<p class="wf-sys__l">${HOME_WORDS.pinsEmpty}</p>` });
  const acts = canAct(view);
  // An agent's page reads no file (its copy of the pins names each pin and where it points, never a byte of it).
  const files = view?.role !== "agent";
  const items = pins.map((pin) => {
    const subject = subjectOf(pin);
    // Issue #1356: its machine said that it no longer has the file: no frame that can only say so, and no link to nothing.
    const gone = files && pin.gone === true;
    const page = files && !gone && pin.type === "text/plain";
    const image = files && !gone && typeof pin.type === "string" && pin.type.startsWith("image/");
    const frameHref = page ? artifactFrameHref(subject, pin.name, pin.host) : null;
    const file = files && !gone && !page && !image;
    // The card's row: a page in its sealed frame, an image small, any other file as Download in the frame's place.
    const frame = page
      ? html`<span class="pin__f"><iframe class="pin__if" data-src="${frameHref}" sandbox="allow-scripts" referrerpolicy="no-referrer" title="${pin.name}" loading="lazy" data-artifact-frame data-asked-by="${frameHref.split("?")[1]}"></iframe></span>`
      : image ? html`<span class="pin__f"><img src="${artifactFileHref(subject, pin.name, pin.host)}" alt="${pin.name}" loading="lazy"></span>`
      : file ? html`<a class="link" href="${artifactFileHref(subject, pin.name, pin.host)}" download="${pin.name}">Download ${pin.name}</a>` : null;
    const follows = gone ? (pin.kind === "resident" ? "No longer kept: it shows again when the automation writes this page." : "No longer kept: its machine does not have the file any more.") : pin.kind === "resident" ? "Follows its latest copy." : "That one file, until its machine's retention removes it.";
    const open = !files || gone ? null : html`<a class="link" href="${page ? artifactPageHref(subject, pin.name, pin.host) : artifactFileHref(subject, pin.name, pin.host)}">Open</a>`;
    const unpin = acts ? ui.actForm({ action: "artifact-unpin", hidden: [["pin", pin.id]], label: "Unpin", kind: ["sm", "ghost"], icon: "minus" }) : null;
    return html`<li class="pin${page ? " pin--page" : image ? " pin--image" : file ? " pin--file" : gone ? " pin--gone" : ""}">${frame}<span><b>${pin.name}</b><small>${pinnedBy(pin)}, ${pin.host}. ${follows}</small></span><span class="tk__acts">${open}${unpin}</span></li>`;
  });
  const more = read.unreadable > 0 ? html`<p class="wf-sys__l">${read.unreadable} stored ${read.unreadable === 1 ? "pin" : "pins"} could not be read, and ${read.unreadable === 1 ? "is" : "are"} not drawn.</p>` : null;
  return wfCard({ title: HOME_WORDS.pinsTitle, sub: `${pins.length} of ${ARTIFACT_PINS_MAX}, the same on every console`, end: files ? html`<a class="link" href="${hrefOf("kept-pages")}">Kept pages</a>` : null, body: html`${items.length > 0 ? html`<ul class="pins">${items}</ul>` : null}${more}` });
}

/** The job ids of councils (`councilJobId`, worker/src/council-record.mjs). */
const COUNCIL_JOB_RE = /^council-[a-f0-9]{40}$/;
/** Each outcome's icon in What pi did (the card's: a question asked as Parked, a refusal as Refused). */
const ACTIVITY_ICONS = Object.freeze({ completed: "done", "awaiting-input": "parked", "awaiting-approval": "parked", refused: "refused", failed: "failed", cancelled: "cancel" });

/** What happened to a run, as What pi did says it: the outcome's glyph and a sentence naming the reference. */
function activityHtml(r, view) {
  // The card's bold reference, short; the runs themselves are on Runs (All activity).
  const name = r.target ?? r.jobId;
  const ref = shortRef(name) === name ? html`<b>${name}</b>` : html`<b title="${name}">${shortRef(name)}</b>`;
  const on = typeof r.host === "string" ? ` on ${r.host}` : "";
  const key = outcomeKey(r.outcome, r.reason);
  const council = r.ofCouncil === true;
  const glyph = council && key === "completed" ? "fleet" : ACTIVITY_ICONS[key] ?? "info";
  // A council's run is no work on the item (#1240): it looked at what another run asked there, and the question may still wait.
  const sentence = council ? html`${key === "completed" ? "A council looked at" : key === "refused" ? "A council did not run on" : key === "cancelled" ? "A council was stopped on" : "A council failed on"} ${ref}` : key === "completed" ? html`pi finished ${ref}` : key === "awaiting-input" ? html`pi asked about ${ref}` : key === "awaiting-approval" ? html`pi asked for approval on ${ref}` : key === "refused" ? html`Refused: ${ref}${on}` : key === "failed" ? html`${ref} failed${on}` : key === "cancelled" ? html`${ref} was cancelled` : html`${ref} ended`;
  return html`<li>${timeHtml(r.endedAt, view.now, { cls: "wf-act__t" })}${ui.icon(glyph, { size: "sm" })}<span>${sentence}</span></li>`;
}

/** Why a segment ended, as What pi did says it to an operator; the day's own end at 00:00 UTC is no news and has none. */
export const RESIDENT_ENDED_WORDS = Object.freeze({
  "segment-end": null, "hold-spent": "spent its day's money, so it goes on without its keys", restart: "was restarted", "restart-asked": "was restarted", "missed-heartbeat": "gave no sign of life in time, so its worker stopped it",
  "crash-loop": "kept stopping, so its worker left it stopped", "exit-2": "stopped, and asked to stay stopped", paused: "was paused", "kill-switch": "was stopped by Pause everything", "entry-changed": "was started again with its changed settings", "entry-removed": "was removed",
  "worker-stop": "stopped with its machine's worker", crashed: "stopped unexpectedly", "credential-expired": "was started again for a new forge token",
});
/** A segment that starts this soon after 00:00 UTC follows the day's end, and one this soon after another's end follows it: no news of its own. */
const RESIDENT_ROLLOVER_MS = 2 * 60_000;

/**
 * What the always-on automations did since `start`, for What pi did (the WorkHome card's "triage, always on, asked a question on its
 * page"): each start, each stop with its reason for an operator alone (a viewer reads no reason anywhere), and each open question. From
 * the residents and the waiting questions the page already reads; the Assistant, which no list draws, is not among them.
 */
function residentActs(view, start) {
  const rows = listedResidentsOf(view)?.rows ?? [];
  const names = new Set(rows.map((r) => r.name));
  const acts = [];
  const add = (at, name, words) => { if (Number.isFinite(at) && at >= start && at <= view.now) acts.push({ at, name, words }); };
  for (const r of rows) {
    const closed = (Array.isArray(r.segments) ? r.segments : []).map((s) => ({ from: Date.parse(s.startedAt), to: Date.parse(s.endedAt), host: s.host, reason: s.reason }));
    const all = [...closed, ...(r.segment ? [{ from: Date.parse(r.segment.startedAt), to: null, host: r.host }] : [])];
    for (const s of all) {
      const follows = closed.some((o) => o !== s && s.from >= o.to && s.from - o.to < RESIDENT_ROLLOVER_MS);
      if (s.from - start >= RESIDENT_ROLLOVER_MS && (!follows || view?.role !== "operator")) add(s.from, r.name, `started${follows ? " again" : ""}${typeof s.host === "string" ? ` on ${s.host}` : ""}`);
    }
    if (view?.role === "operator") for (const s of closed) { const words = Object.hasOwn(RESIDENT_ENDED_WORDS, s.reason ?? "") ? RESIDENT_ENDED_WORDS[s.reason] : "stopped"; if (words !== null) add(s.to, r.name, words); }
  }
  for (const p of Array.isArray(view?.data?.snapshot?.parked) ? view.data.snapshot.parked : []) if (typeof p?.resident === "string" && names.has(p.resident) && p.answered !== true) add(p.parkedAt, p.resident, "asked a question on its page");
  return acts;
}

/**
 * A fragment this console drew, as the words a person reads: its tags taken out and the five escapes `html` writes
 * turned back, so the template escapes them once again where the words are drawn.
 */
function plainText(fragment) {
  return String(fragment).replace(/<[^>]*>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
}

/** Always on: each resident's chip (state, questions, one line, machine), as the overview ordered them, 6 then +N. */
function alwaysOnHtml(view) {
  const v = overviewResidentsView(view);
  if (v === null) return null;
  const head = html`<h3 class="wf-h3">${HOME_WORDS.alwaysOn}</h3>`;
  if (!v.known) return html`${head}<p class="wf-sys__l">${v.text}</p>`;
  const residents = hrefTo(view, "residents", null, "fleet");
  const chips = v.chips.map((c) => {
    // Issue #1462: a To do is said as one, apart from its questions.
    const todos = c.todos ?? 0;
    const parts = [c.word, ...(c.asks - todos > 0 ? [plural(c.asks - todos, "question")] : []), ...(todos > 0 ? [plural(todos, "To do")] : [])];
    // The chip's line as words alone: the chip cuts it with an ellipsis, and an element inside (a time) would stand past
    // the panel's edge on a phone. Its machine once: a line that already names it is not followed by it again.
    const line = c.text ? plainText(c.text) : null;
    const host = typeof c.host === "string" && !(line ?? "").includes(c.host) ? c.host : null;
    const said = [...parts, ...(line ? [line] : []), ...(host ? [host] : [])].join(" · ");
    return html`<a class="chip tone-${c.tone}" href="${hrefTo(view, "resident", { name: c.name }, "fleet")}" title="${`${c.name}: ${said}`}">${ui.icon(c.glyph ?? "info", { size: "sm" })}<b>${c.name}</b><span>${said}</span></a>`;
  });
  const more = v.more > 0 ? html`<a class="link" href="${residents}">+${count(v.more)} in Always on</a>` : null;
  const notes = [...(v.unknown ? [OVERVIEW_RESIDENTS_UNKNOWN_TEXT] : []), ...(v.asksRead ? [] : [OVERVIEW_RESIDENTS_UNASKED_TEXT])];
  return html`${head}<div class="wf-chips">${chips}${more}</div>${notes.map((n) => html`<p class="wf-sys__l">${n}</p>`)}`;
}

/**
 * What pi did: today's runs (UTC) and what the always-on automations did, newest first, as sentences; under them Always on and, for an
 * operator, the agent writes today.
 */
export const homeActivity = homePanel(HOME_WORDS.activityTitle, (s, view) => {
  const day = s.runsDay ?? null;
  const start = Number.isFinite(view.now) ? Math.floor(view.now / DAY_MS) * DAY_MS : null;
  const runs = (Array.isArray(day?.runs) ? day.runs : []).filter((r) => r && typeof r.jobId === "string" && Number.isSafeInteger(r.endedAt) && start !== null && r.endedAt >= start && r.endedAt <= view.now);
  const acts = [...runs.map((r) => ({ at: r.endedAt, row: () => activityHtml(r, view) })), ...(start === null ? [] : residentActs(view, start)).map((a) => ({ at: a.at, row: () => html`<li>${timeHtml(a.at, view.now, { cls: "wf-act__t" })}${ui.icon("bolt", { size: "sm" })}<span><b>${a.name}</b>, always on, ${a.words}</span></li>` }))].sort((a, b) => b.at - a.at).slice(0, HOME_ACTIVITY_MAX);
  // Over a day read in part, or a history that may not reach back to the start of today, no "No run ended today."
  const partial = day !== null && day.partial === true;
  const floor = day !== null && !partial && Boolean(day.floor);
  const list = html`${acts.length > 0 ? html`<ol class="wf-act">${acts.map((a) => a.row())}</ol>` : null}${day === null ? html`<p class="wf-sys__l">${HOME_WORDS.activityUnread}</p>` : acts.length > 0 || partial || floor ? null : html`<p class="wf-sys__l">${HOME_WORDS.activityEmpty}</p>`}`;
  const note = partial ? html`<p class="wf-sys__l">${HOME_WORDS.activityPartial}</p>` : floor ? html`<p class="wf-sys__l">${HOME_WORDS.activityFloor}</p>` : null;
  const all = hrefTo(view, "runs");
  return wfCard({ title: HOME_WORDS.activityTitle, sub: HOME_WORDS.activitySub, body: html`${list}${note}${alwaysOnHtml(view)}${agentWritesLine(view)}${all === null ? null : html`<a class="link" href="${all}">${HOME_WORDS.allActivity}</a>`}` });
});

/** A day's short name in UTC ("Mon"), for the week's columns. */
const DAY_NAMES = Object.freeze(["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]);
const dayName = (date) => DAY_NAMES[new Date(`${date}T00:00:00Z`).getUTCDay()] ?? date;

/**
 * Each UTC hour's settled spend today as the card's bars (`wk-chart`), the hours so far, with each hour's amount on hover;
 * the 24 hours start 16 units in, so the first hour's label (centred, as the chart's text is) is not cut at the edge.
 */
function hourBars(hours) {
  const value = (v) => (Number.isSafeInteger(v) && v > 0 ? v : 0);
  const max = Math.max(1, ...hours.map(value));
  const hh = (h) => `${String(h).padStart(2, "0")}:00`;
  const cells = hours.map((v, h) => {
    const height = value(v) === 0 ? 0 : Math.max(3, Math.round((value(v) / max) * 96));
    return html`<g><title>${hh(h)} UTC: ${usd2(value(v), { spent: true })} settled</title>${height > 0 ? html`<rect class="b" x="${16 + h * 13}" y="${104 - height}" width="7" height="${height}" rx="2"/>` : null}</g>`;
  });
  const labels = [0, 6, 12, 18].map((h) => html`<text class="t" x="${19.5 + h * 13}" y="122">${hh(h)}</text>`);
  return html`<svg class="wk-chart" viewBox="0 0 336 128" role="img" aria-label="${`Settled spend by UTC hour today, from ${hh(0)} to ${hh(hours.length - 1)}`}">${cells}${labels}</svg>`;
}

/** The week's note, the card's, with the Timeline link. */
const weekNote = (view, bars = false) => {
  const timeline = hrefTo(view, "timeline");
  return timeline === null ? null : html`<p class="wf-sys__l">${bars ? HOME_WORDS.weekBars : ""}${HOME_WORDS.weekNote}<a class="link" href="${timeline}">Timeline</a>.</p>`;
};

/**
 * Last 7 days: the spend of each of the last 7 UTC days, the days Spend draws, under the bars of what was merged
 * on it (#1308); on Today (`?week=today`), the day's spend against its cap and its UTC hours as the card's bars, and the notes
 * that say where the number comes from and what was not read.
 */
/** How many logins Home's line names before it only counts the rest. */
const HOME_LOGINS = 4;
/** Separate "On plans" line for Home's spend panel (issue #1457): plan windows and list price, never added to Paid. */
export function homePlansLine(s, view, notionalMicros) {
  const all = s?.subscriptionAuth ? loginsOf(view) : null;
  const logins = all === null ? [] : loginsDrawn(all), shown = logins.length > HOME_LOGINS + 1 ? logins.slice(0, HOME_LOGINS) : logins;
  const planParts = [...shown.map((c) => `${planOf(all, c)}: ${planWindowSummary(c)}`), ...(shown.length < logins.length ? [`${logins.length - shown.length} more logins on Models`] : [])];
  const listPart = Number.isSafeInteger(notionalMicros) && notionalMicros > 0 ? `${usd2(notionalMicros, { spent: true })} at list price, not billed` : null;
  if (planParts.length === 0 && listPart === null) return null;
  const text = [...planParts, ...(listPart ? [listPart] : [])].join(" · ");
  return html`<p class="wf-sys__l">On plans: ${text}</p>`;
}

export const homeWeek = homePanel(HOME_WORDS.weekTitle, (s, view) => {
  const today = view.query?.week === "today";
  // The run summary's window stays as the week changes (issue #1476), as its own links keep the week.
  const runsWindow = typeof view.query?.window === "string" ? view.query.window : null;
  const seg = ui.seg([{ label: "7 days", href: hrefTo(view, "overview", { window: runsWindow }) ?? "/", on: !today }, { label: "Today", href: hrefTo(view, "overview", { week: "today", window: runsWindow }) ?? "/?week=today", on: today }], { label: "Days" });
  const spend = hrefTo(view, "insights");
  const end = spend === null ? null : html`<a class="link" href="${spend}">Spend</a>`;
  if (today) {
    const { amount, hours, notes } = spendTodayFacts(s, view);
    const todayNotional = Number.isSafeInteger(view.data?.weekSpend?.days?.at(-1)?.notionalMicros) ? view.data.weekSpend.days.at(-1).notionalMicros : null;
    const tot = amount === null
      ? html`<span><b>-</b> not known</span>`
      : amount.cap !== null
        ? html`<span><b>${moneyHtml(amount.micros, { spent: true })}</b> of ${moneyHtml(amount.cap)}</span>${amount.pct !== null ? html`<span><b>${count(Math.floor(amount.pct))}%</b> of the cap</span>` : null}`
        : html`<span><b>${moneyHtml(amount.micros, { spent: true })}</b> settled today</span>`;
    return wfCard({ title: HOME_WORDS.weekTitle, end, body: html`${seg}<p class="wk__tot">${tot}</p>${homePlansLine(s, view, todayNotional)}${hours === null ? null : hourBars(hours)}${notes.map((n) => html`<p class="wf-sys__l">${n}</p>`)}` });
  }
  const read = view.data?.weekSpend ?? null;
  const days = Array.isArray(read?.days) ? read.days.filter((d) => typeof d?.date === "string").slice(-7) : null;
  // Without the days there is no bar to stand a merge on: the one read holds both.
  if (days === null) return wfCard({ title: HOME_WORDS.weekTitle, end, body: html`${seg}<p class="wf-sys__l">${read?.unread === true ? HOME_WORDS.weekUnread : HOME_WORDS.weekNone}</p>` });
  const known = days.filter((d) => Number.isSafeInteger(d.settledMicros));
  const total = known.reduce((a, d) => a + d.settledMicros, 0);
  const weekNotional = days.reduce((a, d) => a + (Number.isSafeInteger(d.notionalMicros) && d.notionalMicros > 0 ? d.notionalMicros : 0), 0);
  // A day not known, read in part, or with a run of no settled amount makes the total a floor, as Spend says it.
  const floor = known.length < days.length || days.some((d) => d.settledFloor === true || (Number.isSafeInteger(d.unpriced) && d.unpriced > 0)) || read.partial === true;
  const about = !floor && days.some((d) => d.settledEstimated === true);
  const amountOf = (d) => (Number.isSafeInteger(d.settledMicros) ? usd2(d.settledMicros, { spent: true }) : "not known");
  // The bars (issue #1308): merged on each day. A 0 stands where none was, a dash where that is not known.
  const m = read.merged ?? null;
  const mergedOf = (d) => m?.days?.[d.date] ?? { merged: null, atLeast: false, passed: 0, passUnknown: 0 };
  const drawsBars = m?.state === "ready" && days.some((d) => mergedOf(d).merged !== null);
  const most = Math.max(1, ...days.map((d) => mergedOf(d).merged ?? 0));
  const mergedText = (d) => { const k = mergedOf(d); return k.merged === null ? "merges not known" : `${k.atLeast ? "≥" : ""}${k.merged} merged`; };
  const top = drawsBars ? 118 : 0;
  const cells = days.map((d, i) => {
    const x = 24 + i * 48, k = mergedOf(d), h = k.merged > 0 ? Math.max(4, Math.round((k.merged / most) * 96)) : 0;
    const bar = !drawsBars ? null : h === 0 ? html`<text class="s" x="${x}" y="112">${k.merged === null ? "-" : "0"}</text>` : html`<rect class="b" x="${x - 11}" y="${118 - h}" width="22" height="${h}" rx="4"/><text class="v" x="${x}" y="${112 - h}">${k.atLeast ? "≥" : ""}${k.merged}</text>`;
    return html`<g><title>${dayName(d.date)}: ${drawsBars ? `${mergedText(d)}, ` : ""}${amountOf(d)} spent</title>${bar}<text class="t" x="${x}" y="${top + 16}">${dayName(d.date)}</text><text class="s" x="${x}" y="${top + 34}">${Number.isSafeInteger(d.settledMicros) ? usd2(d.settledMicros, { spent: true }) : "-"}</text></g>`;
  });
  const label = `${drawsBars ? "Pull requests merged by day, and what each day cost" : "What each of the last 7 days cost"}: ${days.map((d) => `${dayName(d.date)} ${drawsBars ? `${mergedText(d)}, ` : ""}${amountOf(d)}`).join(", ")}`;
  const seen = days.map(mergedOf), mergedAll = seen.reduce((n, k) => n + (k.merged ?? 0), 0), passed = seen.reduce((n, k) => n + k.passed, 0);
  const mergedFloor = m?.partial === true || seen.some((k) => k.merged === null || k.atLeast);
  const least = (yes) => (yes ? "at least " : "");
  const mergedSaid = m?.state !== "ready" ? null
    : mergedAll === 0 && mergedFloor ? html`<span><b>-</b> merged, not known</span>`
    : html`<span><b>${least(mergedFloor)}${count(mergedAll)}</b> merged</span>${mergedAll === 0 ? null : passed === 0 && (mergedFloor || seen.some((k) => k.passUnknown > 0)) ? html`<span><b>-</b> on pi's first push, not known</span>` : html`<span><b>${least(mergedFloor || seen.some((k) => k.passUnknown > 0))}${count(passed)}</b> on pi's first push</span>`}`;
  // Why there is no bar at all, or what the bars miss, as Spend says it.
  const [, whyTitle, whyText] = OUTCOME_STATES[m?.state] ?? OUTCOME_STATES.unavailable;
  const mergedNote = m === null ? null : m.state !== "ready" ? html`<p class="wf-sys__l"><b>${whyTitle}.</b> ${whyText}</p>` : deliveredNote({ ...m, followedFromMs: m.followedFromMs ?? null });
  return wfCard({ title: HOME_WORDS.weekTitle, end, body: html`${seg}<p class="wk__tot">${mergedSaid}${known.length === 0 ? html`<span><b>-</b> spent, not known</span>` : html`<span><b>${floor ? "at least " : about ? "about " : ""}${moneyHtml(total, { spent: true })}</b> spent</span>`}</p>${homePlansLine(s, view, weekNotional > 0 ? weekNotional : null)}<svg class="wk-chart" viewBox="0 0 336 ${top + 42}" role="img" aria-label="${label}">${cells}</svg>${read.partial === true ? html`<p class="wf-sys__l">${HOME_WORDS.weekPartial}</p>` : null}${mergedNote}${weekNote(view, drawsBars)}` });
});

// ---- What ran, and what is next (issue #1476) ------------------------------------------------------------------------------

/** How the run summary draws each kind of item: a class of the design's (`.tp--*`), and a refusal as a dot. */
const RUNS_CLASS = Object.freeze({ ok: "tp--ok", run: "tp--run", parked: "tp--parked", failed: "tp--failed", held: "tp--held", wait: "tp--wait", refused: "rsum-ref" });
/** What the sentence counts of each kind (`timelineModel`'s row counts), in its order; jobs in line are named under Next. */
const RUNS_COUNTED = Object.freeze([["running", "running"], ["parked", "waiting for you"], ["completed", "done"], ["cancelled", "cancelled"], ["failed", "failed"], ["refused", "refused"], ["held", "held"]]);
/** The legend, as the card draws it, and the held slot the card's legend leaves out. */
const RUNS_KEY = Object.freeze([["lg--ok", "Done"], ["lg--run", "Running"], ["lg--parked", "Waits for you"], ["lg--failed", "Failed"], ["lg--ref", "Refused"], ["lg--hold", "Held"], ["lg--wait", "In line"]]);
/** A lane's height and where its bars sit in it (the card's rows: 6 px bars, 9 px apart, 6 from the top). */
const RUNS_LANE_PX = 9;
/** A job in line is a short dashed mark at its place right of now, as the card draws it, never a bar to the window's end. */
const RUNS_WAIT_PCT = 6;

const hhmm = (ms) => new Date(ms).toISOString().slice(11, 16);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** When the window starts, with its day where that is not now's ("15 Dec 15:39" at 24h). */
const sinceWords = (start, now) => (new Date(start).toISOString().slice(0, 10) === new Date(now).toISOString().slice(0, 10) ? hhmm(start) : `${new Date(start).getUTCDate()} ${MONTHS[new Date(start).getUTCMonth()]} ${hhmm(start)}`);
/** The future a window shows, in words: "the next 30 minutes", "the next 90 minutes", "the next 12 hours". */
const nextWords = (ms) => (ms >= 2 * 3_600_000 ? `the next ${Math.round(ms / 3_600_000)} hours` : `the next ${Math.round(ms / 60_000)} minutes`);
const runHrefOf = (view, id) => hrefTo(view, "run", { id });

/**
 * One row of bars (the card's `rsum__r`): the future shaded, the window's ticks, now, and each item a thin bar on its lane,
 * a refusal a dot, a park with its dotted tail to now, and a job in line a short mark at when it is due. An operator's bar
 * opens its run, its link named by the run's id alone (`RUN_ID_RE`), and says what it was in its `<title>`, shown on hover;
 * anyone else's draws the same bar with no words and no link. A park from before the window has no pill (the model's
 * `pill`), so its tail carries its title and its link, as the Timeline page draws it.
 */
function runsRowSvg(row, model, view, operator) {
  const lanes = Array.isArray(row.lanes) ? row.lanes : [];
  const height = RUNS_LANE_PX * Math.max(1, lanes.length) + RUNS_LANE_PX;
  const grid = model.axis.map((t) => html`<line class="tg" x1="${t.x}%" x2="${t.x}%" y1="0" y2="100%"/>`);
  const bars = lanes.flatMap((lane, k) => lane.map((it) => {
    const y = 6 + RUNS_LANE_PX * k;
    const cls = RUNS_CLASS[it.kind] ?? "tp--ok";
    const said = operator && typeof it.title === "string" ? it.title : null;
    const titled = said === null ? null : html`<title>${said}</title>`;
    // A job in line sits at when it is due (its `startAt`, now for one due already): the model pulls a waiting pill left so
    // its label fits, and Home draws no label. Every other bar is where and as wide as the model makes it, a pill never
    // narrower than one can hover (`PILL_MIN_PCT`).
    const x = it.kind === "wait" && Number.isFinite(it.startAt) ? Math.min(100 - RUNS_WAIT_PCT, Math.max(0, ((it.startAt - model.start) / (model.end - model.start)) * 100)).toFixed(2) : it.x;
    const w = it.kind === "wait" ? Math.min(Number(it.w), RUNS_WAIT_PCT) : Number(it.w);
    const tailed = it.kind === "parked" && it.tailX !== null && Number(it.tailX) < Number(model.nowX);
    const pill = it.kind !== "parked" || it.pill !== false;
    const shape = it.kind === "refused"
      ? html`<circle class="${cls}" cx="${x}%" cy="${y + 3}" r="4">${titled}</circle>`
      : pill ? html`<rect class="${cls}" x="${x}%" y="${y}" width="${w.toFixed(2)}%" height="6" rx="3">${titled}</rect>` : null;
    const tail = tailed ? html`<line class="tail" x1="${it.tailX}%" x2="${model.nowX}%" y1="${y + 3}" y2="${y + 3}">${pill ? null : titled}</line>` : null;
    const href = operator && typeof it.jobId === "string" && RUN_ID_RE.test(it.jobId) ? runHrefOf(view, it.jobId) : null;
    if (shape === null && tail === null) return null;
    return href === null ? html`${shape}${tail}` : html`<a href="${href}" aria-label="Open ${it.jobId}">${shape}${tail}</a>`;
  }));
  const future = model.current ? html`<rect class="tl-future" x="${model.nowX}%" y="0" width="${(100 - Number(model.nowX)).toFixed(2)}%" height="100%"/>` : null;
  const now = model.current ? html`<line class="tnow" x1="${model.nowX}%" x2="${model.nowX}%" y1="0" y2="100%"/>` : null;
  // A row whose bars open runs is a group of links, which `img` would hide from a screen reader (the Timeline's rule).
  const role = operator ? "group" : "img";
  return html`<svg class="rsum__r" height="${height}" role="${role}" aria-label="${row.key === null ? "No project" : row.label} runs">${future}${grid}${now}${bars}</svg>`;
}

/**
 * The axis under the rows: each tick's time, and now's cap. The half hours, the ticks near now and those near the right edge
 * drop on a narrow screen (`tax--wide`), where they would sit under the cap or past the edge.
 */
function runsAxisSvg(model) {
  const ticks = model.axis.filter((t) => t.label !== null).map((t) => {
    const half = new Date(t.at).getUTCMinutes() !== 0;
    const near = model.current && Math.abs(Number(t.x) - Number(model.nowX)) < 15;
    const edge = Number(t.x) > 90;
    return html`<text class="tax${half || near || edge ? " tax--wide" : ""}" x="${t.x}%" y="14" text-anchor="middle">${t.label}</text>`;
  });
  const cap = model.current ? html`<rect class="tnowcap" x="${model.nowX}%" y="2" width="46" height="18" rx="9" transform="translate(-23 0)"/><text class="tnowcap-t" x="${model.nowX}%" y="15" text-anchor="middle">${model.nowLabel}</text>` : null;
  return html`<span></span><svg class="rsum__r rsum__r--axis" height="24" aria-hidden="true">${ticks}${cap}</svg>`;
}

/**
 * The sentence under the rows: since when, how many runs in how many projects, each kind counted from every drawn row's own
 * counts (what fit in no lane among them), the rows past the cap counted apart, and what is next: the two jobs in line due
 * first, each by its job and what it waits for, as the Timeline page's titles say it.
 */
function runsSentence(model, now, operator) {
  const rows = model.rows;
  const count = (r, key) => (Number.isSafeInteger(r.counts?.[key]) ? r.counts[key] : 0);
  const total = (key) => rows.reduce((n, r) => n + count(r, key), 0);
  const runs = RUNS_COUNTED.reduce((n, [key]) => n + total(key), 0);
  // A project counts where something ran in the window, not where a job only waits in line.
  const projects = rows.filter((r) => r.key !== null && RUNS_COUNTED.some(([key]) => count(r, key) > 0)).length;
  const counted = RUNS_COUNTED.map(([key, word]) => [total(key), word]).filter(([n]) => n > 0).map(([n, word]) => `${n} ${word}`);
  // What is next names jobs and what they wait for, which are an operator's words as a bar's title is; anyone else reads the
  // counts. The two due first come first, and of two due alike the one with the lower id (`startAt` is now for one due already).
  const waits = operator ? rows.flatMap((r) => (Array.isArray(r.lanes) ? r.lanes.flat() : [])).filter((i) => i.kind === "wait" && typeof i.title === "string").sort((a, b) => (a.startAt ?? Infinity) - (b.startAt ?? Infinity) || String(a.jobId).localeCompare(String(b.jobId))) : [];
  const next = waits.slice(0, 2).map((i) => (typeof i.jobId === "string" && !i.title.includes(i.jobId) ? `${i.jobId}: ${i.title}` : i.title));
  const head = `Since ${sinceWords(model.start, now)}, ${plural(runs, "run")}${projects > 0 ? ` in ${plural(projects, "project")}` : ""}.`;
  // The rows past the cap are counted, not drawn: how many, and what they hold, which the Timeline draws.
  const cut = Number.isSafeInteger(model.rowsMore?.rows) && model.rowsMore.rows > 0 ? model.rowsMore : null;
  const more = cut === null ? "" : ` ${plural(cut.rows, "more project")}, with ${plural(cut.items, "more item")}, on the Timeline.`;
  // Each job in line its own sentence: a title has commas and semicolons of its own.
  const nextWords = next.map((t, k) => ` ${k === 0 ? "Next" : "Then"}: ${t.replace(/\.$/, "")}.`).join("");
  return html`<p class="rsum__sum"><b>${head}</b>${counted.length > 0 ? ` ${counted.join(", ")}.` : ""}${nextWords}${more}</p>`;
}

/**
 * Issue #1476, the WorkHome card's `p-wh-runs`: the run timeline as a summary under Where the work is. One row per project,
 * from the same model and the same reads as the Timeline page (`timelineModel` over the snapshot's runs of the day, its
 * running and waiting jobs and its parks), 1h, 3h (Home's own) and 24h in its head (`?window=`, Home's own parameter: Home
 * answers a timeline's `zoom` with the Timeline page, #1356), and Timeline opening the full chart at the same window. What
 * was not read is said by the Timeline page's own rule, and a quiet window says so and still draws what is in line.
 */
export const homeRuns = homePanel(HOME_WORDS.runsTitle, (s, view) => {
  if (!Number.isFinite(view.now)) return wfCard({ title: HOME_WORDS.runsTitle, body: html`<p class="wf-sys__l">${snapshotMissingText(view)}</p>` });
  const operator = view.role === "operator";
  const zoom = typeof view.query?.window === "string" && HOME_RUNS_ZOOMS.includes(view.query.window) ? view.query.window : HOME_RUNS_ZOOM;
  const projects = projectsByJob(s);
  const parked = (Array.isArray(s.parked) ? s.parked : []).map((p) => ({ ...p, project: typeof p?.project === "string" ? p.project : projects.get(p?.jobId) ?? null }));
  const model = timelineModel({ now: view.now, zoom, rows: "project", runs: s.runsDay ?? [], active: Array.isArray(s.active) ? s.active : [], hostJobs: hostsOf(s), waiting: s.waiting ?? null, parked });
  // The Timeline page's read rule (`overviewTimeline`): each read that was not whole says so, and the quiet line only over a
  // run history, a waiting read and the running jobs all read whole.
  const runsRead = s.runsDay !== null && typeof s.runsDay === "object" && Array.isArray(s.runsDay.runs);
  const runsWhole = runsRead && s.runsDay.partial !== true;
  const w = waitingOf(s);
  const notes = [
    runsRead ? null : UNREAD.runs,
    w === null ? UNREAD.waiting : waitingFloor(w)?.text ?? null,
    activeUnread(s) ? unaskedQueuesText(s) ?? UNREAD.activeTimeline : null,
    runsRead && s.runsDay.partial === true ? UNREAD.runsPartial : null,
    runsRead && s.runsDay.floor ? UNREAD.runsFloor : null,
  ].filter(Boolean);
  const quiet = model.empty && runsWhole && w !== null && waitingFloor(w) === null && !activeUnread(s);
  const week = view.query?.week === "today" ? "today" : null;
  const seg = ui.seg(HOME_RUNS_ZOOMS.map((z) => ({ label: z, href: hrefTo(view, "overview", { window: z === HOME_RUNS_ZOOM ? null : z, week }), on: z === zoom })), { label: "Window" });
  const timeline = hrefTo(view, "timeline", { zoom: zoom === TIMELINE_DEFAULTS.zoom ? null : zoom });
  const end = html`${seg}${timeline === null ? null : html`<a class="link" href="${timeline}">${HOME_WORDS.runsTimeline}</a>`}`;
  const sub = `since ${sinceWords(model.start, view.now)} UTC, and ${nextWords(model.end - view.now)}`;
  // A project id is up to 32 characters: its column grows to the longest tag up to a cap, and an id past the cap is cut with
  // an ellipsis inside its tag (the whole id in its title and in the row's aria-label), so it never runs over the bars. A tag
  // that wrapped instead would turn an id of 11 characters into a column of letters.
  const rows = model.rows.map((row) => html`<span class="rsum__lbl">${row.key === null ? html`<span class="wf-sys__l">no project</span>` : ptagHtml(row.label, s, { cut: true })}</span>${runsRowSvg(row, model, view, operator)}`);
  const key = html`<p class="keyrow">${RUNS_KEY.map(([cls, word]) => html`<span><i class="lg ${cls}"></i>${word}</span>`)}</p>`;
  const body = html`${rows.length > 0 ? html`<div class="rsum">${rows}${runsAxisSvg(model)}</div>${runsSentence(model, view.now, operator)}` : quiet ? html`<p class="wf-sys__l">${UNREAD.timelineQuiet}</p>` : null}${notes.map((n) => html`<p class="wf-sys__l rsum__note">${n}</p>`)}${rows.length > 0 ? key : null}`;
  return wfCard({ title: HOME_WORDS.runsTitle, sub, end, body });
});

/** The most characters of a plan's words its line on Home holds; its roadmap has them whole. */
export const HOME_PLAN_WORDS_MAX = 160;
const planWords = (goal) => {
  const line = goal.replace(/\s+/g, " ").trim();
  const chars = [...line];
  if (chars.length > HOME_PLAN_WORDS_MAX) return `${chars.slice(0, HOME_PLAN_WORDS_MAX - 1).join("").trimEnd()}…`;
  return /[.!?…]$/.test(line) ? line : `${line}.`;
};
/** A task of a plan whose issue is not made, in the words its place in a sentence takes (`PLAN_TASK_STATES`). */
const UNMADE_WORDS = Object.freeze({ asked: "its issue is not made yet", taken: "its issue is being made", refused: "its issue was not made", unknown: "whether its issue was made is not known" });

/**
 * Issue #1645: the open plan with the nearest date over every project (`openPlans`), in one line: an operator reads its words, its
 * date, how many of its tasks are done, its slack and its first task that is not done, with that task's state as Now's rows say it;
 * everyone else how many are done, and no word nor date. No open plan with a date, no line. What was not read is said.
 */
function planLine(s, view, { refHtml, stateOf }) {
  const read = view.data?.openPlans ?? null;
  if (read === null) return null;
  if (read.unreadable) return html`<p class="wf-sys__l">${HOME_WORDS.plansUnread}</p>`;
  const plan = (Array.isArray(read.plans) ? read.plans : []).find((p) => p.by !== null) ?? null;
  const unread = Array.isArray(read.unread) ? read.unread : [];
  const missing = unread.length === 0 ? null : html`<p class="wf-sys__l">${unread.length > 3 ? `The plans of ${plural(unread.length, "project")}` : `${unread.join(", ")}: the plans`} could not all be read, so ${plan === null ? "whether one is open is not known" : "one with a nearer date may be missing"}.</p>`;
  if (plan === null) return missing;
  const roadmap = html`<a class="link" href="${hrefOf("project-roadmap", { id: plan.project })}">Its roadmap</a>`;
  const done = `${count(plan.done)} of ${count(plan.tasks)} done`;
  if (view.role !== "operator" || typeof plan.goal !== "string") return html`<p class="wf-goal">${ui.icon("flag", { size: "sm" })}<span><b>${plan.project}'s plan:</b> ${done}. ${roadmap}</span></p>${missing}`;
  const { first } = plan;
  // "Not started" only where the lanes were read whole; else what the task's state is is not said to be known.
  const state = first?.ref ? stateOf(first.ref) ?? (s.work?.read === "whole" ? "not started" : "whether it started is not known") : null;
  const next = first === null ? null : first.ref === null ? ` First: task ${first.n}, ${UNMADE_WORDS[first.state] ?? UNMADE_WORDS.unknown}.` : html` First: ${refHtml(plan.project, first.ref)}, ${state}.`;
  return html`<p class="wf-goal">${ui.icon("flag", { size: "sm" })}<span><b>${plan.project}'s plan, by ${goalDays({ dates: [plan.by] }, view.now)}:</b> ${planWords(plan.goal)} ${done}, ${slackWords({ got: plan.slack })}.${next} ${roadmap}</span></p>${missing}`;
}

/** Coming up: the jobs in line (the oldest first, with what holds each), what is next on the roadmaps, each one's Now, and the open plan with the nearest date. */
export const homeNext = homePanel(HOME_WORDS.nextTitle, (s, view) => {
  const ctx = waitContextOf(s, view.role, view.now, view.data?.loginText);
  // The jobs in line as the waiting read gave them; one that failed is said, one not asked says nothing.
  const w = waitingOf(s);
  const lineUnread = s.waiting !== undefined && s.waiting !== null && w === null;
  const waiting = (w === null ? [] : w.rows).filter((r) => r && typeof r.jobId === "string").slice(0, HOME_NEXT_MAX);
  const lineRows = waiting.map((r) => {
    const short = ((ex) => (ex === null ? null : waitShort(ex)))(explainWait(r, ctx));
    return html`<li>${ptagHtml(r.project, s)}<span><b>${COUNCIL_JOB_RE.test(r.jobId) ? "A council" : r.jobId}</b><small>in line${short ? `: ${short}` : ""}</small></span></li>`;
  });
  const read = view.data?.roadmapNow ?? null;
  const rows = Array.isArray(read?.rows) ? read.rows : [];
  // Each project's references short by its own members (issue #1291), as Projects says them.
  const projects = Array.isArray(s.projects?.projects) ? s.projects.projects : [];
  const membersOf = (id) => (projects.find((p) => p?.id === id)?.members ?? []).map((m) => (typeof m === "string" ? m : m?.label));
  const refHtml = (project, r) => {
    const shown = shortRefOf(r, membersOf(project));
    return shown === r ? html`<span class="code">${r}</span>` : html`<span class="code" title="${r}">${shown}</span>`;
  };
  const byItem = s.work?.byItem ?? {};
  // A task its council has stands in the Needs you lane and waits for no person yet, so it is not said to wait for you.
  const council = new Set([...itemStatuses(s, [], null, null, view.now)].filter(([, status]) => statusWordOf(status) === "council").map(([ref]) => ref.toLowerCase()));
  const stateOf = (r) => { const lane = byItem[String(r).toLowerCase()]; return lane === "you" && council.has(String(r).toLowerCase()) ? WITH_COUNCIL : HOME_LANES[lane]?.state ?? null; };
  const nextRows = rows.flatMap((row) => (Array.isArray(row.next) ? row.next : []).slice(0, 1).map((r) => ({ project: row.project, r }))).slice(0, HOME_NEXT_MAX);
  const nextHtml = nextRows.map(({ project, r }) => html`<li>${ptagHtml(project, s)}<span><b>${refHtml(project, r)}</b><small>${stateOf(r) ?? `next on ${project}'s roadmap`}</small></span></li>`);
  const nowHtml = rows.map((row) => {
    const now = Array.isArray(row.now) ? row.now : [];
    const said = now.length === 0 ? "nothing in Now" : html`${now.slice(0, 3).map((r, i) => html`${i ? ", " : null}${refHtml(row.project, r)}${stateOf(r) ? ` ${stateOf(r)}` : null}`)}${now.length > 3 ? ` and ${now.length - 3} more` : null}`;
    return html`<li>${ptagHtml(row.project, s)}<span><b>Now</b><small>${said} · <a class="link" href="${hrefOf("project-roadmap", { id: row.project })}">Its roadmap</a></small></span></li>`;
  });
  const timeline = hrefTo(view, "timeline");
  const end = timeline === null ? null : html`<a class="link" href="${timeline}">Timeline</a>`;
  const first = html`${lineRows.length + nextHtml.length > 0 ? html`<ul class="wf-next">${lineRows}${nextHtml}</ul>` : null}${lineUnread ? html`<p class="wf-sys__l">${HOME_WORDS.lineUnread}</p>` : w !== null && w.rows.length === 0 && nextHtml.length === 0 ? html`<p class="wf-sys__l">${HOME_WORDS.nextEmpty}</p>` : null}`;
  const now = read?.unreadable ? html`<p class="wf-sys__l">${HOME_WORDS.roadmapsUnread}</p>` : nowHtml.length > 0 ? html`<h3 class="wf-h3">${HOME_WORDS.nextNow}</h3><ul class="wf-next">${nowHtml}</ul>` : null;
  return wfCard({ title: HOME_WORDS.nextTitle, sub: HOME_WORDS.nextSub, end, body: html`${first}${now}${planLine(s, view, { refHtml, stateOf })}` });
});
