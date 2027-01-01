/**
 * Needs you (issue #1706, the WorkTasksCalm card): what waits for a person, as a list beside the one that is open, in full. It stands over
 * the board on Tasks (`/tasks`) and has a tab of its own (`/parked`), which adds what the councils have and settled and what was answered.
 *
 * ONE LIST. The rows are the Needs you items Home draws (`overview.mjs` `needsItemsOf`, in `needsYouOrder`'s order), what the lane holds
 * that nobody asked among them (issue #1309). Nothing here decides what needs a person, and the count is `needsCountOf`'s, the number Home,
 * the sidebar's badge and the tab say too. A filter narrows the list as it narrows the board, and then the count is of what it leaves.
 *
 * WHICH IS WHAT (`PRESS_KINDS`). Your attention is what a person reads before they decide: a question, an approval, something to do, a task
 * that cannot go on by itself. One press is the machinery's: one button settles it, and that button stands on its line. What a council looks
 * at is not a person's yet, so it is in no count.
 *
 * THE OPEN ONE is the row `?pick=` names, else the most urgent of Your attention; with small things alone none is open. A key is a cut of
 * a digest over the request's own id (`needKeyOf`), so an address says nothing of what is asked. Its load reads for the rows drawn and for
 * the open one (`needsReads`), the same ones whoever reads the page: the order rests on what every role reads.
 *
 * WHAT A ROLE SEES (REQ-CONSOLE-SECURITY (l)). An operator reads a request's own words. A viewer, and an agent's page, read each row's kind,
 * project, how long it waits and how much it holds up, and no button.
 */
import { allAnswerers } from "./looks-along.mjs";
import { createHash } from "node:crypto";
import { isTodo, todoDayMs, todoHeld } from "@edgehero/pi-dispatch/question-todo";
import { requestKeyOf } from "@edgehero/pi-dispatch/request-address";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { backText } from "../../council-door.mjs";
import { DECIDE_NOW_TEXT, councilHref, councilSettingsHref, decideNowForm, settledBy, standsText } from "../council-part.mjs";
import { NEEDS_YOU_HELP, NEED_FLAGGED, holdIdOf, itemMark, itemWordOf, markHtml, needGroupOf } from "../needs-you.mjs";
import { ASK_FIRST_WORDS } from "../ask-first-words.mjs";
import { askedIn, needCalmHtml } from "../needs-calm.mjs";
import { hrefOf } from "../addresses.mjs";
import { holdsInOrder } from "../goals-draw.mjs";
import { workIsPeoples } from "../../work-view.mjs";
import { shortRef } from "../../words.mjs";
import { taskMatcher } from "../search.mjs";
import { cardOf, cardOfQuestion, goalKeeps, goalsOfTask, requestsOf } from "../task-board.mjs";
import { todoDayText, todoPress, todoReady, todoReadyText, todoReportedText, todoTasksText } from "../todo-part.mjs";
import { comesFirst } from "../pause-part.mjs";
import { answererNotes } from "./answerer.mjs";
import { canAct, clockHtml, count, plural, snapshotMissingText, timeHtml } from "./common.mjs";
import { fileTrouble } from "./config.mjs";
import { decisionsInFull, decisionsRoadmap, decisionsWait, DECISION_WORDS, goalWaitsText, goalsWaiting } from "./goal-decisions.mjs";
import { ptagHtml } from "./frame.mjs";
import { askHref, askItemOf, hrefTo, needsCountOf, needsItemsOf, needsNotes, needsOf, projectsByJob, waitingTail } from "./overview.mjs";
import { answeringJobOf, answersOf, approvalEndsHtml, draftReady, draftStateOf, requestParts, residentTodoParts } from "./request.mjs";
import { askerOf, blocksNamed, forgeOut, goalsHeldHtml, pauseOf, storyHtml } from "./task.mjs";
import { ptagOf, storyOf, titleOf } from "./tasks.mjs";

/** How many rows a page of the tab draws, and so how many requests one load reads the words of. */
export const NEEDS_ROWS = 20;
/** How many rows of each part stand beside the board; the rest are on the tab. */
export const BESIDE = Object.freeze({ attention: 7, press: 4, council: 3 });
/** How many Home says something of: the first to answer there, the others as lines. */
export const HOME_ROWS = 3;
/** How many characters of a request's words a row draws; the open one has them whole. */
export const NEEDS_WORDS = 110;
/** How many requests the projects' councils have are drawn, the most urgent first, and so how many one load reads the words of. */
export const NEEDS_COUNCIL_ROWS = 10;
/** How many answers that wait for their run are named before the rest are counted, and so how many a load asks after. */
export const ANSWERED_ROWS = 5;
/** How many lines of what happened the open one tells; its task has all of it. */
const STORY_LINES = 7;

/** The page's own words, the card's, exported for the ledger and the tests. */
export const NEEDS_WORDS_OF_PAGE = Object.freeze({
  title: "Tasks",
  needs: "Needs you",
  needsViewer: "Waits for a person",
  attention: "Your attention",
  attentionViewer: "A person decides or does it",
  press: "One press",
  goals: "A goal waits",
  council: "Not yours yet",
  votes: "the council votes",
  withCouncil: "With the council",
  settled: "Settled by the council",
  answered: "Answered, and in line",
  emptyTitle: "Nothing needs you",
  emptyViewer: "Nothing waits for a person",
  emptyFilter: "Nothing here needs you",
  emptyFilterViewer: "Nothing here waits for a person",
  emptyRead: "Nothing that could be read waits for a person.",
  emptyGoal: "What waits for this goal is not known.",
  emptyStopped: "No work starts, and no request waits.",
  olderRunner: "It says no more here. Read it on its issue or run.",
  settledUnread: "What the councils settled could not be read. The next refresh tries again.",
});

const capital = (text) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

/** The kinds one button settles (the card's "One press"): the machinery's, never a request or a task. */
export const PRESS_KINDS = Object.freeze(["failed", "doctor", "subscription-sign-in", "subscription-used", "included-credit", "wait-unclear", "resident", "fault"]);
/** A To do whose steps are all ticked is one too (issue #1872): what is left of it is to tell pi. `readyText` says that, null for any other. */
const isMachine = (it) => PRESS_KINDS.includes(it.kind);
const isPress = (it) => isMachine(it) || todoReady(it.request?.question);
const readyText = (it) => (it.todoOf && it.answered !== true && todoReady(it.todoOf.question) ? todoReadyText(it.todoOf.question, it.todoOf.words, it.todoOf.resident) : null);
const readyPress = (it, solid = false) => (it.todoOf?.act !== true || readyText(it) === null ? null : todoPress(it.todoOf.question, it.todoOf.words, { ...it.todoOf, solid }));

const operatorOf = (view) => view?.role === "operator";

/** Words on one line, cut at `max` characters with an ellipsis. */
export function cutWords(text, max = NEEDS_WORDS) {
  const chars = [...String(text).replace(/\s+/g, " ").trim()];
  return chars.length <= max ? chars.join("") : `${chars.slice(0, max).join("").trimEnd()}…`;
}

// ---- which rows --------------------------------------------------------------------------------------------------------------

/** A row's own key in an address: twelve digits of a digest over its record's id, so it says nothing and lasts as long as the row. A request's is the one a message names it by (issue #1724). */
export function needKeyOf(it) {
  const p = it.request ?? null;
  if (p !== null) return requestKeyOf(p.question?.id ?? p.questionId ?? p.approval?.requestId ?? p.jobId);
  const own = it.hold?.[0] ?? it.jobId ?? `${it.ref ?? ""} ${it.project ?? ""}${typeof it.need === "string" ? ` ${it.need}` : ""}`;
  return createHash("sha256").update(`${it.kind}\n${own}`).digest("hex").slice(0, 12);
}

/** The task a row is about, as the board has it, or null for a machine, a login or a roadmap. */
export function needTaskOf(view, it) {
  if (it.raised === true) return it.item ?? null;
  const p = it.request ?? null;
  if (p === null) return null;
  return typeof p.resident === "string" ? cardOfQuestion(view.data?.snapshot, p.question?.id ?? p.questionId)?.item ?? null : askItemOf(view, p);
}

/** Which rows the page's filters leave. Its words look at a task's number and title, as the board's do, and at the name of what is no task. */
/** The pages that say something of the first few alone: Home, and a project's Overview of that project's. */
const SHORT_PAGES = Object.freeze(["overview", "project-home", "goal"]);
const projectAsked = (view) => (view.page === "project-home" ? view.query?.id : view.query?.project) ?? null;
function keepsOf(view) {
  const { goal = null, q = null, who = null } = view.query ?? {};
  const project = projectAsked(view);
  const titles = view.titles ?? (operatorOf(view) ? view.data?.workTitles?.titles ?? null : null);
  const named = typeof q === "string" ? taskMatcher(q, titles) : null;
  const parts = typeof q === "string" ? q.toLowerCase().split(/\s+/) : [];
  const filtered = project !== null || goal !== null || who !== null || named !== null;
  const keeps = (it) => {
    if (project !== null && it.project !== project) return false;
    const item = named === null && goal === null && who === null ? null : needTaskOf(view, it);
    // Whose work it is, by the board's own rule; what is on no task is pi's.
    if (who !== null && (who === "people") !== (item !== null && workIsPeoples(cardOf(view.data?.snapshot, item) ?? {}))) return false;
    if (goal !== null && !goalKeeps(goal, goalsOfTask(view.data?.goals ?? null, item, it.request ? holdIdOf(it.request) : it.hold?.[0] ?? null))) return false;
    if (named === null) return true;
    return item !== null ? named(cardOf(view.data?.snapshot, item) ?? { item }) : parts.every((part) => String(it.ref ?? "").toLowerCase().includes(part));
  };
  return { filtered, keeps, goalsUnread: goal !== null && !Array.isArray(view.data?.goals?.goals) };
}

/**
 * Everything the list is drawn from, or null without a snapshot: `items` in order, `attention` and `press` of them, `council` what the
 * projects' councils have, `shown` the rows this page draws and `more` how many it does not, `picked` the open one, and `counted` the one
 * number, null where the questions were not read. `beside` is the board's short list; the tab has pages of `NEEDS_ROWS` (`?part=`).
 */
export function queueOf(view) {
  const s = view?.data?.snapshot ?? null;
  if (s === null) return null;
  // The list always stands on the lanes: a load without them did not read them, which is not that there are none.
  const at = s.work === undefined ? { ...s, work: { read: "unreadable", cards: null } } : s;
  const need = needsOf(at, { now: view.now });
  const jobs = projectsByJob(s);
  const { filtered, keeps, goalsUnread } = keepsOf(view);
  const items = needsItemsOf(need, view, jobs).filter(keeps);
  const council = need.withCouncil.length === 0 ? [] : needsItemsOf(needsOf(at, { now: view.now, held: true }), view, jobs).filter((it) => it.withCouncil === true && keeps(it));
  const attention = items.filter((it) => !isPress(it));
  // Issue #1573: what a project's goal waits for a person to decide, a line for each goal: beside the number, since it holds up no run.
  const { goal = null, q = null, who = null } = view.query ?? {};
  const project = projectAsked(view);
  const waiting = goalsWaiting(view);
  const decisions = goal !== null || q !== null || who !== null ? [] : (waiting?.rows ?? []).filter((r) => project === null || r.project === project).map((row) => ({ kind: "goal-decisions", ref: row.project, project: row.project, row }));
  const press = items.filter(isPress);
  // Issue #1792: a goal's own page answers the first request the goal waits for, where it stands; null where the list has it no more.
  if (view.page === "goal") {
    const g = (view.data?.goals?.goals ?? []).find((x) => x.id === view.query?.id) ?? null;
    const id = g === null ? null : holdsToAnswer(view, g)[0]?.id ?? null;
    const first = id === null ? null : items.find((it) => (it.request ? holdIdOf(it.request) : it.hold?.[0]) === id) ?? null;
    return { need, items, attention, press, council, decisions: [], waiting, first, next: [], shown: first === null ? [] : [first], picked: first, counted: null, beside: true };
  }
  const tickedTodo = (it) => isTodo(it.request?.question) && it.request.answered !== true && todoReady(it.request.question, view.now);
  // Home says something of the first few alone, the ones a person reads before the machinery's.
  if (SHORT_PAGES.includes(view.page)) {
    const [first = null, ...next] = [...items.filter((it) => !isMachine(it)), ...decisions, ...items.filter(isMachine)];
    // A goal that waits always has its line here, whatever else is before it: nothing else on Home leads to it.
    // So has the first To do that is all ticked and that nobody told pi of (issue #1872): the work is done, and one press is left.
    const always = [next.find((it) => it.kind === "goal-decisions"), first !== null && tickedTodo(first) ? undefined : next.find(tickedTodo)].filter((it) => it !== undefined);
    const others = next.filter((it) => !always.includes(it)).slice(0, HOME_ROWS - 1 - always.length);
    const shown = [first, ...next.filter((it) => always.includes(it) || others.includes(it))].filter((it) => it !== null);
    return { need, items, attention, press, council, decisions, waiting, first, next: shown.slice(1), shown: shown.filter((it) => it.kind !== "goal-decisions"), picked: first, counted: ((known) => (!filtered || known === null ? known : { count: items.length, atLeast: known.atLeast }))(needsCountOf(need)), beside: true };
  }
  const beside = view.page === "tasks";
  const all = [...attention, ...press];
  const parts = beside ? 1 : Math.max(1, Math.ceil(all.length / NEEDS_ROWS));
  const part = Math.min(parts, Number.isSafeInteger(view.query?.part) ? view.query.part : 1);
  const slice = beside ? [...attention.slice(0, BESIDE.attention), ...press.slice(0, BESIDE.press)] : all.slice((part - 1) * NEEDS_ROWS, part * NEEDS_ROWS);
  // The open one: the one asked for, else the one of the task that is open, else the first a person has to read. An address of before
  // names a kind (`?kind=do`), which opens the first of that kind. By the order of the whole list and not of its two parts: a To do whose last step is ticked while it is
  // open moves to One press, and what a person is at the end of stays before them.
  const { pick = null, open = null, kind = null } = view.query ?? {};
  const asked = pick === null ? null : [...items, ...council, ...decisions].find((it) => needKeyOf(it) === pick) ?? null;
  const picked = asked ?? (open === null ? null : [...items, ...council].find((it) => needTaskOf(view, it) === open) ?? null) ?? (kind === null ? null : items.find((it) => !isMachine(it) && needGroupOf(it) === kind) ?? null) ?? (open !== null && beside ? null : items.find((it) => !isMachine(it) && slice.includes(it)) ?? decisions[0] ?? null);
  const shown = picked === null || slice.includes(picked) || council.includes(picked) || decisions.includes(picked) ? slice : [...slice, picked];
  const known = needsCountOf(need);
  const hidden = filtered ? 0 : Math.max(0, (known?.count ?? items.length) - items.length);
  const counted = known === null ? null : filtered ? { count: items.length, atLeast: known.atLeast } : known;
  return { need, items, attention, press, council, decisions, waiting, shown, more: items.length - shown.length + hidden, hidden, picked, counted: goalsUnread ? null : counted, filtered, goalsUnread, part, parts, beside };
}

const ids = (list) => [...new Set(list.filter((id) => /^[a-f0-9]{64}$/.test(id ?? "")))];
/** The requests of the runs whose answer waits in line, the newest first: named under the list, each with its Undo while it can be taken back. */
export const answeredRows = (snapshot) => (Array.isArray(snapshot?.parked) && !snapshot.parkedUnreachable ? snapshot.parked : []).filter((p) => p && p.answered !== true && typeof p.answering === "string");

/**
 * What a load reads for the list it draws (`pages.mjs`): the words of the rows' requests by store, and of the open one also whether it can be
 * answered here, its choices and when it ends. `picked` is that request and `item` the task it is on; `items` the tasks the rows are on, for
 * their titles. `more` is what else the page's data holds that the filters ask for.
 */
export function needsReads(snapshot, query, now, { page = "parked", goals = null, titles = null } = {}) {
  const view = { role: "viewer", now, page, query, titles, data: { snapshot, goals } };
  const got = queueOf(view);
  const none = { runs: new Set(), questions: [], approvals: [], residents: [], choices: [], picked: null, asks: false, item: null, items: [], answered: [] };
  if (got === null) return none;
  const council = SHORT_PAGES.includes(page) ? [] : got.council.slice(0, got.beside ? BESIDE.council : NEEDS_COUNCIL_ROWS);
  const rows = [...got.shown, ...council, ...(got.picked === null ? [] : [got.picked])];
  const requests = rows.map((it) => it.request).filter((p) => p !== null && typeof p === "object");
  const answered = SHORT_PAGES.includes(page) ? [] : answeredRows(snapshot).slice(0, ANSWERED_ROWS);
  const run = got.picked?.request && typeof got.picked.request.resident !== "string" ? got.picked.request : null;
  return {
    runs: new Set(run === null || typeof run.jobId !== "string" ? [] : [run.jobId]),
    questions: ids(requests.filter((p) => p.reason !== "awaiting-approval" && typeof p.resident !== "string").map((p) => p.question?.id)),
    approvals: ids(requests.filter((p) => p.reason === "awaiting-approval").map((p) => p.approval?.requestId)),
    residents: ids(requests.filter((p) => typeof p.resident === "string" && p.question?.state === "open").map((p) => p.question?.id)),
    choices: ids(run === null || run.reason === "awaiting-approval" ? [] : [run.question?.id]),
    picked: run,
    // Whether any of them is a question, whose line says that an answer is drafted.
    asks: requests.some((p) => p.reason !== "awaiting-approval" && typeof p.resident !== "string"),
    item: got.picked === null || got.picked.kind === "goal-decisions" ? null : needTaskOf(view, got.picked),
    items: [...new Set([...rows.map((it) => needTaskOf(view, it)), ...answered.map((p) => askItemOf(view, p))].filter((item) => typeof item === "string"))],
    answered,
  };
}

/**
 * The first that waits for a person and is not on task `own` (issue #1724, After Send), by the order of Home's list, with how many wait after it and whether that is a floor; null for none. A machine's
 * trouble is no request, and is not in it.
 */
export function nextAskOf(view, own) {
  const got = queueOf({ ...view, page: "overview", query: {} });
  if (got === null) return null;
  const rest = got.items.filter((it) => !isMachine(it) && needTaskOf(view, it) !== own);
  return rest.length === 0 ? null : { it: rest[0], more: rest.length - 1, atLeast: got.counted?.atLeast === true };
}

/** What task `own`'s load reads to say it: that one's words, by their store, and the task it is on. Null while `own` asks itself, or is not under way: its page names no next one then. `checks` is
 * whether the checks of a change a person approved run on it (issue #1734), while it is on no lane. */
export function nextAskReads(snapshot, own, now, { checks = false } = {}) {
  if (!(checks ? cardOf(snapshot, own) === null : ["line", "work"].includes(cardOf(snapshot, own)?.lane)) || requestsOf(snapshot, own).some((p) => typeof p.answering !== "string" && todoHeld(p.question, now) === null)) return null;
  const view = { role: "viewer", now, data: { snapshot } };
  const it = nextAskOf(view, own)?.it ?? null;
  const p = it?.request ?? null, item = it === null ? null : needTaskOf(view, it);
  const id = p === null || typeof p !== "object" || typeof p.resident === "string" ? null : p.reason === "awaiting-approval" ? p.approval?.requestId : p.question?.id;
  return { questions: ids(p?.reason === "awaiting-approval" ? [] : [id]), approvals: ids(p?.reason === "awaiting-approval" ? [id] : []), items: typeof item === "string" ? [item] : [] };
}

// ---- the list ----------------------------------------------------------------------------------------------------------------

/** This page's address with one row open, or with `over` put over its query. */
function listHref(view, over = {}) {
  const page = view.page === "tasks" ? "tasks" : "parked";
  const { pick: _pick, open: _open, do: _do, kind: _kind, ...rest } = view.query ?? {};
  return hrefTo(view, page, { ...rest, ...over }) ?? hrefOf(page);
}
/** Where a row stands open whole, from a page that is not the list's: on Tasks, over the board. */
export const needHref = (view, it) => `${hrefTo(view, "tasks", { pick: needKeyOf(it) }) ?? "/tasks"}#${NEED_ANCHOR}`;
/** The open one's own place on the page, which a line leads to: on a phone it stands under the whole list. */
export const NEED_ANCHOR = "need";

/** What is wrong with a machine, a login or an automation, and a roadmap that waits: pi-dispatch's own words, which every reader has. */
const MACHINE_KINDS = new Set(["doctor", "wait-unclear", "included-credit", "subscription-used", "subscription-sign-in", "resident", "roadmap", "worker"]);
/** What a row asks, in a line: its question where that is one short sentence, else its task's title or its words; to a viewer its kind. */
export function rowTitle(view, it) {
  if (it.kind === "goal-decisions") return goalWaitsText(it.row);
  const item = needTaskOf(view, it);
  // A viewer reads no title: the kind, and the task by its number, or what else it is about by its name.
  const about = item !== null ? shortRef(item) : it.kind !== "roadmap" && typeof it.ref === "string" && it.ref !== "" ? it.ref : null;
  if (!operatorOf(view) && MACHINE_KINDS.has(it.kind) && typeof it.title === "string") return cutWords(it.title);
  if (!operatorOf(view)) return `${itemWordOf(it, true)}${about === null ? "" : `, ${about}`}`;
  const title = item === null ? null : titleOf(view, item);
  if (it.kind === "failed" && typeof it.ref === "string") return `${shortRef(it.ref)} ${typeof it.say === "string" ? it.say.replace(/^Failed: it /, "").replace(/^Failed$/, "failed") : "failed"}`;
  if (!it.request && typeof it.title === "string" && it.raised !== true) return cutWords(it.title);
  // A task the board raised whose title was not read: its number before what is wrong with it.
  if (!it.request) return cutWords(title ?? `${item === null ? "" : `${shortRef(item)}: `}${typeof it.lead === "string" ? it.lead : itemWordOf(it)}`);
  const words = typeof it.lead === "string" && it.lead !== "" && it.quote ? it.lead : null;
  const asked = isTodo(it.request.question) ? null : askedIn(words).title;
  // With no question and no task to name it by, its first line is its title and the others say the rest.
  const said = asked ?? title ?? words?.split("\n")[0] ?? null;
  // Without its words it says what it is about, so that two of them never read alike.
  const cue = typeof it.title === "string" ? cutWords(it.title) : it.title ?? itemWordOf(it);
  return said !== null ? cutWords(said) : about === null || String(cue).includes(about) ? cue : typeof cue === "string" ? `${cue}, ${about}` : html`${cue}, ${about}`;
}

/** What a row says under its title, in a request's own words: what stood beside its question, else what is wrong or what it is for. Null for none, and for a viewer. */
export function rowSays(view, it) {
  if (!operatorOf(view) || it.kind === "goal-decisions") return null;
  // Its words were not read: that, and not its cue as if it were all it says.
  if (typeof it.unread === "string" && it.unread !== "") return it.unread;
  const lead = typeof it.lead === "string" && it.lead.trim() !== "" ? it.lead : null;
  if (it.request && it.quote && !isTodo(it.request.question)) {
    const { title, rest } = askedIn(lead);
    if (title !== null || lead === null) return rest;
    const item = needTaskOf(view, it);
    return item !== null && titleOf(view, item) !== null ? lead : lead.split("\n").slice(1).join("\n").trim() || null;
  }
  if (it.kind === "failed") return null;
  const said = lead ?? (typeof it.detail === "string" ? it.detail : typeof it.say === "string" ? it.say : null);
  if (said === null) return null;
  const own = needTaskOf(view, it);
  return [said, own === null ? said : `${shortRef(own)}: ${said}`].some((words) => cutWords(words) === rowTitle(view, it)) ? null : said;
}
/** Whether `words` are, whole, what the row of `it` is called, so a page that shows the row need not say them again. A title that was cut says less than they do. */
export const saysTitle = (view, it, words) => typeof words === "string" && cutWords(words, Infinity) === rowTitle(view, it);
/** The automation that is always on whose question a row is, where its title has the question's words alone. Null for any other. */
export const askerHtml = (view, it) => (typeof it.asker !== "string" || String(rowTitle(view, it)).includes(it.asker) ? null : html`<span>${it.asker}</span>`);
/**
 * What goal `g` still waits for a person for, the first to answer first (`holdsInOrder`): the goals' own list has a request until the run that takes
 * its answer begins, and one whose answer is in line asks nobody anything (issue #1792).
 */
export function holdsToAnswer(view, g) {
  const parked = Array.isArray(view.data?.snapshot?.parked) ? view.data.snapshot.parked : [];
  const answered = new Set(parked.filter((p) => p && answeringJobOf(p, view) !== null).map(holdIdOf));
  // An agent's copy has no ids: there a request is the one of its kind on its task, and it asks on while one of those has no answer in line.
  // Its holds name the task as `ref`, and a To do is parked as a question.
  const kindOn = (kind, item) => `${kind === "todo" ? "question" : kind} ${String(item).toLowerCase()}`;
  const nameless = parked.filter((p) => p && holdIdOf(p) === null).map((p) => ({ key: kindOn(p.reason === "awaiting-approval" ? "approval" : "question", askItemOf(view, p)), open: answeringJobOf(p, view) === null }));
  return holdsInOrder(g).filter((h) => {
    const same = nameless.filter((p) => p.key === kindOn(h.kind, h.ref ?? h.item));
    return !answered.has(h.id) && (same.length === 0 || same.some((p) => p.open));
  });
}
/** The ids of the goals a row holds up, as every role may count them. */
export const goalsHeldIds = (view, it) => view.data?.snapshot?.goalsHeld?.[it.request ? holdIdOf(it.request) : it.hold?.[0]]?.goals ?? [];

/** That a council flagged a row, how many questions it asks at once, where it is more than one, and what it holds up, in a few words. Null for none. */
export function holdsText(view, it) {
  const asks = it.request?.request?.questions;
  const parts = [it.flagged === true ? `${NEED_FLAGGED.charAt(0).toLowerCase()}${NEED_FLAGGED.slice(1)}` : null, Number.isSafeInteger(asks) && asks > 1 ? plural(asks, "question") : null, holdsUpText(view, it)].filter((x) => x !== null);
  return parts.length === 0 ? null : parts.join(", ");
}
/** The goals it holds up, else the tasks or jobs that wait for it; a To do's own day. Null for nothing. */
function holdsUpText(view, it) {
  // Issue #1470: a report whose run did not start is a person's again, and one whose day came asks whether it is there.
  if (it.request?.question?.returned && isTodo(it.request.question)) return "its report's run did not start";
  const by = todoDayMs(it.request?.question?.todo?.neededBy ?? null);
  if (Number.isSafeInteger(by)) return `by ${todoDayText(by)}`;
  if (it.kind === "goal-decisions") return null;
  const goals = goalsHeldIds(view, it).length;
  if (goals > 0) return `holds up ${plural(goals, "goal")}`;
  const n = it.request?.request?.blocks;
  if (Number.isSafeInteger(n) && n > 0) return `holds up ${plural(n, "task")}`;
  return typeof it.holds === "string" ? `holds up ${it.holds}` : null;
}

const lineOf = (parts) => parts.filter((x) => x !== null && x !== undefined).map((x, i) => html`${i === 0 ? null : ", "}${x}`);

/** Who a row's request was passed to (issue #1706), an operator's to read. By name for the one who has it too: every operator's page is drawn once. */
export function passedText(view, it) {
  const to = !operatorOf(view) || !it.request ? null : view.data?.passed?.rows?.[holdIdOf(it.request)]?.to ?? null;
  return to === null ? null : `passed to ${to}`;
}

/** That a request shows pictures, where only its line is drawn (issue #1704): how many, for every role, and never what they show. */
export function picturesText(it) {
  const n = it.request?.request?.images;
  return Number.isSafeInteger(n) && n > 0 ? plural(n, "picture") : null;
}

/** One row of Your attention: its mark, what it asks, its project, how long it waits, what it holds up and that it shows a picture. */
function rowHtml(view, it, on) {
  const s = view.data.snapshot;
  const at = Number.isFinite(it.at) ? timeHtml(it.at, view.now, { since: it.since ?? "Since" }) : null;
  const drafted = it.request && draftReady(it.request, view) ? "answer drafted" : null;
  const small = lineOf([at, drafted, passedText(view, it), holdsText(view, it), todoTasksText(it.todoOf?.tasks), picturesText(it)]);
  return html`<li><a class="qi${on ? " qi--on" : ""}" href="${listHref(view, { pick: needKeyOf(it) })}#${NEED_ANCHOR}"${on ? html` aria-current="true"` : null}>${itemMark(it, { viewer: !operatorOf(view) })}<span><b>${rowTitle(view, it)}</b><small>${ptagOf(it.project, s)}${askerHtml(view, it)}<span>${small}</span></small></span></a></li>`;
}

/** One row of One press: its mark, what is wrong, and the button that settles it. */
function pressHtml(view, it, on) {
  const operator = operatorOf(view);
  const act = operator ? readyPress(it) ?? it.act ?? it.acts ?? null : null;
  const ready = operator ? readyText(it) : null;
  return html`<li class="qi-1"><a class="qi${on ? " qi--on" : ""}" href="${listHref(view, { pick: needKeyOf(it) })}#${NEED_ANCHOR}"${on ? html` aria-current="true"` : null}>${itemMark(it, { viewer: !operator })}<span><b>${rowTitle(view, it)}</b>${ready === null ? null : html`<small>${ptagOf(it.project, view.data.snapshot)}<span>${ready}</span></small>`}</span></a>${act === null ? null : html`<div class="qi-b">${act}</div>`}</li>`;
}

/** One goal that waits for decisions, and how many. */
function decisionRow(view, it, on) {
  return html`<li><a class="qi${on ? " qi--on" : ""}" href="${listHref(view, { pick: needKeyOf(it) })}#${NEED_ANCHOR}"${on ? html` aria-current="true"` : null}>${ui.icon("flag", { size: "sm" })}<span><b>${goalWaitsText(it.row)}</b><small>${ptagOf(it.project, view.data.snapshot)}</small></span></a></li>`;
}

/** One request a council has: what it is about and that it votes; it opens here as any other, with what the council made of it so far. */
function councilRow(view, it, on) {
  const item = needTaskOf(view, it);
  const title = !operatorOf(view) ? itemWordOf(it, true) : cutWords((item === null ? null : titleOf(view, item)) ?? rowTitle(view, it));
  return html`<li><a class="qi${on ? " qi--on" : ""}" href="${listHref(view, { pick: needKeyOf(it) })}#${NEED_ANCHOR}"${on ? html` aria-current="true"` : null}>${ui.icon("shield", { size: "sm" })}<span><b>${title}</b><small>${ptagOf(it.project, view.data.snapshot)}<span>${NEEDS_WORDS_OF_PAGE.votes}</span></small></span></a></li>`;
}

const note = (body) => html`<p class="wf-sys__l">${body}</p>`;

/** What the list stands on and could not read, and what waits beside it without needing a person: the sentences every Needs you list says. */
function notesHtml(view, got) {
  const notes = needsNotes(view.data.snapshot, view, got.need, got.items);
  return html`${got.goalsUnread ? note(GOALS_UNREAD) : null}${decisionNotes(got)}${notes}${got.beside ? null : answererNotes(view).map(note)}`;
}

/** Whether a goal may wait for a decision that this read did not see: then nobody says that nothing waits. */
export const decisionsMissing = (got) => got.waiting !== null && (got.waiting.unread || got.waiting.later.length > 0);
/** Which goals' decisions could not be read, in a line, or null. */
export const decisionNotes = (got) => (!decisionsMissing(got) ? null : note(got.waiting.unread ? DECISION_WORDS.unread : `${got.waiting.later.join(", ")}: ${DECISION_WORDS.later}`));

/** Said where a page is asked for one goal and which tasks stand for it was not read: an empty list is then not "none". */
export const GOALS_UNREAD = "The goals could not be read, so what stands for this one is not known. The next refresh tries again.";

/** The answers that wait in line, each with its Undo while it can be taken back: a press is not a page away from the place it was given. */
function answeredHere(view) {
  const rows = answeredRows(view.data.snapshot);
  if (rows.length === 0) return null;
  const operator = operatorOf(view);
  const lines = rows.slice(0, ANSWERED_ROWS).map((p) => {
    const item = askItemOf(view, p);
    const got = operator ? view.data?.requestAnswers?.[p.jobId] ?? null : null;
    const undo = got?.plan && canAct(view) ? ui.actForm({ action: "answer-withdraw", hidden: [["jobId", p.answering], ["queue", got.plan.queue]], label: "Undo", kind: ["sm"], icon: "rerun" }) : null;
    const by = operator ? got?.plan?.by ?? got?.answer?.by ?? p.answeringBy ?? null : null;
    const title = (item === null ? null : titleOf(view, item)) ?? (typeof p.target === "string" ? shortRef(p.target) : "A request");
    const said = isTodo(p.question) ? todoReportedText(by) : `Answered${by === null ? "" : ` by ${by}`}, and pi goes on next`;
    return { mark: "done", title: html`<b>${cutWords(title)}</b><small>${said}</small>`, href: item === null ? null : hrefTo(view, "task", { item }), button: undo };
  });
  return { lines, more: rows.length - lines.length };
}

// ---- one of them, short -----------------------------------------------------------------------------------------------------

/** How many choices the first one has as buttons; the rest, and a person's own words, are where it is open whole. */
const FIRST_CHOICES = 3;
/** How many characters of a request's words, and of why pi suggests what it does, the first one says. */
const FIRST_WORDS = 240;

/** Request `it` of a page's list (`queueOf`), short, to answer where it stands (Home's first): what it holds up, what it asks and is about, what pi suggests and why, its choices and the way to all of it. */
export function askFirst(view, it, { tag = true } = {}) {
  const W = ASK_FIRST_WORDS;
  const s = view.data.snapshot;
  const operator = view.role === "operator";
  const href = needHref(view, it);
  const holds = holdsText(view, it);
  const shows = picturesText(it);
  const about = html`<p class="ask1__w">${itemMark(it, { viewer: !operator })}${tag ? ptagHtml(it.project, s) : null}${askerHtml(view, it)}${holds === null ? null : html`<span>${capital(holds)}</span>`}${Number.isFinite(it.at) ? html`<span>${timeHtml(it.at, view.now, { since: it.since ?? "Since" })}</span>` : null}${shows === null ? null : html`<span>${shows}</span>`}</p>`;
  const title = html`<p class="ask1__q">${rowTitle(view, it)}</p>`;
  const open = ui.btn({ href, kind: ["sm", "ghost"], icon: "chev-r", label: W.details });
  // Why nothing goes on by itself, where pi-dispatch raised it: a task's failed checks, and that a person stopped its follow-ups.
  const raised = it.raised === true && typeof it.detail === "string" ? it.detail : null;
  if (!operator) return html`<div class="ask1" data-ask>${about}${title}${raised === null ? null : html`<p class="ask1__t">${raised}</p>`}<div class="tk__acts">${open}</div></div>`;
  // A request with no words but its question says what it is about: its own summary, else the task it is for.
  const task = it.request ? needTaskOf(view, it) : null;
  const aboutIt = it.request ? [it.more?.summary, task === null ? null : titleOf(view, task)].find((w) => typeof w === "string" && w.trim() !== "" && cutWords(w) !== rowTitle(view, it)) ?? null : null;
  const ready = readyText(it);
  const said = ready !== null ? `${capital(ready)}.` : rowSays(view, it) ?? raised ?? aboutIt;
  const { asked = null } = it;
  // What its council advises is the council's, and pi's own suggestion with its reason is pi's.
  const pi = asked?.pi ?? null, advises = asked?.advised === true ? asked.labelOf?.(asked.suggested) ?? null : null;
  const why = pi !== null && it.flagged !== true && typeof asked.why === "string" ? cutWords(asked.why, FIRST_WORDS) : null;
  const suggests = pi === null || it.flagged === true ? null : html`<p class="ask1__t"><b>${W.suggests} ${pi}.</b>${why === null ? null : ` ${capital(/[.!?\u2026]$/.test(why) ? why : `${why}.`)}`}</p>`;
  const council = advises === null ? null : html`<p class="ask1__t"><b>${W.advises} ${advises}.</b></p>`;
  let buttons = null;
  try {
    buttons = it.answer ? ui.needAnswerForms({ ...it.answer, solid: true, max: FIRST_CHOICES }) : it.residentAnswer ? ui.questionButtons({ ...it.residentAnswer, solid: true, max: FIRST_CHOICES }) : null;
  } catch { /* its choices could not be drawn: it opens whole */ }
  const words = it.request && canAct(view) && buttons !== null ? ui.btn({ href, kind: ["sm"], icon: "edit", label: W.own }) : null;
  // One an approval on its task goes before takes no answer yet, and says so.
  const first = it.request && comesFirst(it.request, view) !== null && typeof it.after === "string" ? html`<p class="ask1__t">${it.after}</p>` : null;
  // What went wrong on its pull request while it waits.
  const beside = it.beside ? html`<p class="ask1__t">${it.beside}</p>` : null;
  return html`<div class="ask1" data-ask data-slot-here>${about}${title}${said === null ? null : html`<p class="ask1__t">${cutWords(said, FIRST_WORDS)}</p>`}${beside}${council}${suggests}${first}<div class="tk__acts">${buttons ?? readyPress(it, true) ?? it.act ?? it.acts ?? null}${words}${open}</div></div>`;
}

/** The ones after the first, a line each: its mark, what it asks, what it says or holds, and whose it is. `tag` whether the project is named. */
export const askNext = (view, items, { tag = true, since = false } = {}) => ui.lineList(items.map((it) => {
  const operator = operatorOf(view);
  // Who looks along reads what pi-dispatch itself says of a line, never a request's words.
  const says = operator ? readyText(it) ?? rowSays(view, it) : since && it.raised === true && typeof it.detail === "string" ? it.detail : null;
  const holds = holdsText(view, it);
  const whose = (tag ? ptagHtml(it.project, view.data.snapshot) : null) ?? askerHtml(view, it);
  return { mark: it.kind === "goal-decisions" ? "flag" : itemMark(it, { viewer: !operator }), title: rowTitle(view, it), small: says !== null ? cutWords(says) : holds === null ? null : capital(holds), href: needHref(view, it), button: operator ? readyPress(it) : null, end: html`<small>${picturesText(it) === null ? null : html`<span>${picturesText(it)}</span>`}${since && Number.isFinite(it.at) ? timeHtml(it.at, view.now, { since: it.since ?? "Since" }) : null}${whose}</small>` };
}), { say: true });

// ---- the open one ------------------------------------------------------------------------------------------------------------

/** What stands behind the answer: what pi-dispatch itself knows of the request, and the folds its task keeps. */
const checkedWays = ({ checked, folds }) => ui.ways([...folds, checked.length === 0 ? null : { icon: "shield", title: "What was checked", small: "by pi-dispatch", body: html`<dl class="wf-props">${checked.map(([k, v]) => html`<div><dt>${k}</dt><dd><span>${v}</span></dd></div>`)}</dl>` }]);

/** The open row in full: what it is about, its pictures, what pi found, the answer beside it, why, what waits for it and what happened. */
export function needInFull(view, it) {
  const operator = operatorOf(view);
  if (it.kind === "goal-decisions") return html`<article class="rq rq--one" id="${NEED_ANCHOR}" tabindex="-1" data-ask data-full aria-label="${goalWaitsText(it.row)}"><header class="rq-h">${ui.icon("flag", { size: "sm" })}${ptagOf(it.project, view.data.snapshot)}<span>${DECISION_WORDS.sub}</span>${decisionsRoadmap(it.row)}</header><h2 class="rq-q">${goalWaitsText(it.row)}</h2><div class="rq-b"><div class="rq-l">${decisionsInFull(it.row, view, NEED_ANCHOR)}</div></div></article>`;
  const item = needTaskOf(view, it);
  const taskHref = item === null ? it.rowHref ?? it.refHref ?? null : hrefTo(view, "task", { item });
  const card = item === null ? null : cardOf(view.data.snapshot, item);
  const record = view.data?.needTask?.item === item ? view.data.needTask.work?.record ?? null : null;
  const p = it.request ?? null;
  const run = p !== null && typeof p.resident !== "string";
  const lines = !operator || (card === null && record === null) ? [] : storyOf(card, record, view, { max: STORY_LINES, answers: run ? answersOf([p], record, view) : [] });
  const story = lines.length === 0 ? null : storyHtml(lines, view);
  const common = { now: view.now, viewer: !operator, story, more: taskHref, titleHref: operator ? taskHref : null, goals: operator ? goalsHeldHtml(view, p !== null ? holdIdOf(p) : it.hold?.[0] ?? null) : null, id: NEED_ANCHOR, task: item === null ? null : titleOf(view, item), readers: allAnswerers(view) };
  if (it.withCouncil === true) {
    const at = typeof it.council.project === "string" ? councilHref(it.council.project, it.council.id) : null;
    const said = html`${standsText(it.council, view.now)}. ${operator ? DECIDE_NOW_TEXT : null}`;
    const acts = operator ? html`${canAct(view) ? decideNowForm(it.council) : null}${at === null ? null : ui.btn({ href: at, kind: ["sm", "ghost"], icon: "chev-r", label: "See its votes" })}` : null;
    return needCalmHtml({ ...it, answer: null, residentAnswer: null, acts, after: null, detail: said, why: null, suggest: null }, common);
  }
  // Which request the choice in the address is about: the one it picks, and of an address that picks none the open one.
  const pick = needKeyOf(it), q = view.query ?? {}, mine = (q.pick ?? pick) === pick;
  if (!run) {
    // Issue #1872: an always-on automation's To do is done with here too. Tasks takes the choice a person presses in its own address, and is where the
    // other pages that draw it lead; the one it was pressed on is the one the address picks.
    const here = view.page === "tasks" ? { ...q, do: null } : {};
    const own = residentTodoParts(it, view, { id: "ans-1", address: (over) => hrefTo(view, "tasks", { ...here, pick, ...over }), stays: q.do === undefined, mine });
    return needCalmHtml(own.item, { ...common, parts: own.parts });
  }
  const got = requestParts(p, view, { id: "ans-1", at: (over) => askHref(view, p, over), mine });
  // Why no draft stands for it, or that one is on its way, as its task's own page says it at its top.
  const draft = draftStateOf(p, view), pause = pauseOf(p, view);
  const drafted = draft === null ? null : html`<p class="ny__s">${draft.text.startsWith(draft.title) ? null : html`${draft.title}. `}${draft.text}${draft.href ? html` <a class="link" href="${draft.href}">${draft.label}</a>` : null}</p>`;
  return needCalmHtml(blocksNamed(got.item, view, item), { ...common, parts: got.parts, who: askerOf(view, p), out: item === null ? null : forgeOut(view, item), under: html`${approvalEndsHtml(p, view)}${drafted}${pause}${checkedWays(got)}` });
}

/** `p-wtc-you`: what needs a person, beside the one that is open. One line where nothing does; the list alone where one button settles each. */
export function needsPanel(view) {
  if (view.query?.view === "list") return html``;
  const got = queueOf(view);
  const W = NEEDS_WORDS_OF_PAGE;
  const operator = operatorOf(view);
  const head = (n) => html`<div class="tln__h tone-parked">${ui.icon("comment", { size: "sm" })}<h2>${operator ? W.needs : W.needsViewer}</h2>${ui.tip(NEEDS_YOU_HELP)}${n === null ? null : html`<b>${n}</b>`}</div>`;
  if (got === null) return html`<div class="nq nq--own"><div class="qu">${head(null)}${note(snapshotMissingText(view))}</div></div>`;
  const { need, items, shown, council, picked, counted, filtered, part, parts } = got;
  const lanes = view.data.snapshot.work?.read ?? null;
  // What the list stands on and could not read: then its count is a floor, and an empty list says nothing of "nothing".
  const short = need.unread.length > 0 || lanes !== "whole" || got.goalsUnread || decisionsMissing(got);
  const n = counted === null ? "not known" : `${counted.atLeast ? "at least " : ""}${count(counted.count)}`;
  const notes = notesHtml(view, got);
  const waits = got.beside ? council.slice(0, BESIDE.council) : [];
  if (items.length === 0 && waits.length === 0 && got.decisions.length === 0 && picked === null && got.hidden === 0 && (!got.beside || answeredRows(view.data.snapshot).length === 0)) {
    const says = got.goalsUnread ? W.emptyGoal : short ? W.emptyRead : filtered ? (operator ? W.emptyFilter : W.emptyFilterViewer) : need.noWorker ? W.emptyStopped : operator ? W.emptyTitle : W.emptyViewer;
    const good = !short && (filtered || !need.noWorker);
    const tail = filtered || short || decisionsWait(view.data.snapshot) ? null : waitingTail(view.data.snapshot, view);
    return html`<div class="nq nq--none"><p class="tln__h tone-${good ? "ok" : "attention"}">${good ? ui.mark("ready") : markHtml("failed")}<span>${says}${tail === null || tail === "" ? null : html`<small>${capital(tail.replace(/^[,;]\s*/, ""))}</small>`}</span></p>${notes}</div>`;
  }
  const rows = (list, title, draw) => (list.length === 0 ? null : html`<p class="qu-h">${title}</p><ul>${list.map((it) => draw(view, it, it === picked))}</ul>`);
  const tab = (over) => listHref({ ...view, page: "parked", query: { project: view.query?.project ?? null, goal: view.query?.goal ?? null, q: view.query?.q ?? null } }, over);
  const more = got.beside
    ? (got.more > 0 ? html`<a class="cl-more" href="${tab()}">${count(got.more)} more</a>` : null)
    : parts === 1 ? (got.more > 0 ? note(`${count(got.more)} more could not be listed here.`) : null)
      : html`<div class="qu-p">${ui.pager({ newer: part === 1 ? null : listHref(view, { part: part === 2 ? null : part - 1 }), older: part === parts ? null : listHref(view, { part: part + 1 }), newerLabel: "More urgent", olderLabel: "Less urgent" })}</div>`;
  const answered = got.beside ? answeredHere(view) : null;
  const inLine = answered === null ? null : html`<p class="qu-h">${W.answered}</p><ul>${answered.lines.map((l) => html`<li class="qi-1"><a class="qi"${l.href === null ? null : html` href="${l.href}"`}>${ui.mark("ready")}<span>${l.title}</span></a>${l.button === null ? null : html`<div class="qi-b">${l.button}</div>`}</li>`)}</ul>`;
  const votes = got.beside && council.length > waits.length ? html`<a class="cl-more" href="${tab()}#p-wtc-all">${count(council.length - waits.length)} more</a>` : null;
  const list = html`<nav class="qu" aria-label="${operator ? "What needs you" : "What waits for a person"}">${head(n)}${rows(shown.filter((it) => !isPress(it)), operator ? W.attention : W.attentionViewer, rowHtml)}${rows(got.decisions, W.goals, decisionRow)}${rows(shown.filter(isPress), W.press, pressHtml)}${more}${rows(waits, W.council, councilRow)}${votes}${inLine}<div class="qu-n">${notes}</div></nav>`;
  return html`<div class="nq${picked === null ? " nq--list" : ""}" data-slot-above>${list}${picked === null ? null : needInFull(view, picked)}</div>`;
}

// ---- what the tab has beside it ----------------------------------------------------------------------------------------------

/** Each council that decided and is back in shadow by itself (#1241), for 7 days: why, and where a person lets it decide again. */
function backLines(view, back) {
  const person = operatorOf(view) ? "you" : "a person";
  return (Array.isArray(back) ? back : []).map((row) => {
    const at = councilSettingsHref(row.project);
    return { mark: markHtml("fix"), title: html`${row.project}'s council is back in shadow<small>Since ${clockHtml(row.ended.at, view.now)}: ${backText(row, person)}. Every request of ${row.project} comes to ${person} again.</small>`, href: councilHref(row.project), button: at === null ? null : ui.btn({ href: at, kind: ["sm"], label: "Its settings" }) };
  });
}

/** What each project's council settled in the last 7 days, a line for each that opens the council's page; in shadow what it would have. */
function settledLines(view, got) {
  const by = new Map();
  for (const record of got.rows) {
    const row = by.get(record.project ?? null) ?? { settled: 0, would: 0, no: 0 };
    // An agent's copy has the outcome and not what went on by it.
    if (settledBy(record) || record.outcomes?.includes("settled")) { row.settled += 1; if (record.person !== null && record.person !== undefined) row.no += 1; } else row.would += 1;
    by.set(record.project ?? null, row);
  }
  // An agent's copy names no project, so what is past the rows is one number there.
  for (const [project, n] of Array.isArray(got.rest) ? got.rest : got.more > 0 ? [[null, got.more]] : []) { const row = by.get(project) ?? { settled: 0, would: 0, no: 0 }; row.more = n; by.set(project, row); }
  return [...by].map(([project, row]) => {
    const n = row.settled + row.would + (row.more ?? 0);
    const small = [row.settled > 0 ? `${count(row.settled)} went on by its vote${row.no > 0 ? `, and a person said no to ${count(row.no)}` : ""}` : null, row.would > 0 ? `${count(row.would)} in shadow, where the choice stayed a person's` : null, row.more > 0 && row.settled + row.would > 0 ? `${count(row.more)} older` : null].filter((x) => x !== null).join("; ");
    const at = project === null ? null : councilSettingsHref(project);
    return { mark: "done", title: html`${NEEDS_WORDS_OF_PAGE.settled}${project === null ? null : ` of ${project}`}, ${count(n)} in 7 days<small>${small}. Each with its votes and its run.</small>`, href: project === null ? null : councilHref(project), button: at === null ? null : ui.btn({ href: at, kind: ["sm"], label: "Its settings" }) };
  });
}

/** `p-wtc-all`: what the councils have and settled, and what was answered and waits for its run. Each part only where there is any. */
export function needsRest(view) {
  const s = view?.data?.snapshot ?? null;
  if (s === null) return html``;
  const got = queueOf(view);
  const W = NEEDS_WORDS_OF_PAGE;
  const part = (title, body) => html`<h3 class="wf-h3">${title}</h3>${body}`;
  const council = got.council.slice(0, NEEDS_COUNCIL_ROWS).map((it) => {
    const item = needTaskOf(view, it);
    const title = !operatorOf(view) ? itemWordOf(it, true) : cutWords((item === null ? null : titleOf(view, item)) ?? rowTitle(view, it));
    return { mark: "shield", title: html`${title}<small>${ptagOf(it.project, s)} ${standsText(it.council, view.now)}</small>`, href: typeof it.council.project === "string" ? councilHref(it.council.project, it.council.id) : null, button: canAct(view) ? decideNowForm(it.council) : null };
  });
  const settled = view.data.councilsSettled ?? null;
  const read = settled !== null && !settled.unreachable;
  const lines = read ? [...backLines(view, settled.back), ...settledLines(view, settled)] : [];
  const answered = answeredHere(view);
  // Which projects have a council is in the projects file, so with that unread nobody knows what was settled.
  const unread = s.projects?.invalid || s.projects?.unreadable ? fileTrouble(s.projects, "projects file", s) : settled?.unreachable ? W.settledUnread : null;
  const lost = settled?.unreadable > 0 ? note(`${plural(settled.unreadable, "council is", "councils are")} not shown: a newer release wrote ${settled.unreadable === 1 ? "it, or its record is" : "them, or their records are"} damaged.`) : null;
  const parts = [
    got.council.length === 0 ? null : part(W.withCouncil, html`${ui.lineList(council, { say: true })}${got.council.length > council.length ? note(`${count(got.council.length - council.length)} more are with a council.`) : null}`),
    lines.length === 0 && lost === null && unread === null ? null : part(W.settled, html`${lines.length === 0 ? null : ui.lineList(lines, { say: true })}${lost}${unread === null ? null : note(unread)}`),
    answered === null ? null : part(W.answered, html`${ui.lineList(answered.lines, { say: true })}${answered.more > 0 ? note(`${count(answered.more)} more wait for their run.`) : null}`),
  ].filter((x) => x !== null);
  if (operatorOf(view)) parts.push(ui.ways([{ icon: "edit", title: "Answers pi may draft", small: "its rules", href: hrefOf("answer-rules") }]));
  return parts.length === 0 ? html`` : html`<div class="wf-card" data-slot-above>${parts}</div>`;
}
