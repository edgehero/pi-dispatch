/**
 * Home (issue #1706, the WorkHomeCalm card): one question, what needs me and are we getting there. A line to type the next task in, the first
 * request to answer here, the goals, the lanes as numbers, today as bars, the pins, what pi suggests and the week. Each function of the Home it
 * replaces (#1356) that is not drawn here has its page: what runs now is on Tasks, what pi did on Runs, what comes up on the Timeline and the
 * roadmaps, the always-on automations and the machines on System.
 *
 * Where a panel draws what another page draws (Needs you's list, the goals, the pins, the timeline, the day's spend), it calls the same reads
 * and words, so two pages cannot say different things of one fact.
 */
import { OUTCOME_STATES } from "./outcome-parts.mjs";
import { deliveredNote } from "./spend-parts.mjs";
import { html } from "../html.mjs";
import { loginsDrawn, loginsOf, planOf } from "./logins.mjs";
import * as ui from "../kit.mjs";
import { WORK_LANES } from "@edgehero/pi-dispatch/work-lanes";
import { artifactFileHref, artifactFrameHref, artifactPageHref } from "../../artifact-links.mjs";
import { ASK_FIRST_WORDS } from "../ask-first-words.mjs";
import { AWAY_LINES, failedSince, SINCE_MOST_MS, SINCE_QUERY } from "../../last-here.mjs";
import { shortItem } from "../../words.mjs";
import { requestsTodayLines } from "../requests-today.mjs";
import { hrefOf } from "../addresses.mjs";
import { faultOverLines } from "./fault.mjs";
import { homeHealthLine } from "./home-health.mjs";
import { homeSignInLines } from "./sign-in-lines.mjs";
import { mainRowsFor } from "../../main-check-view.mjs";
import { homeMainLine, mainFactsOf } from "./main-check.mjs";
import { usd2 } from "../../panel.mjs";
import { markHtml } from "../needs-you.mjs";
import { dayWords, goalSlackWords } from "../goal-part.mjs";
import { dayLine, goalCalled, goalMark, goalRow, isDone, isLate, stateOf } from "../goals-draw.mjs";
import { workItemOfRun } from "../../work-view.mjs";
import { RUN_ID_RE, canAct, count, moneyHtml, plural, snapshotMissingText, unaskedQueuesText, waitingFloor, timeHtml } from "./common.mjs";
import { TIMELINE_DEFAULTS, timelineModel } from "../timeline.mjs";
import { UNREAD, activeUnread, hostsOf, hrefTo, needsCountOf, needsNotes, needsOf, overviewHeadline, projectsByJob, waitingOf, waitsNeedingAPerson } from "./overview.mjs";
import { HOME_LANES, ptagHtml, wfCard } from "./frame.mjs";
import { awayLead } from "./host-away.mjs";
import { NEEDS_WORDS_OF_PAGE, askFirst, askNext, decisionNotes, decisionsMissing, goalsHeldIds, queueOf } from "./needs.mjs";
import { PINS_UNREAD_TEXT, pinStays, pinnedBy, subjectOf } from "./pins.mjs";
import { LOOK_WORDS, answerersOf, anyAnswerer } from "./looks-along.mjs";
import { asksSuggestion } from "./runs.mjs";
import { planShort, planTone } from "./plan-use.mjs";
import { planWatchLines } from "./plan-watch.mjs";
import { suggestionLead } from "./dispatcher-starts.mjs";

const capital = (text) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

/** Each panel's own words, exported for the ledger and the tests. */
export const HOME_WORDS = Object.freeze({
  flowTitle: "Where the work is",
  flowUnread: "The lanes could not be read, so where the work is is not known. The next refresh tries again.",
  flowPartial: "Part of the work could not be read, so a lane may hold more.",
  youTitle: "Needs you",
  youViewer: "Waits for a person",
  allTasks: "All on Tasks",
  ...ASK_FIRST_WORDS,
  goalsTitle: "Goals",
  goalsNone: "No goals yet. Say what this works toward, and each task counts for it.",
  goalsNoneViewer: "No goals yet.",
  goalsProven: "Every goal is proven.",
  goalsUnread: "The goals could not be read. The next refresh tries again.",
  suggestTitle: "pi suggests",
  suggestAsk: "Answer what runs keep asking",
  suggestRead: "Read the draft",
  suggestDraft: "Draft a fix",
  suggestUnread: "What learning automations suggest could not be read, so whether one waits is not known. The next refresh tries again.",
  pinsTitle: "Pinned",
  pinGone: "No longer kept",
  weekTitle: "Last 7 days",
  weekLink: "The week",
  weekUnread: "The spend by day could not be read.",
  weekNone: "What each day paid is not known here.",
  weekPartial: "Part of the spend history could not be read, so a day may show less than it paid.",
  runsTitle: "Today",
  runsList: "What pi did",
  runsTimeline: "Timeline",
  runsQuiet: "Nothing ran in this time, and nothing is in line.",
  awayList: "All that pi did",
  awayMergedUnread: "What was merged could not be read.",
  awayGoalsUnread: "Whether a goal was completed or proven could not be read.",
});

/** Issue #1476: the windows Home's run timeline offers, and its own, which the Timeline page's default (24h) is not. */
export const HOME_RUNS_ZOOMS = Object.freeze(["1h", "3h", "24h"]);
export const HOME_RUNS_ZOOM = "3h";

/** `words` to who is signed in, by what they said to be called in the setup talk (issue #1762), else by the name they sign in with. */
export function calledTo(words, session, names = null) {
  const own = typeof session?.name === "string" && session.name !== "" ? session.name : null, name = own !== null && Object.hasOwn(names ?? {}, own) ? names[own] : own;
  return name === null ? words : `${words}, ${name}`;
}

/**
 * Home's greeting (the card's heading): the part of the day by the console's clock, which is UTC on every page (a page
 * is drawn on the server, which knows no reader's zone), and the signed-in name where the session has one.
 */
export function homeGreeting(session, now, names = null) {
  const hour = Number.isFinite(now) ? new Date(now).getUTCHours() : null;
  const part = hour === null ? "Hello" : hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  return calledTo(part, session, names);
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
 * `p-whc-work`, Where the work is: the six lanes of #1309 as one strip, each its count alone, and each opens the board. Needs you is the one
 * number (`needsCountOf`), the sidebar's too, everything that waits for a person, so there are never two. Under them only what is wrong and
 * stands on no other panel: a default branch that is red, a health target that is off, a fault, a login to sign in to again (#1756); all that is fine says nothing.
 */
export const homeFlow = homePanel(HOME_WORDS.flowTitle, (s, view) => {
  const block = s.work ?? null;
  const mains = homeMainLine(mainFactsOf(view), { now: view.now, viewer: view.role !== "operator", projectOf: (r) => (Array.isArray(s.projects?.projects) ? s.projects.projects : []).find((p) => mainRowsFor({ rows: [r] }, p?.members).length > 0)?.id ?? null });
  const wrong = html`${mains}${homeHealthLine(view.data?.healthByProject, view.now)}${s.subscriptionAuth ? planWatchLines(view) : null}${faultOverLines(view)}${homeSignInLines(view, waitsNeedingAPerson(s, view.now))}`;
  const frame = (body) => html`<div class="wf-card fl" role="region" aria-label="${HOME_WORDS.flowTitle}">${body}${wrong}</div>`;
  // A snapshot not asked for the lanes (no block) says nothing of them; one whose read failed says so (never a 0).
  if (block === null) return String(wrong) === "" ? html`` : frame(null);
  if (block.read === "unreadable" || block.lanes === null || typeof block.lanes !== "object") return frame(html`<p class="wf-sys__l">${HOME_WORDS.flowUnread}</p>`);
  const need = needsCountOf(needsOf(s, { now: view.now }));
  const steps = WORK_LANES.map((lane) => {
    const w = HOME_LANES[lane];
    const n = lane !== "you" ? count(block.lanes[lane]?.count ?? 0) : need === null ? "-" : `${need.atLeast ? "\u2265" : ""}${count(need.count)}`;
    // A lane opens on the board (#1357), and Needs you its own tab, which has all of it.
    const href = lane === "you" ? hrefTo(view, "parked") ?? "/parked" : `${hrefTo(view, "tasks", lane === "done" ? { all: lane } : null) ?? "/tasks"}#lane-${lane}`;
    return html`<a class="fl__s tone-${w.tone}${lane === "you" && view.role !== "viewer" ? " fl__s--you" : ""}" href="${href}"><span class="fl__l">${ui.icon(w.icon, { size: "sm" })}${lane === "you" && view.role !== "operator" ? (view.role === "viewer" ? LOOK_WORDS.lane : HOME_WORDS.youViewer) : w.name}</span><b>${n}</b><span class="fl__t" aria-hidden="true"></span></a>`;
  });
  // What runs on no task (a schedule's or a folder's run) is on no lane, so Working alone would say less than runs. Not over lanes read in part.
  const offTask = block.read === "whole" ? (Array.isArray(s.active) ? s.active : []).filter((row) => typeof row?.jobId === "string" && workItemOfRun(row) === null).length : 0;
  const beside = offTask === 0 ? null : html`<p class="wf-sys__l">${plural(offTask, "run")} at work with no task. <a class="link" href="${hrefTo(view, "runs") ?? "/runs"}">Runs</a></p>`;
  return frame(html`<div class="fl__row">${steps}</div>${beside}${block.read === "partial" ? html`<p class="wf-sys__l">${HOME_WORDS.flowPartial}</p>` : null}`);
});

/**
 * `p-whc-you`, Needs you: the first request, to answer here, two more as lines and the rest a number, of the list Tasks has (`queueOf`), so the two
 * can't say different things. One line where nothing waits, and never that where something could not be read.
 */
export const homeYou = homePanel(HOME_WORDS.youTitle, (s, view) => {
  const got = queueOf(view);
  const operator = view.role === "operator";
  const W = HOME_WORDS;
  const { need, items, counted, first, next } = got;
  const title = operator ? W.youTitle : answerersOf(view).length > 0 ? `Waits for ${anyAnswerer(view)}` : W.youViewer;
  const notes = html`${decisionNotes(got)}${needsNotes(s, view, need, items, { brief: true })}`;
  if (first === null) {
    const short = need.unread.length > 0 || s.work?.read !== "whole" || counted === null || counted.atLeast || decisionsMissing(got);
    const good = !short && !need.noWorker;
    // Issue #1734: who looks along has nothing to do here, so nothing that waits is no news to them.
    if (good && view.role === "viewer" && String(notes) === "") return html``;
    return html`<div class="wf-card hm-none"><p class="tln__h tone-${good ? "ok" : "attention"}">${good ? ui.mark("ready") : markHtml("failed")}<span>${short ? NEEDS_WORDS_OF_PAGE.emptyRead : need.noWorker ? NEEDS_WORDS_OF_PAGE.emptyStopped : operator ? NEEDS_WORDS_OF_PAGE.emptyTitle : NEEDS_WORDS_OF_PAGE.emptyViewer}</span></p>${notes}</div>`;
  }
  const all = html`<a class="cl-more" href="${hrefTo(view, "parked") ?? "/parked"}">${counted === null || (counted.count < 2 && !counted.atLeast) ? W.allTasks : counted.atLeast ? `At least ${count(counted.count)} on Tasks` : `All ${count(counted.count)} on Tasks`}</a>`;
  if (view.role === "viewer") return wfCard({ title, sub: LOOK_WORDS.nothing, body: html`${askNext(view, [first, ...next], { since: true })}${all}${notes}` });
  return wfCard({ title, body: html`${askFirst(view, first)}${askNext(view, next)}${all}${notes}` });
});

/** How many goals with subgoals Home draws as rows, and how many goals after them as lines. */
export const HOME_GOALS = 2;

/**
 * The goals in the list's own order, those of nobody first; null where they could not be read, or there are none to read. A proven goal has left
 * Home (issue #1723): `proven` says that there is one. `held` is the goal that was completed last and is on its way to proven, for a line of its own.
 */
function homeGoalsOf(view) {
  const got = view.data?.goals ?? null;
  if (got === null || !Array.isArray(got.goals)) return null;
  const by = new Map(got.goals.map((g) => [g.id, g]));
  const under = new Set(got.goals.flatMap((g) => g.subgoals));
  const open = got.goals.filter((g) => g.ended === undefined && g.state !== "proven");
  const tops = open.filter((g) => !under.has(g.id) && !isDone(g));
  const first = [...tops.filter((g) => g.subgoals.length > 0), ...tops.filter((g) => g.subgoals.length === 0)].slice(0, HOME_GOALS);
  const firstDay = (g) => g.day ?? g.days?.[0] ?? "9999";
  const rest = open.filter((g) => !first.includes(g) && !isDone(g)).sort((a, b) => firstDay(a).localeCompare(firstDay(b)));
  const held = open.filter(isDone).sort((a, b) => b.steps.completed.at - a.steps.completed.at)[0] ?? null;
  return { by, open, first, rest, held, proven: got.goals.some((g) => g.state === "proven" && g.ended === undefined) };
}

/** `p-whc-goals`, Goals: the first ones with their day, projects, slack and a mark for each subgoal, then the ones whose day comes first as lines. */
export function homeGoals(view) {
  const W = HOME_WORDS;
  const s = view?.data?.snapshot ?? null;
  const got = view.data?.goals ?? null;
  const operator = view.role === "operator";
  const all = html`<a class="link" href="${hrefOf("goals")}">All</a>`;
  if (got === null) return html``;
  const goals = homeGoalsOf(view);
  if (goals === null) return wfCard({ title: W.goalsTitle, end: all, body: html`<p class="wf-sys__l">${W.goalsUnread}</p>` });
  if (goals.open.length === 0 && view.role === "viewer" && !goals.proven) return html``;
  if (goals.open.length === 0) return wfCard({ title: W.goalsTitle, end: got.goals.length > 0 ? all : null, body: html`<p class="wf-sys__l">${goals.proven ? W.goalsProven : operator ? W.goalsNone : W.goalsNoneViewer}</p>${canAct(view) ? html`<div class="tk__acts">${ui.btn({ href: `${hrefOf("goals", { form: "new" })}#p-wgl-new`, kind: ["sm"], icon: "plus", label: "New goal" })}</div>` : null}` });
  const { today } = got;
  const tag = (id) => ptagHtml(id, s);
  const lines = [...goals.rest.slice(0, HOME_GOALS + (HOME_GOALS - goals.first.length)), ...(goals.held === null ? [] : [goals.held])].map((g) => ({
    mark: goalMark(stateOf(g), operator), title: goalCalled(g, operator, today), href: hrefOf("goal", { id: g.id }),
    small: html`${g.projects.slice(0, 1).map(tag)}${g.projects.length > 1 ? html`<span>+${count(g.projects.length - 1)}</span>` : null}${!isDone(g) && !isLate(g) && !(operator && g.name !== null) && g.day ? null : html`<span>${isDone(g) ? dayLine(g, today, { by: "" }) : g.day !== null && g.day !== undefined ? isLate(g) ? dayLine(g, today, { by: "" }).trim() : dayWords(g.day, today) : "No day"}</span>`}`,
  }));
  return wfCard({ title: W.goalsTitle, end: all, body: html`${goals.first.length === 0 ? null : html`<ul class="gl-rows">${goals.first.map((g) => goalRow(g, { by: goals.by, operator, today, tag }))}</ul>`}${ui.lineList(lines)}` });
}

/**
 * The line under the greeting: what is wrong first (no machine works, one does not answer), else the goal that is late or ends first and what it
 * needs from a person. With no goal that has a day, and where something could not be read, it says what the overview's headline says.
 */
export function homeHeadline(view) {
  const s = view?.data?.snapshot ?? null;
  if (s === null) return overviewHeadline(view);
  const got = queueOf(view);
  const goals = homeGoalsOf(view);
  const dated = goals === null ? [] : goals.open.filter((g) => !isDone(g) && (g.day ?? g.days?.[0] ?? null) !== null).sort((a, b) => Number(isLate(b)) - Number(isLate(a)) || (a.day ?? a.days[0]).localeCompare(b.day ?? b.days[0]));
  if (!got.need.read || got.need.noWorker || got.counted === null || dated.length === 0) return overviewHeadline(view);
  const operator = view.role === "operator";
  const [goal] = dated;
  const machine = got.items.find((it) => it.kind === "doctor" && it.short) ?? null;
  const name = operator && goal.name !== null ? goal.name : "The goal whose day comes first";
  const late = isLate(goal);
  const onTime = !late && goal.slack.days !== null;
  const stands = `${name}: ${onTime ? "on time, " : ""}${goalSlackWords(goal.slack)}.`;
  const held = got.items.filter((it) => goalsHeldIds(view, it).includes(goal.id)).length;
  const n = got.counted.count;
  const least = got.counted.atLeast ? "at least " : "";
  const by = operator ? "you" : "a person";
  const needs = held > 0 ? `It waits for ${held === 1 ? "one answer" : `${count(held)} answers`} from ${by}.`
    : n > 0 ? `${capital(`${least}${plural(n, "request")}`)} ${n === 1 && least === "" ? "needs" : "need"} ${by}.` : got.counted.atLeast ? "" : `Nothing needs ${by}.`;
  const away = awayLead(view);
  return html`${away === null ? null : html`${away} `}${machine === null ? null : `${capital(String(machine.short))}. `}${stands} ${needs}`;
}

/** How many of what pi suggests Home draws: the first with its reason, the others as lines; the rest are on their own automations' pages. */
export const HOME_SUGGESTIONS = 3;
/**
 * `p-whc-tips`, pi suggests, an operator's: first the question its runs keep asking that pi drafted a fix for, or can (issue #1314,
 * `asksSuggestion`), whose button opens the group on Zero touch, where the draft is read and every write is confirmed; then the automations a
 * learning automation suggested (#1268), the newest first. With nothing to suggest it is not there, and one that could not be read is said.
 */
export function homeSuggest(view) {
  if (view?.role !== "operator") return html``;
  const W = HOME_WORDS, s = asksSuggestion(view);
  const got = view.data?.suggestions ?? null;
  const list = Array.isArray(got?.rows) ? got.rows : [];
  const unread = got?.unreadable ? html`<p class="wf-sys__l">${W.suggestUnread}</p>` : null;
  const asks = () => {
    const { group: g, ready } = s;
    const said = `${g.name === null ? "A question that has no name yet" : `"${g.name}"`} came up in ${plural(g.asked.runs, "run")}${g.repo === null ? "" : ` of ${g.repo}`} this week. ${ready ? "pi drafted a sentence for the instructions." : "pi can draft a sentence for the instructions, as a paid run you confirm."}`;
    return html`<p class="ask1__s">${W.suggestAsk}</p><p class="ask1__t">${said}</p><div class="tk__acts">${ui.btn({ href: `${hrefOf("zero-touch", { days: "7" })}#p-wzc-asks`, kind: ["sm"], label: ready ? W.suggestRead : W.suggestDraft })}</div>`;
  };
  if (s === null && list.length === 0) return unread === null ? html`` : wfCard({ title: W.suggestTitle, body: unread });
  const rest = s === null ? list.slice(1) : list;
  const lines = rest.slice(0, HOME_SUGGESTIONS - 1).map((p) => ({ mark: "clock", title: p.title, href: `${hrefOf("watch")}#p-wwc-sug` }));
  const more = rest.length - lines.length;
  return wfCard({ title: W.suggestTitle, body: html`<div class="ask1" data-slot-here>${s === null ? suggestionLead(view, list[0].dispatcher, list[0]) : asks()}</div>${ui.lineList(lines)}${more > 0 ? html`<a class="cl-more" href="${hrefOf("watch")}#p-wwc-sug">${count(more)} more</a>` : null}${unread}` });
}

/** How many pins Home draws; the rest are on All kept pages. */
export const HOME_PINS = 5;
/**
 * `p-whc-pins`, Pinned: the pins, the same on every console (issue #1192), each a small picture with its name: a page or text in its sealed frame,
 * an image itself, any other file its kind. Who pinned it and how long it stays are on hover, and Unpin is on All kept pages. Not there where
 * nothing is pinned.
 */
export function homePins(view) {
  const read = view?.data?.pins;
  if (read === undefined || read === null) return html``;
  if (read.unread) return wfCard({ title: HOME_WORDS.pinsTitle, body: html`<p class="wf-sys__l">${PINS_UNREAD_TEXT}</p>` });
  const pins = Array.isArray(read.pins) ? read.pins : [];
  if (pins.length === 0 && !(read.unreadable > 0)) return html``;
  // An agent's page reads no file (its copy of the pins names each pin and where it points, never a byte of it).
  const files = view?.role !== "agent";
  const items = pins.slice(0, HOME_PINS).map((pin) => {
    const subject = subjectOf(pin);
    // Issue #1356: its machine said that it no longer has the file: no frame that can only say so, and no link to nothing.
    const gone = files && pin.gone === true;
    const page = files && !gone && pin.type === "text/plain";
    const image = files && !gone && typeof pin.type === "string" && pin.type.startsWith("image/");
    const frameHref = page ? artifactFrameHref(subject, pin.name, pin.host) : null;
    const fileHref = artifactFileHref(subject, pin.name, pin.host);
    const picture = page ? html`<iframe class="pn__p" data-src="${frameHref}" sandbox="allow-scripts" referrerpolicy="no-referrer" title="${pin.name}" loading="lazy" tabindex="-1" data-artifact-frame data-asked-by="${frameHref.split("?")[1]}"></iframe>` : image ? html`<img src="${fileHref}" alt="" loading="lazy">` : gone ? null : ui.icon("layers");
    const said = `${pinnedBy(pin)}, ${pin.host}. ${pinStays(pin, gone)}`;
    const name = html`${pin.name}${gone ? html`<small>${HOME_WORDS.pinGone}</small>` : null}`;
    const link = !files || gone ? html`<span class="pn__n" title="${said}">${name}</span>` : page || image ? html`<a class="pn__n" href="${page ? artifactPageHref(subject, pin.name, pin.host) : fileHref}" title="${said}">${name}</a>` : html`<a class="pn__n" href="${fileHref}" download="${pin.name}" title="${said} Opens as a download.">${name}</a>`;
    return html`<li${gone ? html` class="pn--gone"` : null}><span class="pn__f">${picture}</span>${link}</li>`;
  });
  const more = read.unreadable > 0 ? html`<p class="wf-sys__l">${read.unreadable} stored ${read.unreadable === 1 ? "pin" : "pins"} could not be read, and ${read.unreadable === 1 ? "is" : "are"} not drawn.</p>` : null;
  return wfCard({ title: HOME_WORDS.pinsTitle, end: files ? html`<a class="link" href="${hrefOf("kept-pages")}#p-wklc-xpins">${pins.length > HOME_PINS ? `All ${count(pins.length)}, and all kept pages` : "All kept pages"}</a>` : null, body: html`${items.length > 0 ? html`<ul class="pn">${items}</ul>` : null}${more}` });
}

/** A day's short name in UTC ("Mon"), for the week's columns. */
const DAY_NAMES = Object.freeze(["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]);
const dayName = (date) => DAY_NAMES[new Date(`${date}T00:00:00Z`).getUTCDay()] ?? date;

/** How many plans the line names before it only counts the rest. */
const HOME_LOGINS = 4;
/**
 * The "On plans" line of the limits on System (issue #1457): list price, never added to Paid, and each plan that asks for a look (issue #1746): from
 * 80% used, full or signed out. A plan with room is not here, and Models has every one.
 */
export function homePlansLine(s, view, notionalMicros) {
  const all = s?.subscriptionAuth ? loginsOf(view) : null;
  const logins = all === null ? [] : loginsDrawn(all).filter((c) => planTone(c, all.now) !== null), shown = logins.length > HOME_LOGINS + 1 ? logins.slice(0, HOME_LOGINS) : logins;
  const planParts = [...shown.map((c) => `${planOf(all, c)}: ${planShort(c, all.now)}`), ...(shown.length < logins.length ? [`${logins.length - shown.length} more logins on Models`] : [])];
  const listPart = Number.isSafeInteger(notionalMicros) && notionalMicros > 0 ? `${usd2(notionalMicros, { spent: true })} at list price, not billed` : null;
  if (planParts.length === 0 && listPart === null) return null;
  const text = [...planParts, ...(listPart ? [listPart] : [])].join(" · ");
  return html`<p class="wf-sys__l">On plans: ${text}</p>`;
}

/**
 * `p-whc-week`, Last 7 days: what was merged on each of the last 7 UTC days (#1308) as bars, and what each day paid, Spend's own read. By hour,
 * window, project and machine it is on Spend, as is what ran on a plan, which is not in it. What is not known is said, never a 0.
 */
export const homeWeek = homePanel(HOME_WORDS.weekTitle, (s, view) => {
  const spend = hrefTo(view, "insights");
  const end = spend === null ? null : html`<a class="link" href="${spend}">${HOME_WORDS.weekLink}</a>`;
  const read = view.data?.weekSpend ?? null;
  const days = Array.isArray(read?.days) ? read.days.filter((d) => typeof d?.date === "string").slice(-7) : null;
  // Without the days there is no bar to stand a merge on: the one read holds both.
  if (days === null) return wfCard({ title: HOME_WORDS.weekTitle, end, body: html`<p class="wf-sys__l">${read?.unread === true ? HOME_WORDS.weekUnread : HOME_WORDS.weekNone}</p>` });
  const known = days.filter((d) => Number.isSafeInteger(d.settledMicros));
  const total = known.reduce((a, d) => a + d.settledMicros, 0);
  // A day not known, read in part, or with a run of no settled amount makes the total a floor, as Spend says it.
  const floor = known.length < days.length || days.some((d) => d.settledFloor === true || (Number.isSafeInteger(d.unpriced) && d.unpriced > 0)) || read.partial === true;
  const about = !floor && days.some((d) => d.settledEstimated === true);
  const amountOf = (d) => (Number.isSafeInteger(d.settledMicros) ? usd2(d.settledMicros, { spent: true }) : "not known");
  // The bars (issue #1308): merged on each day. A 0 stands where none was, a dash where that is not known.
  const m = read.merged ?? null;
  const mergedOf = (d) => m?.days?.[d.date] ?? { merged: null, atLeast: false };
  const drawsBars = m?.state === "ready" && days.some((d) => mergedOf(d).merged !== null);
  const most = Math.max(1, ...days.map((d) => mergedOf(d).merged ?? 0));
  const mergedText = (d) => { const k = mergedOf(d); return k.merged === null ? "merges not known" : `${k.atLeast ? "at least " : ""}${k.merged} merged`; };
  const top = drawsBars ? 118 : 0;
  const cells = days.map((d, i) => {
    const x = 24 + i * 48, k = mergedOf(d), h = k.merged > 0 ? Math.max(4, Math.round((k.merged / most) * 96)) : 0;
    const bar = !drawsBars ? null : h === 0 ? html`<text class="s" x="${x}" y="112">${k.merged === null ? "-" : "0"}</text>` : html`<rect class="b" x="${x - 11}" y="${118 - h}" width="22" height="${h}" rx="4"/><text class="v" x="${x}" y="${112 - h}">${k.atLeast ? "\u2265" : ""}${k.merged}</text>`;
    return html`<g><title>${dayName(d.date)}: ${drawsBars ? `${mergedText(d)}, ` : ""}${amountOf(d)} paid</title>${bar}<text class="t" x="${x}" y="${top + 16}">${dayName(d.date)}</text><text class="s" x="${x}" y="${top + 34}">${Number.isSafeInteger(d.settledMicros) ? usd2(d.settledMicros, { spent: true }) : "-"}</text></g>`;
  });
  const label = `${drawsBars ? "Pull requests merged by day, and what each day paid" : "What each of the last 7 days paid"}; runs on plans are not in it: ${days.map((d) => `${dayName(d.date)} ${drawsBars ? `${mergedText(d)}, ` : ""}${amountOf(d)}`).join(", ")}`;
  const seen = days.map(mergedOf), mergedAll = seen.reduce((n, k) => n + (k.merged ?? 0), 0);
  const mergedFloor = m?.partial === true || seen.some((k) => k.merged === null || k.atLeast);
  const mergedSaid = m?.state !== "ready" ? null
    : mergedAll === 0 && mergedFloor ? html`<span><b>-</b> merged, not known</span>` : html`<span><b>${mergedFloor ? "at least " : ""}${count(mergedAll)}</b> merged</span>`;
  // Why there is no bar at all, or what the bars miss, as Spend says it.
  const [, whyTitle, whyText] = OUTCOME_STATES[m?.state] ?? OUTCOME_STATES.unavailable;
  const mergedNote = m === null ? null : m.state !== "ready" ? html`<p class="wf-sys__l"><b>${whyTitle}.</b> ${whyText}</p>` : deliveredNote({ ...m, followedFromMs: m.followedFromMs ?? null });
  const paid = known.length === 0 ? html`<span><b>-</b> paid, not known</span>` : html`<span><b>${floor ? "at least " : about ? "about " : ""}${moneyHtml(total, { spent: true })}</b> paid</span>`;
  return wfCard({ title: HOME_WORDS.weekTitle, end, body: html`<p class="wk__tot">${mergedSaid}${paid}</p><svg class="wk-chart${drawsBars ? "" : " wk-chart--days"}" viewBox="0 0 336 ${top + 40}" role="img" aria-label="${label}">${cells}</svg>${mergedNote}${read.partial === true ? html`<p class="wf-sys__l">${HOME_WORDS.weekPartial}</p>` : null}` });
});

// ---- What ran, and what is next (issue #1476) ------------------------------------------------------------------------------

/** How the run summary draws each kind of item: a class of the design's (`.tp--*`), and a refusal as a dot. */
const RUNS_CLASS = Object.freeze({ ok: "tp--ok", run: "tp--run", parked: "tp--parked", failed: "tp--failed", held: "tp--held", wait: "tp--wait", refused: "rsum-ref" });
/** What each colour is, behind the ? of Today. */
const RUNS_KEY = Object.freeze([["lg--done", "Done"], ["lg--run", "Running"], ["lg--rv", "Review"], ["lg--parked", "Waits for you"], ["lg--failed", "Failed"], ["lg--ref", "Refused"], ["lg--hold", "Held"], ["lg--wait", "In line"]]);
/** A lane's height and where its bars sit in it (the card's rows: 6 px bars, 9 px apart, 6 from the top). */
const RUNS_LANE_PX = 9;
/** How much further the reviews of a project stand from its other runs (issue #1884). */
const RUNS_REVIEW_GAP_PX = 5;
/** A review's colour is its own where it is done or at work; a failed one is red, and one that waits for a person violet. */
const runsClass = (it) => (it.review === true && (it.kind === "ok" || it.kind === "run") ? "rsum-rv" : RUNS_CLASS[it.kind] ?? "tp--ok");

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
 * `pill`), so its tail carries its title and its link, as the Timeline page draws it. Its reviews are the last lines, a little lower
 * (issue #1884), and the drawing's own name says how many there are, for every role.
 */
function runsRowSvg(row, model, view, operator) {
  const lanes = Array.isArray(row.lanes) ? row.lanes : [];
  const own = lanes.length - (row.reviewLanes ?? 0);
  const topOf = (k) => 6 + RUNS_LANE_PX * k + (own > 0 && k >= own ? RUNS_REVIEW_GAP_PX : 0);
  const height = topOf(Math.max(1, lanes.length) - 1) + 12;
  const grid = model.axis.map((t) => html`<line class="tg" x1="${t.x}%" x2="${t.x}%" y1="0" y2="100%"/>`);
  const bars = lanes.flatMap((lane, k) => lane.map((it) => {
    const y = topOf(k);
    const cls = runsClass(it);
    const said = operator && typeof it.title === "string" ? it.title : null;
    const titled = said === null ? null : html`<title>${said}</title>`;
    // Every bar is where and as wide as the model makes it, which packs them with no room for a label (`titles: false`): a job in line
    // a short mark at when it is due, and a bar never narrower than one can hover (`PILL_MIN_PCT`).
    const x = it.x, w = Number(it.w), tailEnd = it.tailEnd ?? model.nowX;
    const tailed = it.kind === "parked" && it.tailX !== null && Number(it.tailX) < Number(tailEnd);
    const pill = it.kind !== "parked" || it.pill !== false;
    const shape = it.kind === "refused"
      ? html`<circle class="${cls}" cx="${x}%" cy="${y + 3}" r="4">${titled}</circle>`
      : pill ? html`<rect class="${cls}" x="${x}%" y="${y}" width="${w.toFixed(2)}%" height="6" rx="3">${titled}</rect>` : null;
    const tail = tailed ? html`<line class="tail" x1="${it.tailX}%" x2="${tailEnd}%" y1="${y + 3}" y2="${y + 3}">${pill ? null : titled}</line>` : null;
    const href = operator && typeof it.jobId === "string" && RUN_ID_RE.test(it.jobId) ? runHrefOf(view, it.jobId) : null;
    if (shape === null && tail === null) return null;
    return href === null ? html`${shape}${tail}` : html`<a href="${href}" aria-label="Open ${it.jobId}${it.review === true ? `, a review${it.target ? ` of ${it.target}` : ""}` : ""}">${shape}${tail}</a>`;
  }));
  const future = model.current ? html`<rect class="tl-future" x="${model.nowX}%" y="0" width="${(100 - Number(model.nowX)).toFixed(2)}%" height="100%"/>` : null;
  const now = model.current ? html`<line class="tnow" x1="${model.nowX}%" x2="${model.nowX}%" y1="0" y2="100%"/>` : null;
  // A row whose bars open runs is a group of links, which `img` would hide from a screen reader (the Timeline's rule).
  const role = operator ? "group" : "img";
  const looks = lanes.flat().filter((it) => it.review === true).length;
  return html`<svg class="rsum__r" height="${height}" role="${role}" aria-label="${row.key === null ? "No project" : row.label} runs${looks === 0 ? "" : `, ${looks} of them ${looks === 1 ? "a review" : "reviews"}`}">${future}${grid}${now}${bars}</svg>`;
}

/**
 * The axis under the rows: each tick's time, and now's cap. The half hours, the ticks near now and those near the right edge
 * drop on a narrow screen (`tax--wide`), where they would sit under the cap or past the edge. Of a whole day every second hour drops there too.
 */
function runsAxisSvg(model) {
  // The browser writes each hour again in the reader's own zone (`data-axis-at`, script.mjs), as every time beside it.
  const labels = model.axis.filter((t) => t.label !== null);
  const ticks = labels.map((t, i) => {
    const half = new Date(t.at).getUTCMinutes() !== 0;
    const near = model.current && Math.abs(Number(t.x) - Number(model.nowX)) < 15;
    const edge = Number(t.x) > 90;
    return html`<text class="tax${half || near || edge || (labels.length > 5 && new Date(t.at).getUTCMinutes() === 0 && i % 2 === 1) ? " tax--wide" : ""}" x="${t.x}%" y="14" text-anchor="middle" data-axis-at="${t.at}" data-axis="hour">${t.label}</text>`;
  });
  const cap = model.current ? html`<rect class="tnowcap" x="${model.nowX}%" y="2" width="46" height="18" rx="9" transform="translate(-23 0)"/><text class="tnowcap-t" x="${model.nowX}%" y="15" text-anchor="middle" data-axis-at="${model.now}" data-axis="hour">${model.nowLabel}</text>` : null;
  return html`<span></span><svg class="rsum__r rsum__r--axis" height="24" aria-hidden="true">${ticks}${cap}</svg>`;
}

/** The rows past the most it draws are counted, not drawn: how many, and what they hold, which the Timeline draws. */
function runsCut(model) {
  const cut = Number.isSafeInteger(model.rowsMore?.rows) && model.rowsMore.rows > 0 ? model.rowsMore : null;
  return cut === null ? null : `${plural(cut.rows, "more project")}, with ${plural(cut.items, "more item")}, on the Timeline.`;
}

/**
 * What happened since its reader was last here (issue #1724), `{ sub, body }` over the chart, or null: how much was merged, the tasks whose last run failed, and each goal that was completed or
 * proven. What was not read is said, and is never a 0. `since` comes with the page's query (last-here.mjs), at least 3 hours and at most a day back.
 */
function homeAway(s, view) {
  const since = view.query?.since;
  if (!Number.isSafeInteger(since) || since >= view.now || view.now - since > SINCE_QUERY.since) return null;
  const operator = view.role === "operator";
  const whole = view.now - since < SINCE_MOST_MS - 60_000;
  // Merged, by the read Last 7 days stands on: all of it, or at least this many.
  const m = view.data?.weekSpend?.merged ?? null;
  const merged = Array.isArray(m?.lastDay) ? m.lastDay.filter((at) => at >= since).length : null;
  const total = (n, word, floor = false) => html`<span><b>${floor ? "at least " : ""}${count(n)}</b> ${word}</span>`;
  const failed = failedSince(s.runsDay, since, view.now);
  // The panel's last line counts runs: where one failed and its task was done after, the number of tasks says which it is.
  const mended = failed !== null && s.runsDay.runs.filter((r) => r?.outcome === "failed" && r.endedAt >= since && r.endedAt <= view.now).length > failed.reduce((n, f) => n + f.times, 0);
  const events = Array.isArray(view.data?.goalNews?.events) ? view.data.goalNews.events : null;
  const goals = new Map((view.data?.goals?.goals ?? []).map((g) => [g.id, g]));
  // A goal that came to both is said once, by the last of them, and one that is neither any more is no good news.
  const reached = new Map();
  for (const e of [...(events ?? [])].sort((a, b) => a.at - b.at)) if (e.at >= since && ["completed", "proven"].includes(e.k) && goals.get(e.goal)?.state === e.k) reached.set(e.goal, e.k);
  const ends = ["proven", "completed"].map((k) => [k, [...reached.values()].filter((v) => v === k).length]).filter(([, n]) => n > 0);
  const totals = [merged === null ? null : total(merged, "merged", m.partial === true || m.state !== "ready"), failed === null ? null : total(failed.length, mended ? "still failed" : "failed", s.runsDay.partial === true), ...ends.map(([k, n]) => total(n, `${n === 1 ? "goal" : "goals"} ${k}`))].filter(Boolean);
  const titleOf = (item) => (operator ? view.data?.workTitles?.titles?.[item] ?? null : null);
  const lines = [
    // What failed keeps a line, however many goals came to their end.
    ...[...reached].reverse().slice(0, (failed ?? []).length > 0 ? AWAY_LINES - 1 : AWAY_LINES).map(([id, k]) => ({ mark: goalMark(k, operator), title: `${operator && goals.get(id).name ? goals.get(id).name : "A goal"} is ${k}`, small: ptagOf(goals.get(id).projects?.[0]?.id ?? goals.get(id).projects?.[0], s), href: hrefOf("goal", { id }) })),
    ...(failed ?? []).map(({ item, run, times }) => ({ mark: ui.mark("fix"), title: html`${titleOf(item) ?? (workItemOfRun(run) === null ? "A job" : shortItem(item))} failed${times === 1 ? "" : times === 2 ? " twice" : ` ${count(times)} times`}`, small: ptagOf(run.project, s), href: operator ? hrefTo(view, "run", { id: run.jobId }) : null })),
  ];
  // What this page did not ask for is not unread: a week chosen on Last 7 days may read no money, and a console may have no goals.
  const missing = [merged === null && (view.data?.weekSpend?.unread || m !== null) ? HOME_WORDS.awayMergedUnread : null, failed === null ? UNREAD.runs : null, view.data?.goalNews && (events === null || view.data?.goals?.unreadable) ? HOME_WORDS.awayGoalsUnread : null].filter(Boolean);
  const all = hrefTo(view, "runs");
  return {
    sub: whole ? html`since you were last here, ${timeHtml(since, view.now)}` : "the last 24 hours",
    body: html`${totals.length === 0 ? null : html`<p class="wk__tot">${totals}</p>`}${ui.lineList(lines.slice(0, AWAY_LINES))}${all === null ? null : html`<a class="cl-more" href="${all}">${HOME_WORDS.awayList}</a>`}${missing.map((n) => html`<p class="wf-sys__l rsum__note">${n}</p>`)}`,
  };
}
const ptagOf = (project, s) => (typeof project === "string" ? ptagHtml(project, s, { cut: true }) : null);

/**
 * `p-whc-today`, Today (issue #1476): what ran and what is next, as bars. One row per project, from the same model and the same reads as the
 * Timeline page (`timelineModel` over the snapshot's runs of the day, its running and waiting jobs and its parks), 1h, 3h (Home's own) and 24h
 * in its head (`?window=`, Home's own parameter: Home answers a timeline's `zoom` with the Timeline page, #1356). The ? says what each colour is,
 * What pi did opens the runs as a list, and Timeline the full chart at the same window. What was not read is said by the Timeline page's own
 * rule. A quiet window is one line: nothing ran, and what is next.
 */
export const homeRuns = homePanel(HOME_WORDS.runsTitle, (s, view) => {
  if (!Number.isFinite(view.now)) return wfCard({ title: HOME_WORDS.runsTitle, body: html`<p class="wf-sys__l">${snapshotMissingText(view)}</p>` });
  const operator = view.role === "operator";
  const away = homeAway(s, view);
  const zoom = typeof view.query?.window === "string" && HOME_RUNS_ZOOMS.includes(view.query.window) ? view.query.window : away === null ? HOME_RUNS_ZOOM : "24h";
  const projects = projectsByJob(s);
  const parked = (Array.isArray(s.parked) ? s.parked : []).map((p) => ({ ...p, project: typeof p?.project === "string" ? p.project : projects.get(p?.jobId) ?? null }));
  const model = timelineModel({ now: view.now, zoom, rows: "project", runs: s.runsDay ?? [], active: Array.isArray(s.active) ? s.active : [], hostJobs: hostsOf(s), waiting: s.waiting ?? null, parked, titles: false });
  // The Timeline page's read rule (`hours.mjs`): each read that was not whole says so, and the quiet line only over a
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
    runsCut(model),
  ].filter(Boolean);
  // The day's failures and refusals in words, each to its runs (issue #710): a person who does not read the picture still reads that there were any.
  const { day } = needsOf(s, { now: view.now });
  const wrong = [["failed", day.failed], ["refused", day.refused]].filter(([, n]) => n > 0).map(([outcome, n], i) => html`${i === 0 ? null : " and "}<a href="${hrefTo(view, "runs", { outcome })}">${day.floor ? "at least " : ""}${count(n)} ${outcome}</a>`);
  const quiet = model.empty && runsWhole && w !== null && waitingFloor(w) === null && !activeUnread(s);
  const seg = ui.seg(HOME_RUNS_ZOOMS.map((z) => ({ label: z, href: hrefTo(view, "overview", { window: z === HOME_RUNS_ZOOM && away === null ? null : z }), on: z === zoom })), { label: "Range" });
  const timeline = hrefTo(view, "timeline", { zoom: zoom === TIMELINE_DEFAULTS.zoom ? null : zoom });
  const list = hrefTo(view, "runs");
  const end = html`${seg}${list === null ? null : html`<a class="link" href="${list}">${HOME_WORDS.runsList}</a>`}${timeline === null ? null : html`<a class="link" href="${timeline}">${HOME_WORDS.runsTimeline}</a>`}`;
  // A project id is up to 32 characters: its column grows to the longest tag up to a cap, and an id past the cap is cut with
  // an ellipsis inside its tag (the whole id in its title and in the row's aria-label), so it never runs over the bars. A tag
  // that wrapped instead would turn an id of 11 characters into a column of letters.
  // What has no room is a number beside its project, which opens those runs on the Timeline, each on its line, over the same hours.
  // The Timeline has no filter for runs of no project, so theirs opens the list of runs.
  const moreOf = (row) => {
    if (row.more === 0) return null;
    const href = row.key === null ? list : hrefTo(view, "timeline", { project: row.key, zoom: zoom === TIMELINE_DEFAULTS.zoom ? null : zoom, every: "1" });
    return href === null ? html`<span class="rsum-m">${count(row.more)} more</span>` : html`<a class="rsum-m" href="${href}">${count(row.more)} more</a>`;
  };
  const rows = model.rows.map((row) => html`<span class="rsum__lbl">${row.key === null ? html`<span class="wf-sys__l">no project</span>` : ptagHtml(row.label, s, { cut: true })}${moreOf(row)}</span>${runsRowSvg(row, model, view, operator)}`);
  const key = html`${`Since ${sinceWords(model.start, view.now)}, and ${nextWords(model.end - view.now)}. `}<span class="keyrow">${RUNS_KEY.map(([cls, word]) => html`<span><i class="lg ${cls}"></i>${word}</span>`)}</span>`;
  const help = { what: HOME_WORDS.runsTitle, body: key, docs: "docs/console.md#home" };
  const none = quiet ? html`<p class="wf-sys__l">${HOME_WORDS.runsQuiet}</p>` : null;
  return wfCard({ title: HOME_WORDS.runsTitle, ...(away !== null && { sub: away.sub }), help, end, body: html`${away?.body ?? null}${rows.length > 0 ? html`<div class="rsum">${rows}${runsAxisSvg(model)}</div>` : none}${wrong.length === 0 ? null : html`<p class="wf-sys__l rsum__note">Last 24 hours: ${wrong}.</p>`}${notes.map((n) => html`<p class="wf-sys__l rsum__note">${n}</p>`)}${requestsTodayLines(view)}` });
});
