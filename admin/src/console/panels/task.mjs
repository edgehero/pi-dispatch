/**
 * A task's own page (issue #1357, the WorkTask card): one issue or pull request pi works on, by its reference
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
import { isTodo, todoHeld } from "@edgehero/pi-dispatch/question-todo";
import { councilHas } from "../../council-view.mjs";
import { followUpAsksEnd, followUpEndLeft, followUpFactText, followUpItemText, followUpMachineText, followUpStoppedText, followUpWhyText, isAsked, meanwhileText } from "../../follow-up-words.mjs";
import { CHANGE_WORDS, changesDone, checksWait } from "../protected-change-part.mjs";
import { isProtectedChange } from "../../protected-change-view.mjs";
import { FORGE_LABELS, shortRef, wholeRef } from "../../words.mjs";
import { forgeLinkOf } from "../../read-model.mjs";
import { FOUND_MAKING_MS } from "@edgehero/pi-dispatch/finish-line";
import { localShort } from "@edgehero/pi-dispatch/local-item";
import { folderAsk, folderSoFar, folderWords } from "./folder-task.mjs";
import { WORK_NEWER } from "../../work-view.mjs";
import { html, linesOf } from "../html.mjs";
import { hrefOf } from "../addresses.mjs";
import * as ui from "../kit.mjs";
import { foldHtml, needItemHtml, onItsTask, wholeWithin } from "../needs-you.mjs";
import { settledList } from "../settled-part.mjs";
import { cardOf, cardQuestions, raisedKindOf, requestsOf, residentQuestionIdOf } from "../task-board.mjs";
import { waitContextOf, waitMoreHtml } from "../wait-words.mjs";
import { RUN_ID_RE, ageText, canAct, count, draftsUnread, moneyHtml, plural, snapshotMissingText, clockHtml, withCreditHtml } from "./common.mjs";
import { END_WORDS, endChoiceText, endTagText, taskEndBody } from "../task-end-part.mjs";
import { comesFirst, pauseAt, pauseHtml, pauseLineHtml, waitsPaused } from "../pause-part.mjs";
import { DECIDE_NOW_TEXT, choiceHtml, councilHref, decideNowForm, saidNoText, sayNoText, standsText } from "../council-part.mjs";
import { HOME_LANES } from "./home.mjs";
import { hrefTo, needsItemsOf, needsOf, projectSlot, projectsByJob } from "./overview.mjs";
import { chainCard } from "./task-chain.mjs";
import { SET_WORDS, setParts, setSay, setSpent } from "../set-part.mjs";
import { setOfItem } from "../../work-set-view.mjs";
import { answeringJobOf, answersOf, draftStateOf, requestFull } from "./request.mjs";
import { workBody } from "./run.mjs";
import { FIX_MARK, NO_MARK, RAISED_WORDS, READY_MARK, TASK_WORDS, actsOf, activeRow, closedWhileWorking, doingWords, endedHtml, stepLead, factsOf, followActs, followUpOf, hoodOf, itemParts, laneTime, needOf, openedByOf, progressOf, ptagOf, sayOf, settledHere, stepsPart, storyOf, taskStepOf, titleOf, waitActs, waitLine } from "./tasks.mjs";

/** The page's own words, the WorkTask card's, for the ledger and the tests. */
export const TASK_PAGE_WORDS = Object.freeze({
  needs: "Needs you",
  answered: "Its answer",
  reported: "Its report",
  now: "Now",
  story: "Story",
  storySub: "what happened, in order",
  settled: "What is settled",
  settledDoes: "Later runs and reviews of this task work by these answers. pi can't ask one of them again, unless it says what changed since.",
  settledUnread: "What is settled on this task could not be read. Its runs read it for themselves.",
  settledViewer: "Its runs and reviews work by them. An operator reads what was asked and answered.",
  done: "Done means",
  doneHelp: Object.freeze({ what: "Done means", body: "The lines that are true once this task is done. A review judges the change by them alone. Anything else it finds becomes an issue of its own, unless it breaks something that works, or affects security or safety.", docs: "docs/work.md#when-a-task-is-done" }),
  donePi: "pi wrote them from the issue, before it changed anything. Only a person changes them.",
  doneIssue: "The issue's own list. Change it there, or here.",
  doneNone: "Nobody wrote down yet when this task is done. The next run that completes does, unless you do here.",
  doneUnread: "When this task is done could not be read. Its runs and reviews read it for themselves.",
  doneViewer: "Its runs work to them and its reviews judge by them. An operator reads them.",
  doneNotYet: "not true yet",
  doneFound: "Found later, now an issue of its own",
  doneFoundMany: "Found later, now issues of their own",
  doneFoundLeft: "Found later, beside these lines",
  doneChange: "Change these lines",
  doneWrite: "Write them yourself",
  doneBox: "One line for each thing that is then true",
  doneSet: "Set Done means",
  work: "This work",
  open: "Open",
  message: "Message pi",
  partsTitle: "How a request is written, and who reads it",
  journeyTitle: "How an answer travels",
  changeTitle: "How it travels",
  journeySub: "and who moves each step on",
  noOwn: "There is no such task: it was never made here, or it ended more than 35 days ago.",
  noRecord: "No task by this reference: pi has started nothing on it and nothing of it waits. A task begins with a trigger's label on an issue, or its phrase in a comment.",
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

/** Its heading: its title to an operator who may read it, else its reference. */
export const taskTitle = (view) => titleOf(view, itemOf(view)) ?? shortRef(itemOf(view));

/** The line under it: its project, its reference, who opened it (an operator's, as its title is), and how long pi has been on it. */
export function taskHeadline(view) {
  const { s, item, card, record } = taskOf(view);
  const project = card?.project ?? record?.project ?? null;
  const since = Number.isSafeInteger(record?.since) ? record.since : null;
  const on = card === null || card.lane === "done" || since === null || !Number.isFinite(view.now) || view.now < since ? null : ` · pi has been on it ${ageText(view.now - since)}`;
  // Where its heading is its reference already, its repository says the rest of it.
  const named = titleOf(view, item) === null && localShort(item) === null ? itemParts(item)?.repo ?? item : shortRef(item);
  const by = openedByOf(view, item);
  return html`${ptagOf(project, s)}${project === null ? null : " "}<span class="tk__ref" title="${wholeRef(item)}">${named}</span>${by === null ? null : ` · opened by ${by}`}${on}`;
}

/** The head's buttons: the task on its forge, and Message pi while its run takes a message. */
export function taskHeadEnd(view) {
  const { item, card } = taskOf(view);
  const parts = itemParts(item);
  const href = parts === null ? null : forgeLinkOf({ kind: parts.kind, target: item.slice(parts.kind.length + 1) }, view.data?.env ?? view.env ?? {});
  let forge = null;
  try {
    forge = typeof href === "string" ? ui.outLink({ href, label: html`${ui.icon("globe", { size: "sm" })}Open on ${FORGE_LABELS[parts.kind] ?? "its forge"}`, btn: ["sm", "ghost"] }) : null;
  } catch {
    // An address the kit would not write as a browser reads it back: no button.
  }
  const working = card?.lane === "work" ? card.jobs[0] : null;
  const row = working === null ? null : activeRow(view, working);
  const message = canAct(view) && row?.steer === true && row.steerOpen === true ? ui.btn({ href: `${hrefTo(view, "run", { id: working })}#p-chat`, kind: ["sm"], icon: "steer", label: TASK_PAGE_WORDS.message }) : null;
  return forge === null && message === null ? html`` : html`<div class="tk__acts">${forge}${message}</div>`;
}

// ---- the states a line says (the card's `p-wt-states`) -------------------------------------------------------------------------------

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
  if (isAsked(f)) return [tile({ title: chosen === null ? "One more follow-up asked for" : "Its last round is asked for", text: chosen === null ? "A person asked for one more. The next look at its pull request sends it, unless something else is pushed first or an hour passes." : `A person ended this task: ${chosen}. The next look at its pull request sends it. If something else is pushed first, or an hour passes, it asks again how it ends.`, acts: open ? stopAct(view) : null })];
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
    return [tile({ title: "Follow-ups in shadow", text: needsFollow ? "What they would send is recorded, and none is sent." : why ?? `None is sent: ${followUpFactText(f)}.`, acts: on === null ? null : html`<a class="link" href="${on}#p-wa1-follow">Turn on, on its automation's page</a>` })];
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
  return wfCard(END_WORDS.title, html`<span class="wf-tag wq-tag">${endTagText(f)}</span>`, taskEndBody({
    item: itemOf(view), f, rounds: record?.rounds ?? [], holds: f.cause === "review" ? kept?.holds ?? {} : {}, n: (f.cause === "review" ? card.verdict?.count : f.cause === "checks" ? card.checks?.failed : null) ?? null, yours: card.verdict?.yours ?? null,
    red: card.checks?.state === "failed", conflict: card.mergeable === "conflict", spentMicros: card.spentMicros, creditMicros: card.creditMicros, limitText: Number.isSafeInteger(f.limit) ? followUpItemText(f.limit) : null, forge: FORGE_LABELS[itemParts(card.item)?.kind] ?? "its forge",
    lead: need.lead, detail: need.detail, fold: need.fold ?? null, finish: operator && got !== null && !got.unread && got.digest !== undefined ? { lines: got.finish?.lines ?? [], digest: got.digest } : null, acts: operator && canAct(view), viewer: !operator,
  }));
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
  const acts = actsOf(card, at);
  return acts.length === 0 ? waitActs(waitLine(card, at), at) : html`<div class="tk__acts" data-slot-here>${acts}</div>`;
}

/** `p-wtc-chain`: where it is, in five steps, first on the page (issue #1568). A task on a folder has none: its own card says where it stands. */
export function taskChainCard(view) {
  const task = taskOf(view);
  if (task.s === null) return html``;
  const { card, requests } = task;
  const asksEnd = card?.lane === "you" && requests.length === 0 && raisedKindOf(card) === "task-end" && !cardQuestions(card).length;
  return chainCard(task, view, wfCard, { asksEnd, acts: lineActs(view, card, requests) }) ?? html``;
}

/** `p-wt-set`: the change across repositories this task is a part of (issue #1319): how the whole stands and each part, this one among them. Nothing for any other. */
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
function pauseOf(p, view) {
  const pause = pauseAt(p, view);
  return pause === null ? null : pauseHtml(pause, view, { id: p.question.id, several: (p.request?.questions ?? 0) > 1, answered: answeringJobOf(p, view) !== null, held: view.data?.snapshot?.queue?.pausedState === true });
}

/** `p-wt-ask`: the request that waits, in full; or what puts the task in front of a person, or what the steps above do not say of a run at work or in line. */
export function taskAsk(view) {
  const { card, record } = taskOf(view);
  const pr = card?.pr ?? record?.pr ?? null;
  const done = changesDone(view.data?.protectedChanges ?? null, view, { over: pr?.state === "merged" || pr?.state === "closed" });
  return done === null ? askCard(view) : html`<div class="wf-stack">${askCard(view)}${wfCard(CHANGE_WORDS.approved, null, done)}</div>`;
}

function askCard(view) {
  const { s, item, card, record, work, requests } = taskOf(view);
  const operator = operatorOf(view);
  if (s === null) return wfCard(TASK_PAGE_WORDS.now, null, html`<p class="wf-sys__l">${snapshotMissingText(view)}</p>`);
  if (requests.length > 0) {
    const runOf = (id) => (Array.isArray(record?.runs) ? record.runs : []).find((r) => r.runId === id) ?? null;
    const at = (over) => hrefTo(view, "task", { item, draft: null, ...over });
    const behind = s.work?.read !== "whole" ? null : (card?.waits ?? []).filter((id) => !requests.some((p) => answeringJobOf(p, view) === id));
    const title = titleOf(view, item);
    const parts = requests.map((p, i) => {
      const part = requestFull(p, view, { id: `ans-${i + 1}`, at, facts: { title, refHref: null, who: whoAsked(view, p), behind, spentMicros: runOf(p.jobId)?.settledMicros ?? null, creditMicros: runOf(p.jobId)?.creditMicros ?? null, beside: null } });
      const waits = pauseOf(p, view);
      const whole = waits === null ? part : html`${part}${waits}`;
      return operator && RUN_ID_RE.test(p.jobId) && (requests.length > 1 || cardQuestions(card).length > 0) ? html`<div id="ask-${p.jobId}" tabindex="-1">${whole}</div>` : whole;
    });
    // Issue #1461: and an always-on automation's question on it, answered on its page, as Needs you draws it.
    const asked = cardQuestions(card);
    if (asked.length > 0) parts.push(...wholeWithin(needsItemsOf(needsOf(s, { now: view.now, held: true }), view, projectsByJob(s)).filter((it) => it.kind === "resident-question" && asked.includes(residentQuestionIdOf(it.request)))).map((it) => needItemHtml({ ...onItsTask(it), title: null }, { size: "full", now: view.now, viewer: !operator, solid: false })));
    // Issue #1470: a task whose only open request is a To do held until a day needs nobody: it is in line.
    const held = requests.some((p) => todoHeld(p.question, view.now) !== null);
    const soFar = localShort(item) === null ? null : folderSoFar(view);
    const ask = wfCard(askingNow(view).length > 0 ? TASK_PAGE_WORDS.needs : held ? HOME_LANES.line.name : requests.every((p) => isTodo(p.question)) ? TASK_PAGE_WORDS.reported : TASK_PAGE_WORDS.answered, parts.length === 1 ? null : asked.length ? plural(parts.length, "request") : `${plural(requests.length, "request")}, the oldest first`, parts);
    return soFar === null ? ask : html`<div class="wf-stack">${ask}${wfCard(soFar.title, soFar.sub, soFar.body)}</div>`;
  }
  // Issue #1358: a task pi-dispatch keeps itself says where it stands from its own record, and what a person does with its change.
  const own = localShort(item) === null || card === null && view.data?.folderTask?.task == null ? null : folderAsk(view, card);
  if (own !== null) return wfCard(own.title ?? (card === null ? TASK_PAGE_WORDS.now : HOME_LANES[card.lane].name), own.sub, own.body);
  if (card === null && localShort(item) !== null && s.work?.read === "whole") return wfCard(TASK_PAGE_WORDS.now, null, html`<p class="wf-sys__l">${TASK_PAGE_WORDS.noOwn}</p>`);
  if (card === null) {
    // An agent's copy holds no work record, so it says that and never that there is no such task.
    if (view.data?.task === undefined && s.work?.read === "whole" && !s.parkedUnreachable) return wfCard(TASK_PAGE_WORDS.now, null, html`<p class="wf-sys__l">${TASK_PAGE_WORDS.notInCopy}</p>`);
    if (record === null) return wfCard(TASK_PAGE_WORDS.now, null, html`<p class="wf-sys__l">${work?.unread ? TASK_WORDS.recordUnread : work?.newer ? WORK_NEWER : s.work?.read !== "whole" ? TASK_WORDS.unread : s.parkedUnreachable ? TASK_WORDS.asksUnread : view.data?.task?.work === null ? `${TASK_PAGE_WORDS.noRecord} ${TASK_PAGE_WORDS.oldRecord}` : TASK_PAGE_WORDS.noRecord}</p>`);
    return wfCard(TASK_PAGE_WORDS.now, null, html`<p class="wf-sys__l">${s.work?.read !== "whole" ? TASK_WORDS.unread : s.parkedUnreachable ? TASK_WORDS.asksUnread : checksWait(view.data?.protectedChanges, view, { over: ["merged", "closed"].includes(record.pr?.state) }) ?? TASK_PAGE_WORDS.recordOnly}</p>`);
  }
  const at = boardView(view);
  const lane = HOME_LANES[card.lane];
  const time = laneTime(card, at);
  const line = (text) => html`<p class="wf-now tone-${lane.tone}">${ui.icon(lane.icon, { size: "sm" })}<span><b>${text}</b>${time === null ? null : ` · ${time}`}</span></p>`;
  if (card.lane === "you") {
    const items = needsItemsOf(needsOf(s, { now: view.now, held: true }), view, projectsByJob(s));
    const need = needOf(card, at, items);
    if (need.said !== undefined) return wfCard(TASK_PAGE_WORDS.needs, null, line(need.said));
    if (need.item.kind === "task-end") return endCard(view, card, record, need.item);
    // Issue #1495: an always-on automation's item names the automation that asked as its reference (`onItsTask`): the task is this page.
    const drawn = (it, i) => needItemHtml(onItsTask({ ...it, project: card.project, slot: projectSlot(card.project, s), ref: it.linkedRef ? it.ref : shortRef(item), refTitle: it.linkedRef ? it.refTitle : wholeRef(item), refHref: null, at: it.at ?? card.since, title: operator && i === 0 ? titleOf(view, item) : null }), { size: "full", now: view.now, viewer: !operator, solid: i === 0 });
    // Issue #1495: a task whose open requests are always-on automations' questions draws every one of them, as the board's open
    // task does, their words and requests within the panel's share (`wholeWithin`); it drew the first alone.
    const asked = need.item.kind === "resident-question" ? wholeWithin(items.filter((it) => it.kind === "resident-question" && cardQuestions(card).includes(residentQuestionIdOf(it.request)))) : [];
    if (asked.length > 1) return wfCard(TASK_PAGE_WORDS.needs, plural(asked.length, "request"), asked.map(drawn));
    return wfCard(TASK_PAGE_WORDS.needs, RAISED_WORDS[need.item.kind]?.[operator ? 0 : 1] ?? null, drawn(need.item, 0));
  }
  if (localShort(item) !== null) return folderLine(card, lane, at);
  if (card.lane === "work") {
    const p = progressOf(view, card.jobs[0]);
    const step = taskStepOf(p, operator);
    const back = followUpOf(card, at);
    const note = operator ? (step !== null && step.at !== null ? step.note ?? (typeof p?.note === "string" && p.note !== "" && p.note !== step.name ? p.note : null) : null) : null;
    const acts = actsOf(card, at, { cancel: TASK_PAGE_WORDS.cancel }).slice(-1);
    const cancel = closedWhileWorking(card) === null ? acts : [];
    // Issue #1567: a run that waited goes on, with what changed meanwhile. The steps above say that it works, and not in which conversation.
    const goesOn = pauseLineHtml(view.data?.questionPauses?.byRun?.[card.jobs[0]] ?? null, { now: view.now, you: operator, working: true });
    if (note === null && step === null && goesOn === null && cancel.length === 0) return html``;
    return wfCard(lane.name, back === null ? null : back.tries, html`${note === null ? null : html`<p class="wf-say"><span class="wf-pi wf-pi--sm" aria-label="pi">pi</span> <span>${note}</span></p>`}${goesOn}${stepsPart(step, card.project)}${cancel.length === 0 ? null : html`<div class="tk__acts" data-slot-here>${cancel}</div>`}`);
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

// ---- what is settled on it (issue #1568, the WorkQuestions card's `p-wq-settled`) -------------------------------------------------------

// ---- when it is done (issue #1568, the WorkQuestions card's `p-wq-done`) ----------------------------------------------------------------

/** A finding beside the list, and where its issue is. One that was being opened when its worker stopped is not known. */
function foundRow(f, view) {
  const state = f.state === "making" && view.now - f.at > FOUND_MAKING_MS ? "unknown" : f.state;
  const parts = state === "made" ? itemParts(f.ref) : null;
  const href = parts === null ? null : forgeLinkOf({ kind: parts.kind, target: f.ref.slice(parts.kind.length + 1) }, view.data?.env ?? view.env ?? {});
  const where = state === "made" ? (href ? ui.outLink({ href, label: shortRef(f.ref) }) : shortRef(f.ref))
    : state === "making" ? "its issue is being opened"
      : state === "refused" ? `the forge did not take its issue${f.status ? ` (${f.status})` : ""}, so open it yourself`
        : "whether its issue was opened is not known, so look on the forge first";
  return html`<li>${f.line.replace(/[.\s]+$/u, "")}: ${where}.</li>`;
}

/** What reviews found that became issues, or tried to, or null for nothing. */
const foundBeside = (found, view) => (found.length === 0 ? null : html`<div class="wq-why wq-why--wide"><h3>${found.some((f) => f.state !== "made") ? TASK_PAGE_WORDS.doneFoundLeft : found.length === 1 ? TASK_PAGE_WORDS.doneFound : TASK_PAGE_WORDS.doneFoundMany}</h3><ul>${found.map((f) => foundRow(f, view))}</ul></div>`);

/** What the last review made of the list, `judged` holding `open` as a number: "2 of 3 were true at its last review, 12m ago." */
const doneJudged = (judged, count, view) => html`${judged.open === 0 ? (count === 1 ? "It was true" : `All ${count} were true`) : `${count - judged.open} of ${count} ${count - judged.open === 1 ? "was" : "were"} true`} at its last review, ${clockHtml(judged.at, view.now)}.`;

/** The box that sets the lines, over the ones the page was drawn with. */
function doneForm(got, view, title) {
  const lines = got.finish?.lines ?? [];
  const box = html`<label class="field"><span class="field__l">${TASK_PAGE_WORDS.doneBox}</span><textarea class="textarea" name="lines" rows="${String(Math.min(12, Math.max(4, lines.length + 1)))}" maxlength="8192" data-sends-empty>${linesOf(lines.join("\n"))}</textarea></label>`;
  return foldHtml(title, ui.actForm({ action: "finish-set", hidden: [["item", itemOf(view)], ["was", got.digest]], fields: box, label: TASK_PAGE_WORDS.doneSet, kind: [] }));
}

/**
 * `p-wt-done`: the lines this task is done by, each marked as the last review left it, who wrote them, what reviews found beside
 * them, and the box that changes them. A viewer reads how many. Where nobody wrote one, a task still in work says who will, to a person
 * who can.
 */
export function taskDone(view) {
  const got = view.data?.finishLine ?? null;
  if (got === null) return html``;
  const card = (sub, body) => wfCard(TASK_PAGE_WORDS.done, sub, body, TASK_PAGE_WORDS.doneHelp);
  if (got.unread) return card(null, html`<p class="wf-sys__l">${TASK_PAGE_WORDS.doneUnread}</p>`);
  const reads = operatorOf(view) && got.digest !== undefined;
  if (got.count === 0) {
    const { card: at, record } = taskOf(view);
    const found = reads ? got.finish?.found ?? [] : [];
    const none = !reads || !canAct(view) || at === null || at.lane === "done" || at.followUp?.end || (at.type ?? record?.type) === "pull_request";
    if (none && found.length === 0) return html``;
    // Issue #1568: what a review left on a change that merges as it is became issues, also where nobody wrote a line.
    return card(null, html`${foundBeside(found, view)}${none ? null : html`<p class="wf-say">${TASK_PAGE_WORDS.doneNone}</p>${doneForm(got, view, TASK_PAGE_WORDS.doneWrite)}`}`);
  }
  const { judged = null } = got;
  const sub = plural(got.count, "line");
  if (!reads) return card(sub, html`<p class="wf-sys__l">${judged === null ? null : html`${doneJudged(judged, got.count, view)} `}${TASK_PAGE_WORDS.doneViewer}</p>`);
  const { lines, by, at, found } = got.finish;
  const open = new Set(got.finish.judged?.open ?? []);
  const rows = lines.map((line, i) => html`<li>${judged !== null && !open.has(i + 1) ? html`<span role="img" aria-label="true">${ui.icon("done", { size: "sm" })}</span>` : ui.icon("running", { size: "sm" })}<span>${line}${open.has(i + 1) ? html`<small>${TASK_PAGE_WORDS.doneNotYet}</small>` : null}</span></li>`);
  const who = by === "pi" ? TASK_PAGE_WORDS.donePi : by === "issue" ? TASK_PAGE_WORDS.doneIssue : html`A person set them, ${clockHtml(at, view.now)}.`;
  const beside = foundBeside(found, view);
  return card(sub, html`${judged === null ? null : html`<p class="wf-say">${doneJudged(judged, lines.length, view)}</p>`}<ul class="wq-done">${rows}</ul>${beside}<p class="wf-sys__l">${who}</p>${canAct(view) ? doneForm(got, view, TASK_PAGE_WORDS.doneChange) : null}`);
}

/** `p-wt-settled`: the questions people answered on this task, which no run of it asks again; how many, to a viewer. */
export function taskSettled(view) {
  const got = view.data?.settled ?? null;
  // What the project keeps for all its tasks holds here too, and stands in its Settings.
  const wide = !(got?.wide?.count > 0) ? null : html`<p class="wf-sys__l">${got.wide.count === 1 ? "1 answer" : `${got.wide.count} answers`} for <a class="link" href="${hrefOf("project", { id: got.wide.project })}">the whole project ${got.wide.project}</a> ${got.wide.count === 1 ? "holds" : "hold"} here too.</p>`;
  if (got === null || (got.count === 0 && wide === null)) return html``;
  if (got.count === 0) return wfCard(TASK_PAGE_WORDS.settled, null, wide);
  const card = (body) => wfCard(TASK_PAGE_WORDS.settled, got.unread ? null : plural(got.count, "answer"), body);
  if (got.unread) return card(html`<p class="wf-sys__l">${TASK_PAGE_WORDS.settledUnread}</p>`);
  if (!operatorOf(view) || !Array.isArray(got.answers)) return card(html`<p class="wf-sys__l">${TASK_PAGE_WORDS.settledViewer}</p>${wide}`);
  return card(html`<p class="wf-say">${TASK_PAGE_WORDS.settledDoes}</p>${settledList(got.answers, view, { action: "settled-drop", of: ["item", itemOf(view)] })}${wide}`);
}

// ---- its story and its facts --------------------------------------------------------------------------------------------------------------


/** `p-wt-story`: everything pi-dispatch keeps of what happened on the task, oldest first. */
export function taskStory(view) {
  const { card, record, requests } = taskOf(view);
  const lines = card === null && record === null ? [] : storyOf(card, record, boardView(view), { max: Infinity, answers: answersOf(requests, record, view) });
  if (lines.length === 0) return html``;
  return wfCard(TASK_PAGE_WORDS.story, TASK_PAGE_WORDS.storySub, html`<ol class="wf-act wf-act--wide">${lines.map((l) => html`<li><span>${clockHtml(l.at, view.now)}</span>${ui.icon(l.icon, { size: "sm" })}<span>${l.text}</span></li>`)}</ol>`);
}

/** `p-wt-props`: about this task: where it stands, whose it is, what its runs were and cost, and what is under the hood. */
export function taskProps(view) {
  const { item, card, record, run, roadmap, requests } = taskOf(view);
  if (card === null && record === null && requests.length === 0) return html``;
  const at = boardView(view);
  const facts = factsOf(at, item, { card, record, run, requests, roadmap, whole: true });
  // What the run that asked spent of its own limit, where both are known: an operator's, as its answer's cost is.
  const limit = requests.length === 0 || !operatorOf(view) ? null : view.data?.parkedChecks?.[requests[0].jobId]?.limitMicros ?? null;
  const asking = (Array.isArray(record?.runs) ? record.runs : []).find((r) => r.runId === requests[0]?.jobId) ?? null;
  if (Number.isSafeInteger(limit) && Number.isSafeInteger(asking?.settledMicros)) facts.splice(facts.findIndex(([k]) => k === "On the roadmap") === -1 ? facts.length : facts.findIndex(([k]) => k === "On the roadmap"), 0, ["Spent", html`<span>${withCreditHtml(asking.settledMicros, asking.creditMicros)}${asking.creditMicros > 0 ? "," : ""} of its ${moneyHtml(limit)} limit</span>`]);
  const runId = [card?.jobs[0], requests[0]?.jobId, card?.waits[0], card?.last?.runId, record?.runs?.[0]?.runId].find((id) => typeof id === "string" && RUN_ID_RE.test(id)) ?? null;
  const work = record === null ? null : html`<h3 class="wf-h3">${TASK_PAGE_WORDS.work}</h3>${workBody(record, view, { now: view.now, asked: requests.length > 0 })}`;
  return html`<aside class="wf-card wf-side2" aria-label="About this task"><dl class="wf-props">${facts.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>${work}${folderWords(view)}${hoodOf(at, item, { card, record, run, runId })}</aside>`;
}

// ---- how a request is written and how an answer travels (the card's `p-wt-parts` and `p-wt-journey`) ----------------------------------------

/** Each part of a request, who writes it, what it holds and who reads it. */
export const REQUEST_PARTS = Object.freeze([
  ["Priority", "the agent", "blocking, high, normal or low", "everyone"],
  ["The ask", "the agent", "the question, or the gate and what it asks for", "operators"],
  ["In short", "the agent", "the request in one paragraph", "operators"],
  ["Why you", "the council, or pi-dispatch", "why a person decides, naming who disagreed and why", "operators; a viewer reads the outcome"],
  ["pi suggests", "the agent", "one of its choices, how sure, why, and what would change its mind", "operators"],
  ["Blocks", "the agent", "up to 4 items on this forge, each with one line why", "operators; a viewer reads how many"],
  ["Choices", "the agent", "each with what happens if you choose it; Approve and Decline are the gate's own", "operators; a viewer reads how many"],
  ["A set of questions", "the agent", "up to 5 questions in one ask, each with its own choices and what they mean", "operators; a viewer reads how many"],
  ["What changed", "the agent", "why it asks again what a person settled: the fact that changed, or what the answer left open", "operators"],
  ["Details and images", "the agent", "up to 6 sections of plain text; an image is a file the run kept", "operators; a viewer reads how many"],
  ["Links", "the agent", "up to 8, its host always shown, never fetched", "operators; a viewer reads how many"],
  ["Council", "the council", "each vote, how sure, and its reason", "operators; a viewer reads the outcome"],
  ["Checked by pi-dispatch", "pi-dispatch", "when it was asked, what waits behind it, what answering holds, what was held back", "operators; a viewer reads the wait"],
  ["A draft", "the answer rule's job", "an answer with the sources it cites", "operators; a viewer reads that there is one"],
  ["A To do", "the agent; a person ticks its steps", "what only a person can do: steps, the day it is needed by, what it costs outside, what to report and for whom", "operators; a viewer reads how many steps are done and its day"],
  ["A report", "the person who did it", "done, or what stops them, with the number, the day, the photo and a note pi asked to have back", "operators, and pi"],
].map((r) => Object.freeze(r)));

/** The fields a call takes, their bounds, and what pi reads when one is wrong (`request-contract.mjs`'s own sentences). */
export const REQUEST_FIELDS = Object.freeze([
  ["priority", "blocking, high, normal or low; normal when left out", "priority is one of blocking, high, normal, low."],
  ["blocks", "up to 4; an issue, pull request or run on this forge; why, up to 140", "blocks[1].ref is not an item on this forge."],
  ["choices", "a question: 2 to 4; an approval: up to 2 beside Approve and Decline; a label of 40, an effect of 140", "choices[0].key is taken: approve and decline are the gate's own."],
  ["questions", "a question alone, in words: 1 to 5, each with a name of 20, the question in 200, a text of 600, up to 2 details and up to 4 choices with note, why, effect and undo", "questions[0].suggested names no choice of this question."],
  ["changed", "a question a person settled on this task: one line, up to 280; without it that question is refused, with its answer", "changed is longer than 280 characters."],
  ["recommendation", "one of the choices; sure, likely or unsure; why, up to 280; change, up to 200", "recommendation.choice names no choice."],
  ["details", "up to 6; a title of 60, plain text of 2,000; up to 2 images each, 4 a request, a caption of 140", "details[3].body is longer than 2,000 characters."],
  ["summary", "In short: plain text, up to 16,384 characters; an approval's is its ask", "summary is longer than 16,384 characters."],
  ["links", "up to 8; https, or http on a self hosted forge's own host; a label of 60", "links[0] is not https."],
  ["todo", "a question alone, with cue action: up to 8 steps of 200, neededBy, outsideCost, report, for and effects, each optional", "todo.steps holds at most 8."],
].map((r) => Object.freeze(r)));

/** Where each part goes beyond this page. */
export const REQUEST_GOES = Object.freeze([
  ["Priority", "yes", "yes", "yes", "no"],
  ["Blocks, choices, details, images, links", "yes", "how many", "how many", "no"],
  ["The suggestion", "yes", "that there is one", "the choice's key", "no"],
  ["The questions of a set", "yes", "how many", "how many", "no"],
  ["What changed", "yes", "no", "no", "no"],
  ["Council votes and reasons", "yes", "the outcome and counts", "the outcome and counts", "one fixed line when it settles"],
  ["In short", "yes", "no", "no", "pi posts it itself, as today"],
  ["A To do's steps, day and cost", "yes", "how many steps are done, and its day", "how many steps are done, and its day", "no"],
  ["A report of a To do", "yes", "done, or that it cannot be done", "done, or that it cannot be done", "who reported it and which of the two"],
].map((r) => Object.freeze(r)));

/**
 * The same three of a change to a protected file (issue #1571), which adds its patch. What only a question has, or a council, a draft or a choice of pi's
 * own, is no part of one: `CHANGE_LACKS` are the names left out where nothing but a change is asked.
 */
export const CHANGE_PARTS = Object.freeze({
  parts: [
    ["The change", "the agent; pi-dispatch reads it off the branch", "every line, of up to 5 protected files and 400 lines", "operators; a viewer reads that one waits"],
    ["What it can reach", "pi-dispatch", "what is new in those lines: rights, secrets, actions, images", "operators"],
  ],
  fields: [["patch", "with a change to a protected file alone, and then required: a file made with git diff; up to 5 files, 400 lines and 64 KB, text only", "The patch is larger than 64 KB. Propose less at a time."]],
  goes: [["The change and what it can reach", "yes", "that one waits, and for how long", "that one waits, and for how long", "the commit, once a person approved it"]],
});
const CHANGE_LACKS = new Set(["Choices", "A set of questions", "What changed", "Council", "A draft", "A To do", "A report", "choices", "questions", "changed", "todo",
  "The questions of a set", "Council votes and reasons", "A To do's steps, day and cost", "A report of a To do"]);
const CHANGE_READS = Object.freeze({ "Why you": ["Why you", "pi-dispatch", "why a person decides: only a person can approve such a change", "operators"],
  recommendation: ["recommendation", "approve or decline; sure, likely or unsure; why, up to 280; change, up to 200", "recommendation.choice names no choice."],
  "Blocks, choices, details, images, links": ["Blocks, details, images, links", "yes", "how many", "how many", "no"] });
/** The rows of one of the three for what is asked on this page: with the change's where one is, and without what a change lacks where all are. */
const partsFor = (asked, rows, more) => {
  if (!asked.some(isProtectedChange)) return rows;
  const only = asked.every(isProtectedChange);
  return [...more, ...(only ? rows.filter(([name]) => !CHANGE_LACKS.has(name)).map((row) => (Object.hasOwn(CHANGE_READS, row[0]) ? CHANGE_READS[row[0]] : row)) : rows)];
};

const tableHtml = (heads, rows) => html`<div class="wt-wrap" role="region" aria-label="${heads.filter((h) => h !== "").join(", ")}" tabindex="0"><table class="wt"><thead><tr>${heads.map((h) => html`<th scope="col">${h}</th>`)}</tr></thead><tbody>${rows.map((cells) => html`<tr>${cells.map((c) => html`<td>${c}</td>`)}</tr>`)}</tbody></table></div>`;
const codeOf = (text) => html`<span class="code">${text}</span>`;
/** The requests that stand in front of a person on this page: the two parts under it are drawn only where there is one. */
const askingNow = (view) => taskOf(view).requests.filter((p) => answeringJobOf(p, view) === null && todoHeld(p.question, view.now) === null);

/** `p-wt-parts`: how a request is written, and who reads it, folded. */
export function taskParts(view) {
  const asked = askingNow(view);
  if (asked.length === 0) return html``;
  const [parts, fields, goes] = [partsFor(asked, REQUEST_PARTS, CHANGE_PARTS.parts), partsFor(asked, REQUEST_FIELDS, CHANGE_PARTS.fields), partsFor(asked, REQUEST_GOES, CHANGE_PARTS.goes)];
  const change = asked.every(isProtectedChange);
  const [calls, choices] = change
    ? [html`${codeOf("request_approval")} takes these fields, each optional but ${codeOf("patch")}.`, "A choice of pi's own is not shown beside a change: a person approves exactly its lines, asks for something else or declines."]
    : [html`${codeOf("await_human_input")} and ${codeOf("request_approval")} take the same fields, each optional.`, "Choices beside Approve and Decline carry no authority: the run goes on with that choice, and nothing is approved."];
  const older = change ? null : html`<p>An image older than these fields sends the question and its choices alone, and the task shows those.</p>`;
  return wfCard(TASK_PAGE_WORDS.partsTitle, null, html`${foldHtml("Each part", tableHtml(["", "Part", "Who writes it", "What it holds", "Who reads it"], parts.map(([part, who, holds, reads], i) => [String(i + 1), html`<b>${part}</b>`, who, holds, reads])), { sub: "every part says who wrote it; only pi-dispatch's are facts" })}${foldHtml("What pi may send", html`<p>${calls} A call that breaks a bound is refused whole, with every broken bound named: nothing waits, and pi can call again.</p>${tableHtml(["Field", "Bounds", "What pi reads when it is wrong"], fields.map(([field, bounds, says]) => [codeOf(field), bounds, says]))}<p>${choices}</p>${older}`, { sub: `${fields.length} fields, their bounds, what a refusal says` })}${foldHtml("Where each part goes", html`${tableHtml(["Part", "Operators", "Viewers", "Agents and the state API", "The forge"], goes)}<p>Every text is scrubbed with the run's own secret redactor and kept in the request's private state, never in the run record.</p>`, { sub: "operators, viewers, agents, the forge" })}`);
}

/**
 * The six steps of an answer, and who moves each on. A row whose words speak to the person who answers ends with the same
 * three for a viewer, who answers nothing: what it is called, what happens and who moves it on. These are a question's whose
 * run kept its conversation; `JOURNEY_OTHERS` are the rows that go another way for an approval, for a question asked
 * without a conversation, for a set of questions in either mode (issue #1566), and for a task on a folder (issue #1474).
 */
export const ANSWER_JOURNEY = Object.freeze([
  ["parked", "pi asks", "Its run ends, and holds no slot while it waits.", "pi-dispatch"],
  ["fleet", "Others look first", "A project's council votes on named choices. The answer rule drafts an answer in words.", "pi-dispatch"],
  ["flag", "It reaches you", "On Home, the board and Needs you, the most urgent first.", "You open it", "It reaches a person", "On Home, the board and Needs you, the most urgent first.", "An operator opens it"],
  ["comment", "You answer", "A choice, your own words, or the draft.", "You preview it", "A person answers", "A choice, their own words, or the draft.", "An operator previews it"],
  ["done", "It is sent", "Your Confirm puts the run back in line; once it passes its checks, your answer is posted on the issue.", "You confirm it", "It is sent", "Their Confirm puts the run back in line; once it passes its checks, the answer is posted on the issue.", "An operator confirms it"],
  ["running", "pi goes on", "In the same session, from where it stopped. Zero touch counts that it asked.", "pi-dispatch"],
].map((r) => Object.freeze(r)));

export const JOURNEY_OTHERS = Object.freeze({
  approval: Object.freeze({
    1: ["fleet", "Others look first", "A project's council votes on it. No rule drafts a decision.", "pi-dispatch"],
    3: ["comment", "You decide", "Approve, decline, one of pi's choices, or a question back.", "You preview it", "A person decides", "Approve, decline, one of pi's choices, or a question back.", "An operator previews it"],
    4: ["done", "It is sent", "Your Confirm puts the run back in line. A worker applies your decision when it picks the run up, and not before.", "You confirm it", "It is sent", "Their Confirm puts the run back in line. A worker applies the decision when it picks the run up, and not before.", "An operator confirms it"],
    5: ["running", "pi goes on", "In a new container, in the same session, with your decision. Zero touch counts that it asked.", "pi-dispatch", "pi goes on", "In a new container, in the same session, with the decision. Zero touch counts that it asked.", "pi-dispatch"],
  }),
  fresh: Object.freeze({
    0: ["parked", "pi asks", "Its run ends and keeps no conversation. The question waits on its own record.", "pi-dispatch"],
    1: ["fleet", "Others look first", "A project's council votes on named choices. No rule drafts an answer to this kind.", "pi-dispatch"],
    3: ["comment", "You answer", "One of its choices, approve or decline, or your own words, as it asks.", "You preview it", "A person answers", "One of its choices, approve or decline, or their own words, as it asks.", "An operator previews it"],
    4: ["done", "It is sent", "Your Confirm puts the answer in line. A worker takes it before it spends anything, and posts it on the item.", "You confirm it", "It is sent", "Their Confirm puts the answer in line. A worker takes it before it spends anything, and posts it on the item.", "An operator confirms it"],
    5: ["running", "A new run starts", "Of the flow that asked, with the question and your answer. Zero touch counts that it asked.", "pi-dispatch", "A new run starts", "Of the flow that asked, with the question and the answer. Zero touch counts that it asked.", "pi-dispatch"],
  }),
  // Issue #1567: the sandbox that asked waits paused, so an answer goes to it, and to a new run only where it closes first.
  paused: Object.freeze({
    0: ["parked", "pi asks", "Its sandbox pauses. It holds no slot and runs nothing while it waits.", "pi-dispatch"],
    5: ["running", "pi goes on", "In the same sandbox, from where it stopped. If that closes first, a new run of its flow starts.", "pi-dispatch"],
  }),
  set: Object.freeze({
    1: ["fleet", "Others look first", "A project's council votes on each question with named choices, and settles all of them or none. No rule drafts an answer.", "pi-dispatch"],
    3: ["comment", "You answer", "Each question with a choice or your own words, all in one go, or a question back.", "You preview it", "A person answers", "Each question with a choice or their own words, all in one go, or a question back.", "An operator previews it"],
  }),
  // Issue #1474: a question of a task on a folder is a person's alone, is posted nowhere, and its next run works on a new copy.
  folder: Object.freeze({
    1: ["fleet", "No one looks first", "No council votes on it and no rule drafts an answer: a task on a folder asks a person.", "pi-dispatch"],
    4: ["done", "It is sent", "Your Confirm writes the answer down. It is posted nowhere: the machine that has the folder takes it.", "You confirm it", "It is sent", "Their Confirm writes the answer down. It is posted nowhere: the machine that has the folder takes it.", "An operator confirms it"],
    5: ["running", "A new run starts", "On a new copy of the folder, with the question and your answer, from where you said it starts.", "pi-dispatch", "A new run starts", "On a new copy of the folder, with the question and the answer, from where they said it starts.", "pi-dispatch"],
  }),
});

/** A change to a protected file goes its own way (issue #1571, the card's `p-wac-how`): nobody looks before a person, and its commit and that one's checks come before pi. */
export const CHANGE_JOURNEY = Object.freeze([
  ["edit", "pi proposes", "The lines, and why. The rest of its work is on the branch, and its run has ended.", "pi"],
  ["shield", "It is checked", "It fits the branch, touches protected files alone, and holds no secret of the run.", "pi-dispatch"],
  ["eye", "You see it", "The difference as it stands on the branch now. Decline it or ask for something else, and pi goes on with your words in a new run.", "You", "A person sees it", "The difference as it stands on the branch now. Declined, or asked for something else, pi goes on with their words in a new run.", "An operator"],
  ["git", "It is applied", "After your Confirm: one commit with exactly those lines, before any run starts.", "pi-dispatch", "It is applied", "After an operator's Confirm: one commit with exactly those lines, before any run starts.", "pi-dispatch"],
  ["running", "Its checks run, then pi goes on", "pi waits for the checks of that commit, two hours at most. Then it goes on in a new run and is told how they ended. Zero touch counts that it asked.", "pi-dispatch"],
  ["pr", "The merge", "As without it: a person's, or a merge grant's. These lines count there as seen by a person.", "You", "The merge", "As without it: a person's, or a merge grant's. These lines count there as seen by a person.", "A person"],
].map((r) => Object.freeze(r)));

/**
 * `p-wt-journey`: how the answer to the request on this page travels, and who moves each step on. Nothing where none can be
 * answered here: the steps from You answer on are this console's, and its request says where to go instead.
 */
export function taskJourney(view) {
  // Issue #1470: a To do is reported and not answered, so these steps are none of its.
  const p = taskOf(view).requests.find((r) => !isTodo(r.question) && answeringJobOf(r, view) === null && comesFirst(r, view) === null && typeof view.data?.parkedChecks?.[r.jobId]?.refusal !== "string") ?? null;
  if (p === null) return html``;
  const others = JOURNEY_OTHERS[p.reason === "awaiting-approval" ? "approval" : p.question?.mode === "fresh" ? "fresh" : "asked"] ?? {};
  // Issue #1566: a set of questions goes one way in either mode: a council may look at it, and no rule drafts for it.
  const set = p.request?.questions !== undefined ? JOURNEY_OTHERS.set : {};
  const paused = waitsPaused(p, view) ? JOURNEY_OTHERS.paused : {};
  const folder = p.kind === "local" ? JOURNEY_OTHERS.folder : {};
  const rows = isProtectedChange(p) ? CHANGE_JOURNEY : ANSWER_JOURNEY.map((row, i) => paused[i] ?? folder[i] ?? set[i] ?? others[i] ?? row);
  return wfCard(isProtectedChange(p) ? TASK_PAGE_WORDS.changeTitle : TASK_PAGE_WORDS.journeyTitle, TASK_PAGE_WORDS.journeySub, html`<ol class="chs chs--plain">${rows.map(([glyph, ...own]) => [glyph, ...(operatorOf(view) || own.length === 3 ? own : own.slice(3))]).map(([glyph, title, text, who]) => html`<li class="ch">${ui.icon(glyph, { size: "sm" })}<b>${title}</b><small>${text}</small><span>${who}</span></li>`)}</ol>`);
}
