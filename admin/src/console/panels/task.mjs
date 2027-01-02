/**
 * A task's own page (issue #1357, the WorkTaskCalm card): one issue or pull request pi works on, by its reference
 * (`/tasks/<item>`), in every lane it can be in. While it needs a person it leads with the request in full and every way to
 * answer it (`request.mjs`); else with what happens now. Beside it its facts, what every run on it was and cost, and under
 * it, while it asks, how a request is written and how an answer travels.
 *
 * WHERE EACH PART COMES FROM. The task is the board's card for that item (`task-board.mjs`, one rule for its lane), its work
 * record (`data.task`) and the snapshot's rows; the words for each are the board's and its side panel's (`tasks.mjs`), so
 * the two never say one task two ways. A task no lane holds is told from its record alone, and one with no record is said to
 * be none.
 *
 * WHAT A ROLE SEES. The same parts; a viewer, and an agent's page, get no title, no words of pi's or a request's, no check
 * names and no buttons. A skill's declared steps are the repository's own words and show to every role (#1355).
 */
import { otherAgentOf, piMayGoOn, planUsedParts, workersOf } from "../../run-agent.mjs";
import { isTodo, todoHeld } from "@edgehero/pi-dispatch/question-todo";
import { TODO_WORDS, todoClosedSites, todoPlace, todoWordsOf } from "../todo-part.mjs";
import { isProtectedChange } from "../../protected-change-view.mjs";
import { councilHas } from "../../council-view.mjs";
import { followUpAsksEnd, followUpEndLeft, followUpFactText, followUpItemText, followUpMachineText, followUpStoppedText, followUpWhyText, isAsked, meanwhileText } from "../../follow-up-words.mjs";
import { CHANGE_WORDS, changeThen, changesDone, checksWait, reachTable } from "../protected-change-part.mjs";
import { FORGE_LABELS, shortRef, wholeRef } from "../../words.mjs";
import { forgeLinkOf } from "../../read-model.mjs";
import { FOUND_MAKING_MS } from "@edgehero/pi-dispatch/finish-line";
import { forecastEnd } from "@edgehero/pi-dispatch/goal-path";
import { localShort } from "@edgehero/pi-dispatch/local-item";
import { sumPlanUsed } from "@edgehero/pi-dispatch/run-history";
import { folderAsk, folderSoFar, folderWords } from "./folder-task.mjs";
import { WORK_NEWER, waitingSinceOf, workAskedWord, workedAndWaited } from "../../work-view.mjs";
import { repositoryPath } from "../../transcript-files.mjs";
import { html, linesOf } from "../html.mjs";
import { hrefOf } from "../addresses.mjs";
import { givenRest } from "./given.mjs";
import * as ui from "../kit.mjs";
import { foldHtml, holdIdOf, itemMark, onItsTask, taskHoldId, wholeWithin } from "../needs-you.mjs";
import { askedIn, needCalmHtml, needsGround } from "../needs-calm.mjs";
import { goalLeft, goalMark, goalRow, isDone, stateOf, stateWord } from "../goals-draw.mjs";
import { settledList } from "../settled-part.mjs";
import { cardOf, cardQuestions, raisedKindOf, requestsOf, residentQuestionIdOf } from "../task-board.mjs";
import { waitContextOf, waitMoreHtml } from "../wait-words.mjs";
import { RUN_ID_RE, aboutHtml, ageText, canAct, count, dayText, doneHtml, draftsUnread, durText, moneyHtml, plural, snapshotMissingText, clockHtml, nextHtml, withCreditHtml } from "./common.mjs";
import { END_WORDS, endChoiceText, endTagText, taskEndBody } from "../task-end-part.mjs";
import { comesFirst, pauseAt, pauseHtml, pauseLineHtml } from "../pause-part.mjs";
import { START_LANES, startBody } from "../task-start-part.mjs";
import { PASS_ACTION } from "../pass-actions.mjs";
import { DONE_TELL_ACTION } from "../done-tell-actions.mjs";
import { isOver } from "@edgehero/pi-dispatch/needs-done";
import { DECIDE_NOW_TEXT, choiceHtml, councilHref, decideNowForm, saidNoText, sayNoText, standsText } from "../council-part.mjs";
import { HOME_LANES, ptagHtml } from "./frame.mjs";
import { allAnswerers, anyAnswerer } from "./looks-along.mjs";
import { needHref, nextAskOf, rowTitle } from "./needs.mjs";
import { hrefTo, needsItemsOf, needsOf, projectSlot, projectsByJob } from "./overview.mjs";
import { chainInput, chainParts, doneOf, grantMerged, waitHelp, waitHtml } from "./task-chain.mjs";
import { taskChain } from "../../task-chain.mjs";
import { beyondForecast, lengthText, toldText, turnOf, whenOf } from "../../when-done.mjs";
import { awayTaskOf, cutTaskOf } from "../away-rows.mjs";
import { awayWaitSaid, taskCut } from "./host-away.mjs";
import { loginWaitSaid } from "./login-wait.mjs";
import { SET_WORDS, setParts, setSay, setSpent } from "../set-part.mjs";
import { setOfItem } from "../../work-set-view.mjs";
import { answeringJobOf, answersOf, approvalEndsHtml, blockItemOf, draftStateOf, requestParts, residentTodoParts, withdrawQuestionHtml } from "./request.mjs";
import { workBody } from "./run.mjs";
import { FIX_MARK, NO_MARK, READY_MARK, TASK_WORDS, actsOf, activeRow, closedWhileWorking, doingWords, endedHtml, stepLead, factsOf, followActs, followUpOf, hoodOf, itemParts, laneTime, needOf, openedByOf, progressOf, ptagOf, pullRequestOf, sayOf, settledHere, stepsPart, storyOf, taskStepOf, titleOf, triggerWords, waitActs, waitLine } from "./tasks.mjs";

/** The page's own words, the WorkTaskCalm card's, for the ledger and the tests. */
export const TASK_PAGE_WORDS = Object.freeze({
  // Issue #1872: the other way round, the task that a To do holds up.
  waitsTodo: "It waits for something to do",
  waitsTodoSmall: "once that is done and told, this goes on",
  itsGoal: "Its goal",
  fresh: "Your answer starts a new run of the flow that asked.",
  // Issue #1719: of the answers about main, the others only change what waits or what is merged.
  freshMain: "Only Try once more and your own words start a new run of the fix.",
  needs: "Needs you",
  answered: "Its answer",
  reported: "Its answer",
  now: "Now",
  when: "When is it done?",
  story: "What happened",
  soFar: "So far",
  read: "What pi read",
  pass: "Pass it to someone",
  passSays: "Every operator reads the name beside the request, and any of them can still answer it. Nobody gets a message.",
  road: "On the roadmap",
  forecast: "Its forecast",
  most: "Most took",
  whenWhat: "About when",
  took: "It took",
  foundOne: "Found later, a task of its own",
  foundMany: "Found later, tasks of their own",
  foundJoined: "Found later, added to",
  unjudged: "No review looked at these lines.",
  stop: "Stop this task",
  unline: TASK_WORDS.unline,
  settled: "What is settled",
  settledDoes: "Later runs and reviews of this task work by these answers. pi can't ask one of them again, unless it says what changed since.",
  settledUnread: "What is settled on this task could not be read. Its runs read it for themselves.",
  settledViewer: "Its runs and reviews work by them. An operator reads what was asked and answered.",
  done: "Done means",
  doneHelp: Object.freeze({ what: "Done means", body: "The lines that are true once this task is done. A review judges the change by them alone. Anything else it finds becomes an issue of its own, or a comment where the same issue is open already, unless it breaks something that works, or affects security or safety. No run changes them: only a person does.", docs: "docs/work.md#when-a-task-is-done" }),
  donePi: "pi wrote them from the issue.",
  doneIssue: "The issue's own list. Change it there, or here.",
  doneNone: "Nobody wrote yet when it is done. The next run that completes does, unless you do.",
  doneUnread: "When this task is done could not be read. Its runs and reviews read it for themselves.",
  doneViewer: "An operator reads them.",
  doneFound: "Found later, now an issue of its own",
  doneFoundMany: "Found later, now issues of their own",
  doneFoundLeft: "Found later, beside these lines",
  doneChange: "Change these lines",
  doneWrite: "Write them yourself",
  doneBox: "One line for each thing that is then true",
  doneSet: "Set Done means",
  message: "Message pi",
  noOwn: "There is no such task: it was never made here, or it ended more than 35 days ago.",
  noRecord: "No task by this reference: pi has started nothing on it and nothing of it waits. A task begins with a trigger's label on an issue, or its phrase in a comment.",
  before: "Before it starts",
  recordOnly: "Nothing runs, waits or asks on this task now. What pi did on it is beside and below.",
  notInCopy: "Nothing runs, waits or asks on this task now. Whether pi worked on it before is not in this copy of the page.",
  oldRecord: "This console reads no work records, so what earlier runs did on this task is not shown.",
  cancel: "Cancel the attempt",
  endLater: "How it ends is asked once what waits is answered.",
});

/** The worker's reason for a job dropped at pickup because its item had closed (`item-closed.mjs`, held equal by a test). */
export const ITEM_CLOSED = "item-closed";

const operatorOf = (view) => view?.role === "operator";
const itemOf = (view) => (typeof view?.query?.item === "string" ? view.query.item : "");

/** The page's view as the side panel's words take it: the task open is the one the page is of. */
const boardView = (view) => ({ ...view, query: { ...view.query, open: itemOf(view) } });

/**
 * The task's card, in line once everything it asked has its answer there. The lanes leave a question asked without a
 * conversation in Needs you until a worker takes its answer's run, since only an operator's own read finds that run.
 */
function withAnswers(card, requests, view) {
  if (card?.lane !== "you" || requests.length === 0) return card;
  const jobs = requests.map((p) => answeringJobOf(p, view));
  const row = (Array.isArray(view.data?.snapshot?.waiting?.rows) ? view.data.snapshot.waiting.rows : []).find((r) => jobs.includes(r?.jobId));
  return row === undefined || jobs.includes(null) ? card : { ...card, lane: "line", since: row.queuedAt ?? null, waits: [...new Set([row.jobId, ...card.waits])] };
}

/** What the page knows of its task: its card, its record, the run that says the rest, and the requests that wait on it. */
function taskOf(view) {
  const s = view.data?.snapshot ?? null;
  const item = itemOf(view);
  const task = view.data?.task ?? null;
  const requests = requestsOf(s, item);
  return { s, item, card: withAnswers(cardOf(s, item), requests, view), record: task?.work?.record ?? null, work: task?.work ?? null, run: task?.run ?? null, roadmap: task?.roadmap ?? null, requests };
}

/** The question of the one request that is open here, where it is short enough to be the page's own title; null for any other task, and for a reader who may not read it. */
function taskAsks(view) {
  const { s, card, requests } = taskOf(view);
  if (!operatorOf(view) || requests.length !== 1 || cardQuestions(card).length > 0 || requests[0].reason === "awaiting-approval" || isTodo(requests[0].question)) return null;
  const [item] = needsItemsOf({ questions: requests, failedRows: [], failingHosts: [], waits: [], residents: [], roadmaps: [] }, view, projectsByJob(s));
  return item?.quote === true && item.request?.request?.questions === undefined ? askedIn(item.leadWhole ?? item.lead).title : null;
}

/** Its heading: what it asks, where one question is open (issue #1706), else its title to an operator who may read it, else its reference. */
export const taskTitle = (view) => taskAsks(view) ?? titleOf(view, itemOf(view)) ?? shortRef(itemOf(view));

/** The goals a task is for, by name and each opening its page: an operator's, since a goal's name is. */
const goalsFor = (view, item) => (!operatorOf(view) || !Array.isArray(view.data?.goals?.goals) ? [] : view.data.goals.goals.filter((g) => g.ended === undefined && g.name !== null && g.tasks.some((x) => x.ref.toLowerCase() === item.toLowerCase())));

/** The line under it: its project, its title where the heading is what it asks, and the goals it is for; its reference where neither says which task it is. */
export function taskHeadline(view) {
  const { s, item, card, record, requests } = taskOf(view);
  const project = card?.project ?? record?.project ?? requests[0]?.project ?? null;
  const title = titleOf(view, item);
  // Where its heading is its reference already, its repository says the rest of it.
  const named = title === null && localShort(item) === null ? itemParts(item)?.repo ?? item : shortRef(item);
  const goals = goalsFor(view, item);
  return html`${ptagOf(project, s)}${project === null ? null : " "}${taskAsks(view) !== null && title !== null ? html`${title} ` : null}<span class="tk__ref" title="${wholeRef(item)}">${named}</span>${goals.map((g) => html` · <a class="link" href="${hrefOf("goal", { id: g.id })}">${g.name}</a>`)}`;
}

const forgeHref = (view, item) => {
  const parts = itemParts(item);
  return parts === null ? null : forgeLinkOf({ kind: parts.kind, target: item.slice(parts.kind.length + 1) }, view.data?.env ?? view.env ?? {});
};
/** The task on its forge, as a request's head says it; null for one that is on none, or whose address the kit would not write as a browser reads it back. */
export function forgeOut(view, item, { label = null, btn = null } = {}) {
  // A task pi-dispatch keeps itself is on no forge, and its page says which one it is.
  if (localShort(item) !== null) return html``;
  const href = forgeHref(view, item);
  try {
    return typeof href === "string" ? ui.outLink({ href, label: label ?? `on ${FORGE_LABELS[itemParts(item).kind] ?? "its forge"}`, btn }) : null;
  } catch {
    return null;
  }
}

/** The same as a line of its own ("Open on GitHub"), where nothing else on the page leads there. */
function forgeWhole(view, item) {
  const href = localShort(item) === null ? forgeHref(view, item) : null;
  try {
    return typeof href === "string" ? html`<p>${ui.outLink({ href, label: `Open on ${FORGE_LABELS[itemParts(item).kind] ?? "its forge"}` })}</p>` : null;
  } catch {
    return null;
  }
}

/** The head's buttons: Message pi while its run takes a message, and Stop this task, which offers what can be stopped of it now (`stopParts`). */
export function taskHeadEnd(view) {
  const { card } = taskOf(view);
  const working = card?.lane === "work" ? card.jobs[0] : null;
  const row = working === null ? null : activeRow(view, working);
  const message = canAct(view) && row?.steer === true && row.steerOpen === true ? ui.btn({ href: `${hrefTo(view, "run", { id: working })}#p-chat`, icon: "steer", label: TASK_PAGE_WORDS.message }) : null;
  const stop = stopParts(view);
  return message === null && stop === null ? html`` : html`<div class="tk__acts">${message}${stop === null ? null : ui.headMenu({ label: TASK_PAGE_WORDS.stop, icon: "cancel", ...stop })}</div>`;
}

/** What Stop this task offers: withdraw what it asks, cancel the attempt at work, or take it out of line; how it stands first. Null where nothing of it can be stopped here. */
function stopParts(view) {
  const { item, card, record, requests } = taskOf(view);
  if (!canAct(view)) return null;
  // Once it has its answer the question is not open to withdraw, and an answer in line is taken back where it is said (`answeredHtml`).
  const withdraws = requests.filter((p) => answeringJobOf(p, view) === null).map((p) => withdrawQuestionHtml(p, view)).filter((x) => x !== null);
  if (card?.lane === "line" && requests.some((p) => view.data?.requestAnswers?.[p.jobId]?.plan)) return null;
  const cancels = card === null || !["work", "line"].includes(card.lane) ? [] : actsOf(card, boardView(view), { cancel: card.lane === "work" ? TASK_PAGE_WORDS.cancel : TASK_PAGE_WORDS.unline }).slice(-1).filter(() => card.lane === "work" ? activeRow(view, card.jobs[0]) !== null : true);
  const ends = card?.followUp ?? record?.followUps ?? null;
  // Its end, where a person may give it one: the same act as How should this task end? has, here in its known place.
  const closes = localShort(item) === null && (card?.pr ?? record?.pr ?? null)?.state === "open" && (followUpAsksEnd(ends) || followUpEndLeft(ends)) ? [ui.actForm({ action: "task-end", hidden: [["item", item], ["choice", "close"]], label: END_WORDS.close, kind: ["sm", "danger"], icon: "cancel" })] : [];
  if (withdraws.length === 0 && cancels.length === 0 && closes.length === 0) return null;
  const say = card?.lane === "work" ? "pi is at work on it." : card?.lane === "line" ? "It is in line, and nothing runs." : "It waits for you, and nothing runs.";
  return { say: html`<b>${say}</b> What should happen to it?`, body: html`${withdraws}${cancels}${closes}` };
}

// ---- the states a line says (the card's `p-wkc-states`) -------------------------------------------------------------------------------

/** One state as its tile: its mark, its title, its sentence and at most one action. */
const tile = ({ mark = NO_MARK, title, text, acts = null }) => html`<article class="stt">${mark}<div><b>${title}</b><p>${text}</p>${acts === null ? null : html`<div class="tk__acts">${acts}</div>`}</div></article>`;
const ASK_MARK = (view) => ui.mark("ask", { you: view?.role === "operator" });

/**
 * What stands over the page beside what it needs, each a line: a pull request that went wrong while a person is asked, its
 * issue closed while pi works or before it started, its follow-ups, its draft, the task its pull request belongs to, and what
 * could not be read. Nothing where nothing of it holds.
 */
export function taskStates(view) {
  const { s, item, card, record, work, requests } = taskOf(view);
  if (s === null) return html``;
  const operator = operatorOf(view);
  const said = [];
  const asking = requests.filter((p) => answeringJobOf(p, view) === null && todoHeld(p.question, view.now) === null);
  for (const p of asking) {
    // Issue #1240: its project's council has it now. A person may decide it all the same, and Decide now gives them the votes so far.
    if (councilHas(p.council, view.now)) said.push(tile({ title: TASK_WORDS.withCouncil, text: `${standsText(p.council, view.now)}. ${canAct(view) ? DECIDE_NOW_TEXT : "A person may decide it at any time."}`, acts: canAct(view) && typeof p.council.id === "string" ? decideNowForm(p.council) : null }));
    // Issue #1571: no draft of one that cannot be answered yet.
    const d = comesFirst(p, view) !== null ? null : draftStateOf(p, view);
    if (d !== null) said.push(tile({ mark: d.mark === "ask" ? ASK_MARK(view) : NO_MARK, title: d.title, text: d.text, acts: d.href ? html`<a class="link" href="${d.href}">${d.label}</a>` : null }));
  }
  // Issue #1241: what a council settled by itself, while the run that goes on by it works or waits: a person reads here that they were not asked, and how to say no.
  const settled = asking.length > 0 ? null : settledHere(view)[0] ?? null;
  if (settled !== null && ["work", "line"].includes(card?.lane) && [...(card.jobs ?? []), ...(card.waits ?? [])].includes(settled.settled.runId)) {
    const n = count(settled.members.length);
    const votes = html`<a class="link" href="${councilHref(settled.project, settled.id)}">Its votes</a>`;
    said.push(settled.person === null
      ? tile({ mark: READY_MARK, title: TASK_WORDS.settled, text: html`${n} of ${n} chose ${choiceHtml(settled) ?? "the same"}, so pi went on at ${clockHtml(settled.settled.at, view.now)} without asking ${operator ? "you" : "a person"}. ${sayNoText(view, settled, { state: card.lane === "line" ? "waits" : "works" })}`, acts: votes })
      : tile({ mark: settled.unstopped === null ? NO_MARK : FIX_MARK, title: settled.unstopped === null ? "A person said no to the council" : "Its stop was not confirmed", text: settled.unstopped === null ? `They ${saidNoText(settled)}.` : "A person said no, and no machine has said that the run stopped. It is told again every minute until it has ended.", acts: votes }));
  }
  const pr = card?.pr ?? record?.pr ?? null;
  // Issue #1309: what went wrong on its pull request while a person is asked. The request holds any follow-up, so the answer is first.
  const meanwhile = asking.length === 0 ? null : meanwhileText({ pr, checks: card?.checks ?? record?.checks ?? null, mergeable: card?.mergeable ?? record?.mergeable ?? null });
  if (meanwhile !== null) {
    const conflict = (card?.mergeable ?? record?.mergeable) === "conflict";
    const red = (card?.checks ?? record?.checks)?.state === "failed";
    said.push(tile({ mark: ASK_MARK(view), title: `${conflict && red ? "Failed checks and a conflict" : conflict ? "A conflict" : "Failed checks"} while it waits`, text: `${meanwhile.replace(/^Meanwhile (.)/, (_, c) => c.toUpperCase())} ${asking.every((p) => isTodo(p.question)) ? (operator ? "Report the To do first; then pi goes on." : "A person reports the To do first.") : operator ? "Answer the question first; then pi goes on." : "A person answers the question first."}` }));
  }
  const closed = closedWhileWorking(card);
  if (closed !== null) {
    const [cancel] = actsOf(card, boardView(view), { cancel: TASK_PAGE_WORDS.cancel }).slice(-1);
    said.push(tile({ mark: FIX_MARK, title: closed, text: "The attempt keeps running unless a person cancels it.", acts: cancel ?? null }));
  }
  const last = card?.last ?? null;
  const lastReason = last?.reason ?? (Array.isArray(record?.runs) ? record.runs[0]?.reason : null) ?? null;
  if (lastReason === ITEM_CLOSED && card?.lane !== "work" && card?.lane !== "line") said.push(tile({ title: `Its ${(card?.type ?? record?.type) === "pull_request" ? "pull request" : "issue"} closed before it started`, text: "The waiting attempt was dropped at pickup. Nothing was spent on it." }));
  said.push(...followUpTiles(view, card, record, card !== null && card.lane === "you" && requests.length === 0 && ["task-end", "task-ended", "follow-ups-stopped", "checks-failed", "conflict"].includes(raisedKindOf(card))));
  if (record !== null && record.item !== item) said.push(tile({ title: "Part of another task", text: html`This pull request is the job's own for <a class="link" href="${hrefTo(view, "task", { item: record.item })}">${shortRef(record.item)}</a>, where its runs and questions are.` }));
  // Where nothing else of the task is drawn, the page's one card says its record was not read, and no tile says it again.
  if (work?.unread && (card !== null || requests.length > 0)) said.push(tile({ mark: FIX_MARK, title: "Read in part", text: TASK_WORDS.recordUnread }));
  if (work?.newer) said.push(tile({ mark: FIX_MARK, title: "Read in part", text: WORK_NEWER }));
  if (s.parkedUnreachable) said.push(tile({ mark: FIX_MARK, title: "Not known whether it asks", text: TASK_WORDS.asksUnread }));
  // A draft is an offer, so a page that could not read whether one stands says that and never that there is none.
  if (asking.some((p) => p.reason !== "awaiting-approval") && draftsUnread(view.data?.answerer)) said.push(tile({ mark: FIX_MARK, title: "Not known whether a draft stands", text: `The answer rules' results could not be read. ${operator ? "You can answer without one." : "The next refresh tries again."}` }));
  if (operator && view.data?.workTitles?.unreachable === true) said.push(tile({ mark: FIX_MARK, title: "No title", text: "Its title could not be read, so the page shows its reference. The next refresh tries again." }));
  return said.length === 0 ? html`` : html`<div class="stts">${said}</div>`;
}

/**
 * Where its follow-ups stand (issue #1309 part 3), from the record's closed words: going back to pi, one more asked for, stopped
 * and why, or in shadow. A person's acts on one that stopped stand here only where the card under it, what the task needs, does not
 * draw them (`needsFollow`): while a request waits, or in another lane. Their previews say what each one holds back.
 */
function followUpTiles(view, card, record, needsFollow) {
  const f = card?.followUp ?? record?.followUps ?? null;
  if (f === null || f.word === null || f.word === undefined) return [];
  const open = (card?.pr ?? record?.pr ?? null)?.state === "open";
  const chosen = f.end ? endChoiceText(f.end.choice) : null;
  if (isAsked(f)) return [tile({ title: chosen === null ? "One more follow-up asked for" : "Its last round is asked for", text: chosen === null ? "A person asked for one more. The next look at its pull request sends it, unless something else is pushed first or an hour passes." : `A person ended this task: ${chosen}. The next look at its pull request sends it, or it asks again how it ends.`, acts: open ? stopAct(view) : null })];
  const why = followUpWhyText(f);
  // Issue #1321: the steps say that it goes back to pi; here, what it waits for.
  if (followUpMachineText(f) !== null) return [tile({ title: "Waits for its machine", text: `It was placed on ${f.machine}, which is not running, and goes ${followUpMachineText(f)}.` })];
  if (f.word === "stopped") {
    if (needsFollow) return [];
    if (chosen !== null && !followUpEndLeft(f)) return [tile({ title: "A person ended this task", text: why })];
    // While a question waits on it, how it ends is asked after that answer, which may change what is left.
    if (followUpAsksEnd(f)) return [tile({ mark: FIX_MARK, title: "Its rounds ended", text: `${followUpStoppedText(f)} ${TASK_PAGE_WORDS.endLater}` })];
    return [tile({ mark: FIX_MARK, title: f.why === "person" ? "Nobody follows it" : "Follow-ups stopped", text: f.why === "person" ? why : followUpStoppedText(f), acts: open ? followActs(card ?? { item: itemOf(view), followUp: f }, view, false) : null })];
  }
  if (f.word === "would" || f.word === "would-stop") {
    const index = view.data?.task?.run?.triggerIndex ?? card?.last?.triggerIndex ?? null;
    // Where its forge is not measured there is nothing to turn on; elsewhere its automation's own page turns it on, with its cost.
    const on = f.why === "forge-not-measured" || !operatorOf(view) || index === null ? null : hrefTo(view, "trigger", { index });
    return [tile({ title: "Follow-ups in shadow", text: needsFollow ? "What they would send is recorded, and none is sent." : why ?? `None is sent: ${followUpFactText(f)}.`, acts: on === null ? null : html`<a class="link" href="${on}#wa1c-follow">Turn on, on its automation's page</a>` })];
  }
  if (f.word === "unable") return [tile({ title: "No follow-up can go", text: why ?? "A person takes it from here." })];
  return [];
}

/** Stop following on the page of a task whose last round is asked for: the one way to take it back while no look has sent it. */
const stopAct = (view) => (canAct(view) ? ui.actForm({ action: "follow-up-stop", hidden: [["item", itemOf(view)]], label: TASK_WORDS.stopFollowing, kind: ["sm", "ghost"], atOnce: true }) : null);

/** How the task should end (issue #1568, `task-end-part.mjs`), over the item Needs you draws of it: what stopped it, what is left and what its review found. */
function endCard(view, card, record, need) {
  const f = card.followUp;
  const operator = operatorOf(view);
  const got = view.data?.finishLine ?? null;
  const kept = [...(view.data?.boardFindings?.byItem?.[card.item] ?? [])].reverse().find((r) => r.head === card.verdict?.head) ?? null;
  return needsGround(needsWords(view), [html`<article class="rq" data-ask data-full aria-label="${END_WORDS.title}"><header class="rq-h">${ptagOf(card.project, view.data?.snapshot ?? null)}<span class="wf-tag wq-tag">${endTagText(f)}</span></header><h2 class="rq-q">${END_WORDS.title}</h2>${taskEndBody({
    item: itemOf(view), f, rounds: record?.rounds ?? [], holds: f.cause === "review" ? kept?.holds ?? {} : {}, n: (f.cause === "review" ? card.verdict?.count : f.cause === "checks" ? card.checks?.failed : null) ?? null, yours: card.verdict?.yours ?? null,
    red: card.checks?.state === "failed", conflict: card.mergeable === "conflict", spentMicros: card.spentMicros, creditMicros: card.creditMicros, limitText: Number.isSafeInteger(f.limit) ? followUpItemText(f.limit) : null, forge: FORGE_LABELS[itemParts(card.item)?.kind] ?? "its forge",
    lead: need.lead, detail: need.detail, fold: need.fold ?? null, finish: operator && got !== null && !got.unread && got.digest !== undefined ? { lines: got.finish?.lines ?? [], digest: got.digest } : null, acts: operator && canAct(view), viewer: !operator, readers: allAnswerers(view),
  })}</article>`], { tone: "parked", n: 1 });
}

// ---- what it needs, or what happens now ------------------------------------------------------------------------------------------------

/** A card of the page: its heading, what stands beside it, and its body. */
const wfCard = (title, sub, body, help = null) => html`<div class="wf-card"><div class="wf-card__h"><h2>${title}</h2>${help === null ? null : ui.tip(help)}${sub === null ? null : html`<span class="wf-card__sub">${sub}</span>`}</div>${body}</div>`;

/** Who asked, after the run's id: its flow and its machine, an operator's facts of the run that asked. */
function whoAsked(view, p) {
  const run = view.data?.requestRuns?.[p.jobId] ?? (view.data?.task?.run && requestsOf(view.data?.snapshot, itemOf(view))[0]?.jobId === p.jobId ? view.data.task.run : null);
  if (run === null || run === undefined) return null;
  const said = [run.flow === null ? null : `flow ${run.flow}`, run.host === null ? null : `on ${run.host}`].filter((x) => x !== null).join(" ");
  return said === "" ? null : `, ${said}`;
}

/** What a person can do with a task in line, under its steps: its run's own buttons, or Start now where they may skip what it waits on. */
function lineActs(view, card, requests) {
  if (card?.lane !== "line" || requests.length > 0) return null;
  const at = boardView(view);
  const acts = actsOf(card, at, { cancel: TASK_PAGE_WORDS.unline });
  return acts.length === 0 ? waitActs(waitLine(card, at), at) : html`<div class="tk__acts" data-slot-here>${acts}</div>`;
}

/**
 * What a task waits for that one sentence and its buttons say whole (issues #1734 and #1792): the machine it is on, a plan with room, or a sign-in.
 * `{ step, sub, say, text, acts, help }`, or null. Its steps draw it; a folder's task, which has none, in a part of its own.
 */
function waitSaid(view, { s, item, card, requests }) {
  if (card === null || card.lane === "you" || requests.length > 0) return null;
  const at = boardView(view);
  const drop = card.lane !== "line" ? null : actsOf(card, at, { quiet: true }).find((act) => String(act).includes('data-action="cancel-queued"')) ?? null;
  const away = awayTaskOf(s, item);
  return away !== null ? awayWaitSaid(view, away, drop) : card.lane === "line" ? loginWaitSaid(view, waitLine(card, at), drop) : null;
}

/** `p-wkc-set`: the change across repositories this task is a part of (issue #1319): how the whole stands and each part, this one among them. Nothing for any other. */
export function taskSet(view) {
  const { item } = taskOf(view);
  const facts = view.data?.workSets ?? null;
  const set = setOfItem(facts, item);
  if (set === null) return facts?.state === "unread" ? wfCard(SET_WORDS.taskTitle, null, html`<p class="wf-sys__l">${SET_WORDS.unread}</p>`) : html``;
  const say = setSay(set, { operator: operatorOf(view) });
  const spent = setSpent(set);
  const cost = spent === null || spent.micros === 0 ? null : html`<p class="wf-sys__l">All its parts cost ${spent.whole ? "" : "at least "}${moneyHtml(spent.micros, { spent: true })}.</p>`;
  return wfCard(SET_WORDS.taskTitle, plural(set.parts.length, "part"), html`<p class="tk__say tone-${say.tone}">${ui.icon(say.icon, { size: "sm" })}<span>${say.text}</span></p>${setParts(set, { own: item, hrefOf: (other) => hrefTo(view, "task", { item: other }) })}${cost}`);
}

/** The line under question `p` (issue #1567): where the sandbox that asked is while it waits, and what holds the keys there. */
export function pauseOf(p, view) {
  const pause = pauseAt(p, view);
  // A question that kept no conversation: what an answer starts, where no choice says it.
  if (pause === null) return canAct(view) && p.question?.mode === "fresh" && p.question.options !== "approve-decline" && !isTodo(p.question) && answeringJobOf(p, view) === null && typeof view.data?.parkedChecks?.[p.jobId]?.refusal !== "string" ? html`<p class="ny__s">${p.question.main === undefined ? TASK_PAGE_WORDS.fresh : TASK_PAGE_WORDS.freshMain}</p>` : null;
  return pauseHtml(pause, view, { id: p.question.id, several: (p.request?.questions ?? 0) > 1, bar: canAct(view) && (p.request?.questions ?? 0) > 0, answered: answeringJobOf(p, view) !== null, held: view.data?.snapshot?.queue?.pausedState === true });
}

/** Whose the merge is, as the steps of the task say it, or null. */
function mergeSays(task, view) {
  const input = chainInput(task, view);
  return input === null ? null : taskChain(input).find((s) => s.step === "merge")?.text || null;
}

/** `p-wkc-ask`: the request that waits, in full; or what puts the task in front of a person, or what the steps above do not say of a run at work or in line. */
export function taskAsk(view) {
  const task = taskOf(view);
  const pr = task.card?.pr ?? task.record?.pr ?? null;
  const done = changesDone(view.data?.protectedChanges ?? null, view, { over: pr?.state === "merged" || pr?.state === "closed", merge: mergeSays(task, view) });
  return done === null ? askCard(view) : html`<div class="wf-stack">${askCard(view)}${wfCard(CHANGE_WORDS.approved, null, done)}</div>`;
}

/** Over what a task asks: Needs you, or for whom it waits to who looks along (issue #1734). */
const needsWords = (view) => (operatorOf(view) ? TASK_PAGE_WORDS.needs : `Waits for ${anyAnswerer(view)}`);

/**
 * Which To do the choice in this page's address is about (issue #1872), and where the links of To do `id` lead: they name it, also where it stands alone,
 * since another may have come by the time one is pressed. An address of before names none: that is the one that stands alone, and none of several.
 */
const todoChosen = (view, id, at, alone) => ({ at: (over) => at({ ...over, ...(over.do && id ? { question: id } : {}) }), mine: (view.query?.question ?? (alone ? id : null)) === id });
/** An always-on automation's request on this task in full, `i` its place among them: a To do with its form, since here it is done with too (issue #1872). */
function residentAsk(it, view, { item, i, alone, ...opts }) {
  const { at, mine } = todoChosen(view, it.request?.question?.id, (over) => hrefTo(view, "task", { item, ...over }), alone);
  const own = residentTodoParts(it, view, { id: `ans-r${i + 1}`, address: at, stays: view.query?.do === undefined, mine });
  return needCalmHtml(own.item, { now: view.now, viewer: !operatorOf(view), readers: allAnswerers(view), ...opts, parts: own.parts });
}

/** Request `p` as the calm drawing takes it, with what its run spent and what waits behind it. What its pull request has stands over it (`taskStates`). */
const partsOf = (p, view, { at, title = null, behind = null, run = null, i = 0, alone = true }) => requestParts(p, view, { id: `ans-${i + 1}`, ...todoChosen(view, p.question?.id, at, alone), facts: { title, beside: null, who: whoAsked(view, p), behind, spentMicros: run?.settledMicros ?? null, creditMicros: run?.creditMicros ?? null } });

/** Who asks, in its request's head: its automation's own name where it has one, else pi. */
export function askerOf(view, p) {
  const index = view.data?.requestRuns?.[p.jobId]?.triggerIndex ?? null;
  const t = index === null ? null : (Array.isArray(view.data?.snapshot?.triggers?.triggers) ? view.data.snapshot.triggers.triggers : []).find((x) => x?.index === index) ?? null;
  return typeof t?.name === "string" ? t.name : null;
}

/** The goals that wait for one answer, each as its line; null where none does. */
const GOALS_SHOWN = 3;
export function goalsHeldHtml(view, hold) {
  const goals = view.data?.goals;
  if (hold === null || !Array.isArray(goals?.goals)) return null;
  const by = new Map(goals.goals.map((g) => [g.id, g]));
  const held = (goals.held?.[hold]?.goals ?? []).map((id) => by.get(id)).filter((g) => g !== undefined);
  if (held.length === 0) return null;
  return html`<ul class="gl-rows">${held.slice(0, GOALS_SHOWN).map((g) => goalRow(g, { by, operator: operatorOf(view), today: goals.today, tag: (id) => ptagOf(id, view.data?.snapshot ?? null) }))}</ul>${held.length <= GOALS_SHOWN ? null : html`<a class="cl-more" href="${hrefOf("goals")}">${count(held.length - GOALS_SHOWN)} more</a>`}`;
}

/** What its page keeps behind a line for request `p`: `{ checked, folds }`; null for a reader who is not an operator. */
function requestExtras(p, view) {
  if (!operatorOf(view)) return null;
  const { record, card, requests, s, item } = taskOf(view);
  const run = (Array.isArray(record?.runs) ? record.runs : []).find((r) => r.runId === p.jobId) ?? null;
  const behind = s?.work?.read !== "whole" ? null : (card?.waits ?? []).filter((id) => !requests.some((x) => answeringJobOf(x, view) === id));
  const { checked, folds } = partsOf(p, view, { at: (over) => hrefTo(view, "task", { item, draft: null, ...over }), title: titleOf(view, item), behind, run });
  return { checked, folds };
}

/** The tasks that wait for the answer to request `item`, asked on task `own`, each with its title and its own page, where the console keeps them. */
export function blocksNamed(item, view, own) {
  if (!Array.isArray(item.blockRows) || !operatorOf(view)) return item;
  return { ...item, blockRows: item.blockRows.map((b) => {
    const at = typeof b.ref === "string" ? blockItemOf(view, own, b.ref) : null;
    const card = at === null ? null : cardOf(view.data.snapshot, at);
    return at === null ? b : { ...b, title: titleOf(view, at), href: card === null ? null : hrefTo(view, "task", { item: at }), tag: ptagOf(card?.project ?? null, view.data.snapshot) };
  }) };
}
/** The change to a protected file that is all this task asks, or null: what happened then stands in the request, as a reader of its lines needs it there (issue #1719). */
function loneChange(view) {
  const { card, requests } = taskOf(view);
  return requests.length === 1 && cardQuestions(card).length === 0 && isProtectedChange(requests[0]) && answeringJobOf(requests[0], view) === null ? requests[0] : null;
}
const CHANGE_STORY_SHOWN = 4;
/** The several questions that are all this task asks, for who answers them here: what happened stands under The rest of it then, since each question says what it is about (issue #1719). */
function loneSet(view) {
  const { card, requests } = taskOf(view);
  return canAct(view) && requests.length === 1 && cardQuestions(card).length === 0 && (requests[0].request?.questions ?? 0) > 0 && answeringJobOf(requests[0], view) === null;
}

/** `p-wkc-then`: what follows once its change to a protected file is approved. For who may approve it: nobody else is told what is theirs to do. */
export function taskThen(view) {
  const p = loneChange(view);
  const change = p === null ? null : view.data?.requestTexts?.texts?.[p.approval?.requestId]?.change ?? null;
  if (change === null || !canAct(view)) return html``;
  const merge = mergeSays(taskOf(view), view);
  return html`<div class="wf-card"><div class="wf-card__h"><h2>${CHANGE_WORDS.then}</h2></div>${changeThen(change.pr, merge)}</div>`;
}

/** The run of this task that its machine's end cut short, while nothing of it goes on since; else null. */
function cutHere({ s, item, card, record }) {
  const cut = isOver(record) || ["you", "work", "done"].includes(card?.lane) ? null : cutTaskOf(s, item, record?.runs);
  return cut !== null && (card?.lane !== "line" || cut.work.over === false) ? cut : null;
}

function askCard(view) {
  const own = askCardOf(view), waits = askingNow(view).length > 0 ? null : waitsForTodos(view);
  return waits === null ? own : html`<div class="wf-stack">${waits}${own}</div>`;
}
/** The To dos this task waits for (issue #1872), each with the way to it: what pi said its To do blocks, and nothing else of it. Null for none, and where that was not read. */
function waitsForTodos(view) {
  // A To do is an operator's, and a live page reads for whoever watches it.
  if (!operatorOf(view)) return null;
  const item = itemOf(view);
  const rows = (view.data?.todoBlocks ?? []).filter((one) => one.item !== item && one.refs.some((ref) => blockItemOf(view, one.item, ref) === item)).slice(0, TODOS_SHOWN);
  if (rows.length === 0) return null;
  return wfCard(TASK_PAGE_WORDS.waitsTodo, null, ui.lineList(rows.map((one) => {
    const href = todoPlace((over) => (one.resident !== null ? hrefTo(view, "resident", { name: one.resident, question: one.id, ...over }) : hrefTo(view, "task", { item: one.item, ...over })), one.id);
    return { mark: ui.icon("box", { size: "sm" }), title: (one.item === null ? null : titleOf(view, one.item) ?? shortRef(one.item)) ?? `A To do of ${one.resident}`, href, small: TASK_PAGE_WORDS.waitsTodoSmall, button: href === null ? null : ui.btn({ href, kind: ["sm"], icon: "chev-r", label: TODO_WORDS.open }) };
  })));
}
const TODOS_SHOWN = 3;
function askCardOf(view) {
  const { s, item, card, record, work, requests } = taskOf(view);
  const operator = operatorOf(view);
  if (s === null) return wfCard(TASK_PAGE_WORDS.now, null, html`<p class="wf-sys__l">${snapshotMissingText(view)}</p>`);
  if (requests.length > 0) {
    const runOf = (id) => (Array.isArray(record?.runs) ? record.runs : []).find((r) => r.runId === id) ?? null;
    const at = (over) => hrefTo(view, "task", { item, draft: null, ...over });
    const behind = s.work?.read !== "whole" ? null : (card?.waits ?? []).filter((id) => !requests.some((p) => answeringJobOf(p, view) === id));
    const title = titleOf(view, item);
    const one = requests.length === 1 && cardQuestions(card).length === 0;
    const change = loneChange(view);
    const lines = change === null ? [] : storyLines(view);
    const parts = requests.map((p, i) => {
      const got = partsOf(p, view, { at, title, behind, run: runOf(p.jobId), i, alone: requests.length + cardQuestions(card).length <= 1 });
      return needCalmHtml(blocksNamed(got.item, view, item), { now: view.now, viewer: !operator, readers: allAnswerers(view), heading: !one || taskAsks(view) === null, parts: got.parts, who: askerOf(view, p), out: forgeOut(view, item), goals: goalsHeldHtml(view, holdIdOf(p)), holdsLeft: true, story: change === null || lines.length === 0 ? null : storyHtml(lines.slice(-CHANGE_STORY_SHOWN), view), under: html`${approvalEndsHtml(p, view)}${pauseOf(p, view)}`, id: one ? null : `ask-${p.jobId}` });
    });
    // Issue #1461: and an always-on automation's question on it, answered on its page, as Needs you draws it.
    const asked = cardQuestions(card);
    if (asked.length > 0) parts.push(...wholeWithin(needsItemsOf(needsOf(s, { now: view.now, held: true }), view, projectsByJob(s)).filter((it) => it.kind === "resident-question" && asked.includes(residentQuestionIdOf(it.request)))).map((it, i) => residentAsk(onItsTask(it), view, { item, i, alone: false })));
    // Issue #1470: a task whose only open request is a To do held until a day needs nobody: it is in line.
    const held = requests.some((p) => todoHeld(p.question, view.now) !== null);
    const soFar = localShort(item) === null ? null : folderSoFar(view);
    const mine = askingNow(view).length > 0;
    const ask = needsGround(mine ? needsWords(view) : held ? HOME_LANES.line.name : requests.every((p) => isTodo(p.question)) ? TASK_PAGE_WORDS.reported : TASK_PAGE_WORDS.answered, parts, { tone: mine ? "parked" : null, n: mine ? askingNow(view).length + asked.length : null });
    return soFar === null ? ask : html`<div class="wf-stack">${ask}${wfCard(soFar.title, soFar.sub, soFar.body)}</div>`;
  }
  // Issue #1358: a task pi-dispatch keeps itself says where it stands from its own record, and what a person does with its change.
  const own = localShort(item) === null || card === null && view.data?.folderTask?.task == null ? null : folderAsk(view, card);
  if (own !== null) return wfCard(own.title ?? (card === null ? TASK_PAGE_WORDS.now : HOME_LANES[card.lane].name), own.sub, own.body);
  if (card === null && localShort(item) !== null && s.work?.read === "whole") return wfCard(TASK_PAGE_WORDS.now, null, html`<p class="wf-sys__l">${TASK_PAGE_WORDS.noOwn}</p>`);
  // Issue #1734: a run that its machine's end cut short has no record, so without this the task said that nothing ran yet.
  // One that no machine has ended yet stands in line, and would not start there.
  const cut = cutHere(taskOf(view));
  if (cut !== null) return taskCut(view, cut);
  if (card === null) {
    const planned = beforeItStarts(view);
    if (planned !== null) return planned;
    // An agent's copy holds no work record, so it says that and never that there is no such task.
    if (view.data?.task === undefined && s.work?.read === "whole" && !s.parkedUnreachable) return wfCard(TASK_PAGE_WORDS.now, null, html`<p class="wf-sys__l">${TASK_PAGE_WORDS.notInCopy}</p>`);
    if (record === null) return wfCard(TASK_PAGE_WORDS.now, null, html`<p class="wf-sys__l">${work?.unread ? TASK_WORDS.recordUnread : work?.newer ? WORK_NEWER : s.work?.read !== "whole" ? TASK_WORDS.unread : s.parkedUnreachable ? TASK_WORDS.asksUnread : view.data?.task?.work === null ? `${TASK_PAGE_WORDS.noRecord} ${TASK_PAGE_WORDS.oldRecord}` : TASK_PAGE_WORDS.noRecord}</p>${forgeWhole(view, item)}`);
    return wfCard(TASK_PAGE_WORDS.now, null, html`<p class="wf-sys__l">${s.work?.read !== "whole" ? TASK_WORDS.unread : s.parkedUnreachable ? TASK_WORDS.asksUnread : checksWait(view.data?.protectedChanges, view, { over: ["merged", "closed"].includes(record.pr?.state) }) ?? TASK_PAGE_WORDS.recordOnly.replace("What pi did", workersOf(record.runs).length === 0 ? "What was asked" : `What ${workersOf(record.runs).join(" and ")} did`)}</p>`);
  }
  const at = boardView(view);
  const lane = HOME_LANES[card.lane];
  const time = laneTime(card, at);
  const line = (text) => html`<p class="wf-now tone-${lane.tone}">${ui.icon(lane.icon, { size: "sm" })}<span><b>${text}</b>${time === null ? null : ` · ${time}`}</span></p>`;
  if (card.lane === "you") {
    const items = needsItemsOf(needsOf(s, { now: view.now, held: true }), view, projectsByJob(s));
    const need = needOf(card, at, items);
    if (need.said !== undefined) return wfCard(needsWords(view), null, line(need.said));
    if (need.item.kind === "task-end") return endCard(view, card, record, need.item);
    // Issue #1495: an always-on automation's item names the automation that asked as its reference (`onItsTask`): the task is this page.
    const drawn = (it, i) => residentAsk(onItsTask({ ...it, project: card.project, slot: projectSlot(card.project, s), ref: it.linkedRef ? it.ref : shortRef(item), refTitle: it.linkedRef ? it.refTitle : wholeRef(item), refHref: null, at: it.at ?? card.since, title: null }), view, { item, i, alone: cardQuestions(card).length <= 1, heading: it.kind === "resident-question", out: it.linkedRef ? null : forgeOut(view, item), goals: goalsHeldHtml(view, taskHoldId(item)) });
    // Issue #1495: a task whose open requests are always-on automations' questions draws every one of them, as the board's open
    // task does, their words and requests within the panel's share (`wholeWithin`); it drew the first alone.
    const asked = need.item.kind === "resident-question" ? wholeWithin(items.filter((it) => it.kind === "resident-question" && cardQuestions(card).includes(residentQuestionIdOf(it.request)))) : [];
    if (asked.length > 1) return needsGround(needsWords(view), asked.map(drawn), { tone: "parked", n: asked.length });
    return needsGround(needsWords(view), [drawn(need.item, 0)], { tone: "parked", n: 1 });
  }
  // Issue #1734: what it waits for is said before what its last step was, which may be hours old. Its steps say it, where it has them.
  const waits = waitSaid(view, taskOf(view));
  if (waits !== null) return chainInput(taskOf(view), view) !== null ? html`` : wfCard(`I${waits.sub.slice(1)}`, null, waitHtml(waits), waitHelp(waits));
  if (localShort(item) !== null) return folderLine(card, lane, at);
  if (card.lane === "work") {
    const p = progressOf(view, card.jobs[0]);
    const step = taskStepOf(p, operator);
    const back = followUpOf(card, at);
    const note = operator ? (step !== null && step.at !== null ? step.note ?? (typeof p?.note === "string" && p.note !== "" && p.note !== step.name ? p.note : null) : null) : null;
    // Issue #1567: a run that waited goes on, with what changed meanwhile. The steps above say that it works, and not in which conversation.
    const goesOn = pauseLineHtml(view.data?.questionPauses?.byRun?.[card.jobs[0]] ?? null, { now: view.now, you: operator, working: true });
    if (note === null && step === null && goesOn === null) return html``;
    return wfCard(lane.name, back === null ? null : back.tries, html`${note === null ? null : html`<p class="wf-say"><span class="wf-pi wf-pi--sm" aria-label="pi">pi</span> <span>${note}</span></p>`}${goesOn}${stepsPart(step, card.project)}`);
  }
  // In line, in review, ready to merge or ended: the steps say all of it.
  return html``;
}

/** A folder's task has no steps, so its lane is said in one line, with how long, and what a person can do. */
function folderLine(card, lane, at) {
  const operator = operatorOf(at);
  const time = card.lane === "done" ? null : laneTime(card, at);
  const wait = card.lane === "line" ? waitLine(card, at) : null;
  const p = card.lane === "work" ? progressOf(at, card.jobs[0]) : null;
  const step = p === null ? null : taskStepOf(p, operator);
  const text = card.lane === "done" ? endedHtml(card, at, true) : wait !== null ? wait.text : card.lane === "work" ? stepLead(step) ?? (operator ? doingWords(p, step) : "Working") : sayOf(card, at).text;
  const more = wait === null || wait.row === null ? null : waitMoreHtml(wait.row, { ctx: waitContextOf(at.data?.snapshot, at.role, at.now, at.data?.loginText), href: (name, query) => hrefTo(at, name, query), operator, drop: (l) => l.page === "run" });
  const acts = card.lane === "work" ? actsOf(card, at, { cancel: TASK_PAGE_WORDS.cancel }).slice(-1) : wait === null ? [] : actsOf(card, at);
  return wfCard(lane.name, null, html`<p class="wf-now tone-${lane.tone}">${ui.icon(lane.icon, { size: "sm" })}<span><b>${text}</b>${time === null ? null : ` · ${time}`}</span></p>${more}${step === null ? null : stepsPart(step, card.project)}${acts.length > 0 ? html`<div class="tk__acts" data-slot-here>${acts}</div>` : wait === null ? null : waitActs(wait, at)}`);
}

// ---- what is settled on it (issue #1568, the WorkQuestionsCalm card's `p-wqc-xsettled`) -------------------------------------------------------

// ---- when it is done (issue #1568, the WorkQuestionsCalm card's `p-wqc-done`) ----------------------------------------------------------------

/** A finding beside the list, and where its issue is. One that was being opened when its worker stopped is not known. */
function foundRow(f, view) {
  const state = f.state === "making" && view.now - f.at > FOUND_MAKING_MS ? "unknown" : f.state;
  const parts = state === "made" ? itemParts(f.ref) : null;
  const href = parts === null ? null : forgeLinkOf({ kind: parts.kind, target: f.ref.slice(parts.kind.length + 1) }, view.data?.env ?? view.env ?? {});
  const link = state === "made" ? (href ? ui.outLink({ href, label: shortRef(f.ref) }) : shortRef(f.ref)) : null;
  // Issue #1835: one that was there already got what was found as a comment, and no second issue.
  const where = state === "made" ? (f.joined !== true ? link : f.unsaid ? html`${link} was open already, and whether it was added there is not known, so look there first` : html`added to ${link}, which was open already`)
    : state === "making" ? "its issue is being opened"
      : state === "refused" ? `the forge did not take its issue${f.status ? ` (${f.status})` : ""}, so open it yourself`
        : "whether its issue was opened is not known, so look on the forge first";
  return html`<li>${f.line.replace(/[.\s]+$/u, "")}: ${where}.</li>`;
}

/** What reviews found that became issues, or tried to, or null for nothing. */
const foundBeside = (found, view) => (found.length === 0 ? null : html`<div class="wq-why wq-why--wide"><h3>${found.some((f) => f.state !== "made" || f.joined) ? TASK_PAGE_WORDS.doneFoundLeft : found.length === 1 ? TASK_PAGE_WORDS.doneFound : TASK_PAGE_WORDS.doneFoundMany}</h3><ul>${found.map((f) => foundRow(f, view))}</ul></div>`);

/** What the last review made of the list, `judged` holding `open` as a number: "2 of 3 were true at its last review, 12m ago." */
const doneJudged = (judged, count, view) => html`${judged.open === 0 ? (count === 1 ? "It was true" : `All ${count} were true`) : `${count - judged.open} of ${count} ${count - judged.open === 1 ? "was" : "were"} true`} at its last review, ${clockHtml(judged.at, view.now)}.`;

/** What proves a line that is true, in the review's own words (issue #1699); `head` the commit it read, said once. */
const proofSaid = (p, head) => `${p.how === "read" ? "the reviewer read it in " : ""}${p.what.replace(/[.\s]+$/u, "")}${head === null ? "" : `, at ${head.slice(0, 7)}`}`;

/** The lines, each with its mark and under it what proves it (kept of a line that is true alone, `judgedOf`), or that it was not true; `over` on a task that is done. */
function doneRows(lines, judged, { over = false } = {}) {
  const open = new Set(judged?.open ?? []);
  const proof = new Map((judged?.proof ?? []).map((p) => [p.line, p]));
  const first = lines.findIndex((_, i) => proof.has(i + 1));
  return lines.map((line, i) => {
    const yes = judged !== null && !open.has(i + 1), no = over && judged !== null && !yes, p = proof.get(i + 1) ?? null;
    const small = p !== null ? proofSaid(p, i === first ? judged.proofHead ?? judged.head : null) : no ? `not true at ${judged.head.slice(0, 7)}` : null;
    return html`<li${yes ? html` class="dm--yes"` : no ? html` class="dm--no"` : null}><i aria-hidden="true">${yes || no ? ui.icon(yes ? "done" : "failed", { size: "sm" }) : null}</i><span><span class="sr">${yes ? "true" : judged === null ? "no review" : no ? "not true" : "not true yet"}: </span>${line}${small === null ? null : html`<small>${small}</small>`}</span></li>`;
  });
}

/** The box that sets the lines, over the ones the page was drawn with. */
function doneForm(got, view, title) {
  const lines = got.finish?.lines ?? [];
  const box = html`<label class="field"><span class="field__l">${TASK_PAGE_WORDS.doneBox}</span><textarea class="textarea" name="lines" rows="${String(Math.min(12, Math.max(4, lines.length + 1)))}" maxlength="8192" data-sends-empty>${linesOf(lines.join("\n"))}</textarea></label>`;
  return foldHtml(title, ui.actForm({ action: "finish-set", hidden: [["item", itemOf(view)], ["was", got.digest]], fields: box, label: TASK_PAGE_WORDS.doneSet, kind: [] }));
}

/**
 * Done means: the lines this task is done by, each marked as the last review left it, who wrote them, what reviews found beside
 * them, and the box that changes them. A viewer reads how many. Where nobody wrote one, a task still in work says who will, to a person
 * who can. `over` on a task that is done (issue #1699), whose lines nobody changes any more. `{ sub, body }`, or null where there is nothing to say.
 */
function doneParts(view, { over = false } = {}) {
  const got = view.data?.finishLine ?? null;
  if (got === null) return null;
  if (got.unread) return { sub: null, body: html`<p class="wf-sys__l">${TASK_PAGE_WORDS.doneUnread}</p>` };
  const reads = operatorOf(view) && got.digest !== undefined;
  if (got.count === 0) {
    const { card: at, record } = taskOf(view);
    const found = reads ? got.finish?.found ?? [] : [];
    const none = !reads || !canAct(view) || at === null || at.lane === "done" || at.followUp?.end || (at.type ?? record?.type) === "pull_request";
    if (none && found.length === 0) return null;
    // Issue #1568: what a review left on a change that merges as it is became issues, also where nobody wrote a line.
    return { sub: null, body: html`${foundBeside(found, view)}${none ? null : html`<p>${TASK_PAGE_WORDS.doneNone}</p>${doneForm(got, view, TASK_PAGE_WORDS.doneWrite)}`}` };
  }
  const { judged = null } = got;
  const sub = judged === null ? plural(got.count, "line") : `${count(got.count - judged.open)} of ${count(got.count)} true`;
  if (!reads && over) return { sub, body: html`<p class="wf-sys__l">${judged === null ? `No review looked at its ${plural(got.count, "line")} of Done means.` : html`${count(got.count - judged.open)} of ${plural(got.count, "line")} of Done means ${got.count - judged.open === 1 ? "was" : "were"} true at its last review, ${clockHtml(judged.at, view.now)}.`} ${TASK_PAGE_WORDS.doneViewer}</p>` };
  if (!reads) return { sub, body: html`<p class="wf-sys__l">${judged === null ? null : html`${doneJudged(judged, got.count, view)} `}${TASK_PAGE_WORDS.doneViewer}</p>` };
  const { lines, by, at, found } = got.finish;
  const rows = doneRows(lines, got.finish.judged ?? null, { over });
  if (over) {
    // What was made an issue of its own is a fact under the lines; what was not still asks something of a person.
    const left = found.filter((f) => f.state !== "made" || f.unsaid), says = judged === null ? TASK_PAGE_WORDS.unjudged : got.finish.judged.proof ? null : html`${doneJudged(judged, lines.length, view)}`;
    return { sub, body: html`<ul class="dm">${rows}</ul>${says === null ? null : html`<p class="wf-sys__l">${says}</p>`}${foundBeside(left, view)}` };
  }
  const who = by === "pi" ? TASK_PAGE_WORDS.donePi : by === "issue" ? TASK_PAGE_WORDS.doneIssue : html`A person set them, ${clockHtml(at, view.now)}.`;
  return { sub, body: html`<ul class="dm">${rows}</ul>${foundBeside(found, view)}<p class="wf-sys__l">${judged === null ? null : html`${doneJudged(judged, lines.length, view)} `}${who}</p>${canAct(view) ? doneForm(got, view, TASK_PAGE_WORDS.doneChange) : null}` };
}

/** `p-wkc-start` (issue #1724): a task that is planned and that nothing started, with Start it. Null where the page knows of no such task. */
function beforeItStarts(view) {
  const got = view.data?.start ?? null;
  const item = itemOf(view);
  const body = startBody(view, got, item, { known: goalsFor(view, item).length > 0, out: forgeOut(view, item) });
  return body === null ? null : wfCard(TASK_PAGE_WORDS.before, null, body);
}

/** Tell me when it is done (issue #1724), or who asked for it: only where a machine is there that tells, and while there is an end to wait for. */
function tellActs(view, { card, record }) {
  const got = view.data?.tell ?? null;
  if (!canAct(view) || got === null || got.unread || view.data?.start?.ran) return null;
  const form = (on, label, kind) => ui.actForm({ action: DONE_TELL_ACTION, hidden: [["item", itemOf(view)], ["on", on]], label, kind, atOnce: true });
  if (got.asked) return html`<div class="tk__acts"><p class="wf-sys__l">${got.asked.by} asked for a message when it is done.</p>${form("off", "Send no message", ["ghost", "sm"])}</div>`;
  if (!got.ready || card?.lane === "done" || view.data?.folderTask?.task?.closed || isOver(record)) return null;
  return html`<div class="tk__acts">${form("on", "Tell me when it is done", ["sm"])}</div>`;
}

/**
 * The next request that waits, with how many more (issue #1724, After Send): on a task a person just did their part of, while pi goes on with it. The task says that by itself: nothing on it asks, and the last
 * run of it that ended had asked.
 */
function nextAsk(view, { card, record, requests }) {
  // Issue #1734: while the checks of an approved change run, no job of the task stands anywhere, and a person did their part of it too.
  const checks = card === null && record !== null && checksWait(view.data?.protectedChanges, view, { over: ["merged", "closed"].includes(record.pr?.state) }) !== null;
  if (!operatorOf(view) || askingNow(view).length > 0 || !(checks || ["line", "work"].includes(card?.lane))) return null;
  const ended = (Array.isArray(record?.runs) ? record.runs : []).filter((r) => Number.isFinite(r?.endedAt)).sort((a, b) => a.endedAt - b.endedAt).at(-1) ?? null;
  if (requests.length === 0 && (ended === null || workAskedWord(ended) === null)) return null;
  const next = nextAskOf(view, itemOf(view));
  if (next === null) return html`<p class="wf-sys__l">Nothing else waits for you.</p>`;
  const { it, more, atLeast } = next;
  return ui.lineList([{ mark: itemMark(it), title: html`Next: ${rowTitle(view, it)}`, href: needHref(view, it), small: html`${ptagHtml(it.project, view.data.snapshot)}${more === 0 ? null : html`${atLeast ? "at least " : null}${count(more)} more`}` }]);
}

/** On a task that is over, the goal it was for and what that one still needs (issue #1724); an operator's, since a goal's name is. */
function itsGoal(view) {
  const goals = operatorOf(view) && Array.isArray(view.data?.goals?.goals) ? view.data.goals.goals : [];
  const g = goals.find((x) => x.id === view.data?.goals?.finished && x.name !== null) ?? null;
  if (g === null) return null;
  const subs = g.subgoals.map((id) => goals.find((x) => x.id === id)).filter((x) => x !== undefined && x.ended === undefined);
  const state = stateOf(g);
  return html`<h3 class="wf-h3">${TASK_PAGE_WORDS.itsGoal}</h3>${ui.lineList([{ mark: goalMark(state), title: g.name, small: isDone(g) ? stateWord(state) : goalLeft(g, subs), href: hrefOf("goal", { id: g.id }) }])}`;
}

/** Which tasks the time comes from, behind the ? of the part's head, after what its steps are. */
const helpOf = (steps, of) => {
  if (!of) return steps?.help ?? null;
  const says = `The time is measured on the last ${of.length} finished tasks of its automation, from where this one is to their end: ${of.map(shortRef).join(", ")}. What waited for a person, in quiet hours or in a pause is left out.`;
  return steps?.help ? { ...steps.help, body: `${steps.help.body} ${says}` } : { what: TASK_PAGE_WORDS.whenWhat, body: says, docs: "docs/work.md#about-when-a-task-is-done" };
};

/**
 * The last answer a person gave on the task and whose it was, `[at, words]`, or null where it is not known. What is kept leaves some out (an approval on a pull request,
 * a To do that was done), so an answer counts only where no run asked anything after it. Who answered on the forge is not kept: that is nobody's by name.
 */
function lastAnswer(view, record) {
  const { last = null, lastBy = null } = view.data?.settled ?? {};
  if (last === null || (Array.isArray(record?.runs) ? record.runs : []).some((r) => workAskedWord(r) !== null && r.endedAt > last)) return null;
  return [last, !operatorOf(view) ? "a person's answer" : lastBy === "forge" ? "the last answer" : "your answer"];
}

/** How a task that is done got there, in one sentence or two (issue #1699): how long after its last answer, or after it was opened, and who merged what. */
function overSaid(over, view, { item, card, record }) {
  const operator = operatorOf(view);
  const from = [lastAnswer(view, record), [view.data?.taskOpened, "it was opened"]].find((x) => x !== null && Number.isSafeInteger(x[0]) && x[0] > 0 && x[0] < over.at) ?? null;
  const since = from === null ? null : `${lengthText(over.at - from[0])} after ${from[1]}`;
  const lead = since === null ? "" : `${since[0].toUpperCase()}${since.slice(1)}. `;
  if (over.pr === null) return html`${lead}Its issue was closed${over.closedAs === "completed" ? " as completed" : `, and ${FORGE_LABELS[itemParts(item)?.kind] ?? "its forge"} keeps no reason`}.`;
  const pr = pullRequestOf({ item, type: card?.type ?? record?.type ?? null, pr: over.pr }, view);
  const merger = view.data?.taskMerger ?? null;
  // Its merge grant's own merge is pi's, whatever account it has on the forge.
  const by = grantMerged(card?.gate ?? record?.gate, over.pr, record) ? " by its merge grant" : operator && merger?.pr === over.pr.number && merger.by ? ` by ${merger.by}` : "";
  const label = pr?.label.replace(/^\S+ /, ""), at = !operator || pr === null ? null : pr.href === null ? label : ui.outLink({ href: pr.href, label });
  return html`${lead}Merged${by}${at === null ? null : html` in ${at}`}${over.main ? ", and main works with it" : ""}.`;
}

/** The issues its reviews left (issue #1699), as one fact with a link for each: of their own, and apart from those the ones that were open already and got a comment (issue #1835). */
function foundFact(view) {
  const made = operatorOf(view) ? (view.data?.finishLine?.finish?.found ?? []).filter((f) => f.state === "made" && f.unsaid !== true) : [];
  const own = made.filter((f) => f.joined !== true);
  // Two findings on one issue are one link.
  const joined = made.filter((f, i) => f.joined === true && made.findIndex((g) => g.joined === true && g.ref === f.ref) === i);
  return [...foundLinks(own, own.length === 1 ? TASK_PAGE_WORDS.foundOne : TASK_PAGE_WORDS.foundMany, view), ...foundLinks(joined, TASK_PAGE_WORDS.foundJoined, view)];
}
function foundLinks(made, words, view) {
  if (made.length === 0) return [];
  const links = made.map((f, i) => { const parts = itemParts(f.ref), href = parts === null ? null : forgeLinkOf({ kind: parts.kind, target: f.ref.slice(parts.kind.length + 1) }, view.data?.env ?? view.env ?? {}); return html`${i === 0 ? null : ", "}${href ? ui.outLink({ href, label: shortRef(f.ref) }) : shortRef(f.ref)}`; });
  return [[words, html`<span>${links}</span>`]];
}

/** The part of a task that is done (`p-wkc-end`, issue #1699): it leads with the day and the time, then each line with its proof, and what it took. */
export function taskOver(over, steps, view, task) {
  const done = doneParts(view, { over: true });
  const facts = [
    ...(steps?.facts ?? []).filter(([k]) => k === "Rounds"),
    ...(steps !== null && (steps.micros > 0 || steps.credit > 0) ? [[TASK_PAGE_WORDS.took, html`<span>${withCreditHtml(steps.micros ?? 0, steps.credit)} at list price</span>`]] : []),
    ...foundFact(view),
  ];
  const box = facts.length === 0 ? null : html`<div class="st-f">${facts.map(([k, v]) => html`<p>${k}<b>${v}</b></p>`)}</div>`;
  return html`<div class="wf-card"><div class="wf-card__h"><h2>Done ${doneHtml(over.at, view.now)}</h2>${done === null ? null : ui.tip(TASK_PAGE_WORDS.doneHelp)}</div><p class="pg-say">${overSaid(over, view, task)}</p>${done?.body ?? null}${lineActs(view, task.card, task.requests)}${tellActs(view, task)}${nextAsk(view, task)}${box}${steps?.rounds ?? null}${itsGoal(view)}</div>`;
}

/** `p-wkc-done`: when it is done: its five steps with the sentence that says why it came back or what it waits for, what it is done by, and its rounds and its cost. How long pi keeps its place stands with the question (`pauseOf`), once. */
export function taskWhen(view) {
  const task = taskOf(view);
  const { s, item, card, record, requests, roadmap } = task;
  if (s === null) return html``;
  const asksEnd = card?.lane === "you" && requests.length === 0 && raisedKindOf(card) === "task-end" && !cardQuestions(card).length;
  const cut = cutHere(task);
  const waits = cut === null ? waitSaid(view, task) : null;
  const steps = chainParts(task, view, { asksEnd, waits });
  const over = requests.length > 0 || waits !== null ? null : doneOf(task, view);
  if (over !== null) return taskOver(over, steps, view, task);
  const done = doneParts(view);
  // Issue #1699: about when, of what the last ones like it took. A folder task has no steps, so its lane says whose turn it is.
  const times = view.data?.taskTimes?.byItem?.[item] ?? null;
  const when = whenOf(times, steps === null ? turnOf(null, card?.lane ?? null) : steps.turn, { now: view.now, operator: operatorOf(view), main: steps?.main === true });
  const planned = forecastEnd(roadmap?.forecast), day = planned === null ? null : planned - 1;
  if (steps === null && done === null && when === null) return html``;
  const facts = [
    ...(when?.most ? [[TASK_PAGE_WORDS.most, when.most]] : []),
    ...(steps?.facts ?? []),
    ...(roadmap?.lane ? [[TASK_PAGE_WORDS.road, html`<a class="link" href="${hrefTo(view, "project-roadmap", { id: roadmap.project })}">${START_LANES[roadmap.lane] ?? roadmap.lane}</a>`]] : []),
    // The plan's own day stands beside what was measured where the two are apart, and neither is made to agree with the other.
    ...(beyondForecast(when, day) ? [[TASK_PAGE_WORDS.forecast, dayText(day * 86_400_000, view.now)]] : []),
  ];
  const lead = when === null ? null : html`<p class="dm-w"><b>${when.lead}</b> ${when.at !== null ? aboutHtml(when.at, view.now) : when.late && times?.told ? `${when.text}. ${toldText(operatorOf(view))}` : when.text}</p>`;
  const box = facts.length === 0 && lead === null ? null : html`<div class="st-f${done === null ? " st-f--row" : ""}">${lead}${facts.map(([k, v]) => html`<p>${k}<b>${v}</b></p>`)}</div>`;
  const means = done === null ? null : html`<div class="wf-stack"><h3 class="dm-h">${TASK_PAGE_WORDS.done}${done.sub === null ? null : html` <small>${done.sub}</small>`}${ui.tip(TASK_PAGE_WORDS.doneHelp)}</h3>${done.body}</div>`;
  const under = means !== null && box !== null ? html`<div class="st-2">${means}${box}</div>` : html`${means}${box}`;
  const acts = waits !== null ? null : lineActs(view, card, requests);
  const help = helpOf(steps, when?.of);
  return html`<div class="wf-card"><div class="wf-card__h"><h2>${TASK_PAGE_WORDS.when}</h2>${help === null ? null : ui.tip(help)}${steps?.sub ? html`<span class="wf-card__sub">${steps.sub}</span>` : null}</div>${steps?.body ?? null}${acts}${tellActs(view, task)}${nextAsk(view, task)}${under}${itsGoal(view)}</div>`;
}

/** The questions people answered on this task, which no run of it asks again, as the line that opens them: `{ small, body }`; how many, to a viewer. Null for none. */
function settledBody(view) {
  const got = view.data?.settled ?? null;
  // What the project keeps for all its tasks holds here too, and stands in its Settings.
  const wide = !(got?.wide?.count > 0) ? null : html`<p class="wf-sys__l">${got.wide.count === 1 ? "1 answer" : `${got.wide.count} answers`} for <a class="link" href="${hrefOf("project", { id: got.wide.project })}">the whole project ${got.wide.project}</a> ${got.wide.count === 1 ? "holds" : "hold"} here too.</p>`;
  if (got === null || (got.count === 0 && wide === null)) return null;
  if (got.unread) return { small: "not known", body: html`<p class="wf-sys__l">${TASK_PAGE_WORDS.settledUnread}</p>` };
  if (got.count === 0) return { small: `${plural(got.wide.count, "answer")} of its project`, body: wide };
  const small = plural(got.count, "answer");
  if (!operatorOf(view) || !Array.isArray(got.answers)) return { small, body: html`<p class="wf-sys__l">${TASK_PAGE_WORDS.settledViewer}</p>${wide}` };
  return { small, body: html`<p>${TASK_PAGE_WORDS.settledDoes}</p>${settledList(got.answers, view, { action: "settled-drop", of: ["item", itemOf(view)] })}${wide}` };
}

// ---- what happened, and the rest of it (issue #1706) -----------------------------------------------------------------------------------------

/** The kind of each line of a story as `kit.story` marks it, from the glyph the board's own story gives it. */
const STORY_KINDS = Object.freeze({ parked: "you", failed: "attention", refused: "attention", done: "done" });
const STORY_SHOWN = 8;
/** Everything pi-dispatch keeps of what happened on the task, oldest first. */
function storyLines(view) {
  const { card, record, requests } = taskOf(view);
  return card === null && record === null ? [] : storyOf(card, record, boardView(view), { max: Infinity, whole: true, answers: answersOf(requests, record, view) });
}
export const storyHtml = (lines, view) => ui.story(lines.map((l) => ({ at: l.loose === true ? null : nextHtml(l.at, view.now), kind: STORY_KINDS[l.icon] ?? l.icon, title: l.text, text: l.small ?? null })));

/**
 * The files pi read on it (issue #1706), an operator's alone: first those it told of with its question, each with what it found there, then the
 * others its run opened, by path. Null where none is known: a run of an earlier job image tells of none, and a transcript is kept for a day.
 */
const READ_SHOWN = 3;
function readHtml(view) {
  const told = taskOf(view).requests.flatMap((p) => view.data?.requestTexts?.texts?.[p.question?.id]?.request?.read ?? []).map((f) => ({ path: repositoryPath(f.path) ?? f.path, found: f.found }));
  const by = new Map(told.map((f) => [f.path, f]));
  const opened = view.data?.taskRead ?? null;
  for (const path of Array.isArray(opened?.files) ? opened.files : []) if (!by.has(path)) by.set(path, { path, found: null });
  const read = [...by.values()];
  if (read.length === 0) return null;
  const id = runIdOf(view);
  const rest = read.length - READ_SHOWN;
  const more = rest > 0 ? `${opened?.more === true ? "At least " : ""}${count(rest)} more` : null;
  return html`<h3>${TASK_PAGE_WORDS.read}</h3>${read.slice(0, READ_SHOWN).map((f) => html`<p><code>${f.path}</code>${f.found === null ? null : html`<b>${f.found}</b>`}</p>`)}${more === null || id === null ? null : html`<a class="cl-more" href="${hrefTo(view, "run", { id })}#transcript">${more}</a>`}`;
}

/** How long pi worked on it and how long it waited for a person, from its runs as they are kept; the newest run's own page has all of what it read. */
function soFarHtml(view) {
  const { card, record, requests } = taskOf(view);
  const { workedMs, waitedMs } = workedAndWaited(record, { now: view.now, started: card?.lane === "work" && !view.data?.questionPauses?.byRun?.[card.jobs[0]] ? activeRow(view, card.jobs[0])?.startedAt ?? null : null, asked: requests.filter((p) => answeringJobOf(p, view) === null).map(waitingSinceOf) });
  const read = operatorOf(view) ? readHtml(view) : null;
  // Issue #1778: what another agent worked on it is said by its name, and is no work of pi's.
  const others = new Map(), took = new Map();
  for (const run of record?.runs ?? []) { const name = otherAgentOf(run), its = run.agentMs ?? run.workedMs; if (name !== null && its > 0) others.set(name, (others.get(name) ?? 0) + its); if (name !== null && run.planUsed !== undefined) took.set(name, [...(took.get(name) ?? []), run.planUsed]); }
  // Issue #1843: and what it took of its own plan, by its week, or its 5 hours where no run says of a week. Never beside money as if it were some.
  const plans = [...took].flatMap(([name, list]) => planUsedParts(sumPlanUsed(list)).slice(0, 1).map((p) => [`${name}, its ${p.limit}`, p.said]));
  const pis = workedMs - [...others.values()].reduce((n, v) => n + v, 0);
  const facts = [...[...others].map(([name, v]) => [`${name} worked`, durText(v)]), ...plans, ...(pis > 0 ? [["pi worked", durText(pis)]] : []), ...(waitedMs > 0 ? [[operatorOf(view) ? "It waited for you" : "It waited for a person", durText(waitedMs)]] : [])];
  return facts.length === 0 && read === null ? null : html`<div class="st-f">${facts.length === 0 ? null : html`<h3>${TASK_PAGE_WORDS.soFar}</h3>${facts.map(([k, v]) => html`<p>${k}<b>${v}</b></p>`)}`}${read}</div>`;
}

/** The run whose transcript tells the most now: the one at work, the one that asks, or the last that ended. */
const runIdOf = (view) => { const { card, record, requests } = taskOf(view); return [card?.jobs[0], requests[0]?.jobId, card?.waits[0], card?.last?.runId, record?.runs?.[0]?.runId].find((id) => typeof id === "string" && RUN_ID_RE.test(id)) ?? null; };

/** How many of a story's lines are something that happened. */
const eventsOf = (lines) => lines.filter((l) => l.unread !== true && l.aside !== true).length;
/** A story as its panel has room for: how it began, what of it could not be read and that there are earlier comments stay at its head, with how much is not here, then its newest. */
function shownOf(lines) {
  if (lines.length <= STORY_SHOWN) return lines;
  const head = lines.filter((l, i) => i === 0 || l.unread === true || l.aside === true);
  const rest = lines.filter((l) => !head.includes(l));
  const newest = rest.slice(head.length + 1 - STORY_SHOWN);
  return [...head, { at: 0, loose: true, icon: "more", text: `${count(eventsOf(rest) - eventsOf(newest))} more in between` }, ...newest];
}

/** `p-wkc-way`: what happened on the task, oldest first, its newest lines, and beside it what pi put into it so far. */
export function taskWay(view) {
  const lines = storyLines(view);
  if (lines.length === 0 || loneChange(view) !== null || loneSet(view)) return html``;
  const id = operatorOf(view) ? runIdOf(view) : null;
  const so = soFarHtml(view);
  const said = storyHtml(shownOf(lines), view);
  return html`<div class="wf-card"><div class="wf-card__h"><h2>${TASK_PAGE_WORDS.story}</h2>${id === null ? null : html`<span class="wf-card__end"><a class="link" href="${hrefTo(view, "run", { id })}#transcript">Transcript</a></span>`}</div>${so === null ? said : html`<div class="st-2">${said}${so}</div>`}</div>`;
}

/**
 * Pass it to someone (issue #1706): who has request `p` by name, and the form that names another. Null for a reader who can change nothing, for
 * a request whose answer is on its way, and where nobody else could answer it.
 */
function passLine(p, view) {
  const id = holdIdOf(p);
  const got = view.data?.passed ?? null;
  if (!canAct(view) || got === null || got.unread || id === null || answeringJobOf(p, view) !== null) return null;
  const has = got.rows[id] ?? null;
  if (has === null && got.people.length < 2) return null;
  const at = `task-pass-${taskOf(view).requests.indexOf(p) + 1}`;
  const options = [...got.people.filter((name) => name !== has?.to), ...(has === null ? [] : [{ value: "", label: "Nobody: whoever comes first" }])];
  return {
    icon: "flag", id: at, title: TASK_PAGE_WORDS.pass, small: has === null ? null : has.to === has.by ? `${has.to} took it` : `${has.to} has it, from ${has.by}`,
    body: html`<p>${TASK_PAGE_WORDS.passSays}</p><form class="act" data-action="${PASS_ACTION}" autocomplete="off"><input type="hidden" name="id" value="${id}">${ui.field({ label: "Who takes it", id: `${at}-to`, control: ui.select({ id: `${at}-to`, name: "to", options }) })}${ui.btn({ type: "submit", kind: "sm", label: "Pass it on" })}</form>`,
  };
}

/** How a change to a protected file travels: each step's title, what happens in it and who does it, for an operator and then, where it differs, for a viewer. */
export const CHANGE_JOURNEY = Object.freeze([
  ["pi proposes", "The lines, and why. The rest of its work is on the branch, and its run has ended.", "pi"],
  ["It is checked", "It fits the branch, touches protected files alone, and holds no secret of the run.", "pi-dispatch"],
  ["You see it", "The difference as it stands on the branch now. Decline it or ask for something else, and pi goes on with your words in a new run.", "You", "A person sees it", "The difference as it stands on the branch now. Declined, or asked for something else, pi goes on with their words in a new run.", "An operator"],
  ["It is applied", "After your Confirm: one commit with exactly those lines, before any run starts.", "pi-dispatch", "It is applied", "After an operator's Confirm: one commit with exactly those lines, before any run starts.", "pi-dispatch"],
  ["Its checks run, then pi goes on", "pi waits for the checks of that commit, two hours at most. Then it goes on in a new run and is told how they ended. Zero touch counts that it asked.", "pi-dispatch"],
  ["The merge", "As without it: a person's, or a merge grant's. These lines count there as seen by a person.", "You", "The merge", "As without it: a person's, or a merge grant's. These lines count there as seen by a person.", "A person"],
].map((r) => Object.freeze(r)));
const changeJourney = (operator) => html`<ol class="nt-s">${CHANGE_JOURNEY.map((r) => (operator || r.length === 3 ? r : r.slice(3))).map(([title, words, who], i) => html`<li><i class="st-i">${String(i + 1)}</i><span><b>${title}</b><small>${who}: ${words}</small></span></li>`)}</ol>`;

/** `p-wkc-rest`: everything else a person can read or do of the task, each a line that opens. */
export function taskRest(view) {
  const { s, item, card, record, run, roadmap, requests } = taskOf(view);
  if (card === null && record === null && requests.length === 0) return html``;
  const operator = operatorOf(view);
  const at = boardView(view);
  const asks = requests.map((p) => requestExtras(p, view)).filter((x) => x !== null);
  const facts = factsOf(at, item, { card, record, run, requests, roadmap, whole: true }).filter(([k]) => k !== "Status" && k !== "Started by");
  const by = openedByOf(view, item);
  if (by !== null) facts.push(["Opened by", by]);
  if (Number.isSafeInteger(record?.since) && Number.isFinite(view.now) && view.now >= record.since && workersOf(record.runs).length > 0) facts.push([`${workersOf(record.runs).join(" and ")} ${workersOf(record.runs).length === 1 ? "has" : "have"} been on it`, ageText(view.now - record.since)]);
  // What the run that asked spent of its own limit, where both are known: an operator's, as its answer's cost is.
  const limit = requests.length === 0 || !operator ? null : view.data?.parkedChecks?.[requests[0].jobId]?.limitMicros ?? null;
  const asking = (Array.isArray(record?.runs) ? record.runs : []).find((r) => r.runId === requests[0]?.jobId) ?? null;
  if (Number.isSafeInteger(limit) && Number.isSafeInteger(asking?.settledMicros)) facts.push(["Spent", html`<span>${withCreditHtml(asking.settledMicros, asking.creditMicros)}${asking.creditMicros > 0 ? "," : ""} of its ${moneyHtml(limit)} limit</span>`]);
  const index = Number.isSafeInteger(run?.triggerIndex) ? run.triggerIndex : card?.last?.triggerIndex ?? null;
  const trigger = index === null ? null : (Array.isArray(s?.triggers?.triggers) ? s.triggers.triggers : []).find((t) => t?.index === index) ?? null;
  const lines = storyLines(view);
  const runs = Array.isArray(record?.runs) ? record.runs.length : 0;
  const spent = record !== null && ((Number.isSafeInteger(record.spentMicros) && record.spentMicros > 0) || record.creditMicros > 0) ? withCreditHtml(record.spentMicros, record.creditMicros) : null;
  const settled = settledBody(view);
  const href = forgeHref(view, item);
  let out = null;
  try { out = typeof href === "string" && ui.outLink({ href, label: "-" }) ? href : null; } catch { /* an address the kit would not write as a browser reads it back: no line */ }
  const answers = operator && requests.some((p) => p.reason !== "awaiting-approval" && !isTodo(p.question));
  // Issues #1241 and #1566: no rule drafts the answers to a set, whoever looked at it.
  const together = answers && requests.every((p) => isTodo(p.question) || p.reason === "awaiting-approval" || p.request?.questions > 0);
  // Issue #1745: every site its runs were refused, as the worker counted them on what it asks a person to do. An operator's alone.
  const closed = !operator ? null : requests.filter((p) => isTodo(p.question)).map((p) => todoClosedSites(todoWordsOf(view, p.question.id), { project: p.project ?? null, act: canAct(view) })).find((found) => found !== null) ?? null;
  const props = (list) => html`<dl class="wf-props">${list.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>`;
  const change = loneChange(view);
  // Beside a change the story stands in its request, so how long it took and what pi read stand with all of it.
  const all = change === null && !loneSet(view) ? null : html`${soFarHtml(view)}${operator && runIdOf(view) !== null ? html`<p><a class="link" href="${hrefTo(view, "run", { id: runIdOf(view) })}#transcript">Transcript</a></p>` : null}`;
  const guarded = requests.some((p) => isProtectedChange(p));
  const applied = view.data?.protectedChanges ?? null;
  // Issue #1778: the last run was another agent's, or was refused for one, and nothing runs or waits: a person may let pi go on, from that run's own page.
  const latest = record?.runs?.[0] ?? null;
  const goesOnBy = canAct(view) && latest?.final === true && piMayGoOn(latest) && !(card?.jobs?.length > 0) && !(card?.waits?.length > 0) && RUN_ID_RE.test(latest.runId ?? "") ? latest : null;
  const rows = [
    guarded ? { icon: "shield", title: CHANGE_WORDS.reach, small: "how each kind of line is read", id: "task-reach", body: reachTable() } : null,
    guarded ? { icon: "chain", title: "How it travels", small: "who moves each step on", id: "task-travels", body: changeJourney(operator) } : null,
    guarded && operator && Array.isArray(applied?.changes) && applied.changes.length === 0 ? { icon: "done", title: "Applied", small: "none yet on this task", id: "task-applied", body: html`<p>${CHANGE_WORDS.none}</p>` } : null,
    index === null || hrefTo(view, "trigger", { index }) === null ? null : { icon: "bolt", title: "Its automation", small: (trigger === null ? null : triggerWords(trigger, view.role)) ?? `Trigger ${index + 1}`, href: hrefTo(view, "trigger", { index }) },
    record === null || runs === 0 ? null : { icon: "runs", title: "Runs of this task", small: count(runs), id: "task-runs", body: workBody(record, view, { now: view.now, asked: requests.length > 0 }) },
    goesOnBy === null ? null : { icon: "play", title: "Let pi go on", small: `${goesOnBy.ran === false ? "refused for " : ""}${otherAgentOf(goesOnBy) ?? "another agent"}${goesOnBy.ran === false ? "" : " had it"}, and pi draws from another limit`, href: `${hrefTo(view, "run", { id: goesOnBy.runId })}#p-wra-pi` },
    closed === null ? null : { icon: "globe", title: "What was closed to pi", small: `${plural(closed.count, "site")}, ${plural(closed.times, "time")}`, id: "task-closed", body: closed.html },
    lines.length === 0 ? null : { icon: "clock", title: "Everything that happened", small: plural(eventsOf(lines), "event"), id: "task-all", body: html`${storyHtml(lines, view)}${all}` },
    asks.length === 0 ? null : { icon: "shield", title: "What was checked", small: "by pi-dispatch", id: "task-checked", body: asks.map((x) => props(x.checked)) },
    givenRest(view),
    settled === null ? null : { icon: "done", title: TASK_PAGE_WORDS.settled, small: settled.small, id: "task-settled", body: settled.body },
    { icon: "config", title: operator ? "Cost, model and machine" : "Its facts", small: spent, id: "task-facts", body: html`${props(facts)}${folderWords(view)}${hoodOf(at, item, { card, record, run, runId: runIdOf(view) })}` },
    out === null ? null : { icon: "globe", title: `Open on ${FORGE_LABELS[itemParts(item)?.kind] ?? "its forge"}`, small: shortRef(item), out },
    answers ? { icon: "edit", title: "Answers pi may draft", small: together ? "none: no rule drafts the answers to questions asked together" : "its rules", href: hrefOf("answer-rules") } : null,
    ...asks.flatMap((x) => x.folds),
    ...requests.map((p) => passLine(p, view)),
  ];
  return html`<div class="wf-card"><div class="wf-card__h"><h2>${ui.REST_TITLE}</h2></div>${ui.ways(rows)}</div>`;
}

/** The requests that stand in front of a person on this page. */
const askingNow = (view) => taskOf(view).requests.filter((p) => answeringJobOf(p, view) === null && todoHeld(p.question, view.now) === null);
