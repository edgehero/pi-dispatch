/**
 * Tasks (issue #1357, the WorkBoard card): every task pi works on across the projects, by where it stands, as a board of
 * the six lanes or as a list, with one task open beside it (`?open=<item>`, so it opens with no script).
 *
 * WHERE EACH PART COMES FROM. The lanes and the cards in them are the snapshot's (`task-board.mjs`, over the lanes read);
 * a running task's progress, a waiting one's reason and a question's words are the same snapshot's rows, found by the run
 * ids a card names, so the board says of them what Home, System and the run page say. Needs you's cards are the Needs you
 * item (`needs-you.mjs`) at lane size. Nothing here decides a lane.
 *
 * WHAT A ROLE SEES (the card's `p-wb-viewer`). An operator reads the titles, what pi says of its step, a request's words
 * and the controls. A viewer, and an agent's page, get the same lanes and counts and on each card the project, the
 * reference, pi-dispatch's own facts, its time and its numbers: no title, no words of pi's or a request's, no check names
 * and no buttons. Titles are text a stranger wrote: the load hands them to an operator's page alone (`workTitles`), they
 * are read here in one place (`titleOf`), and `html` escapes them as it escapes every value.
 *
 * MERGING IS A LINK TO THE FORGE, never a call of pi-dispatch's (`CONST-MERGE-NEVER-AUTOMATIC`).
 */
import { explainReason } from "@edgehero/pi-dispatch/reason-catalog";
import { isTodo } from "@edgehero/pi-dispatch/question-todo";
import { SETUP_RERUN_REASONS, WORK_LANES } from "@edgehero/pi-dispatch/work-lanes";
import { ITEM_CLOSE_SKEW_MS } from "@edgehero/pi-dispatch/item-closed";
import { MERGE_GATE_REASON_WORDS } from "../../merge-gate-view.mjs";
import { forgeLinkOf, noStepLine } from "../../read-model.mjs";
import { localShort } from "@edgehero/pi-dispatch/local-item";
import { STOP_FOLLOWING_DOES, followUpAsksEnd, followUpDoingText, followUpEndLeft, followUpFactText, followUpLeftText, followUpMachineText, followUpProblemText, followUpSpentText, followUpStartsText, followUpStoppedText, followUpTryText, followUpWaitText, followUpWhyText, followUpWhyYouText, isAsked, isFollowUpJobId, meanwhileText } from "../../follow-up-words.mjs";
import { listed, FORGE_LABELS, shortRef, wholeRef } from "../../words.mjs";
import { STEP_STATE_WORDS, stepStates, stepsFileText } from "../../skill-steps-words.mjs";
import { startedAgain, workAskedWord, workEndedWord, workItemOfRun, workSpentTail } from "../../work-view.mjs";
import { html } from "../html.mjs";
import { hrefOf } from "../addresses.mjs";
import * as ui from "../kit.mjs";
import { findingsCount, foundCount, keptFindings, rejectionShort, reviewOfAutomation } from "../review-part.mjs";
import { END_WORDS } from "../task-end-part.mjs";
import { NEED_FLAGGED, NEED_GROUPS, NEED_WHY, groupedWordOf, itemMark, itemWordOf, needItemHtml, onItsTask, recordAnswered, taskHoldId, wholeWithin } from "../needs-you.mjs";
import { folderEnded, folderFacts, folderNeed, folderSaid } from "./folder-task.mjs";
import { comesFirst } from "../pause-part.mjs";
import { TODO_WORDS, todoDayText, todoHoldText, todoListText, todoPlace, todoReleaseForm, todoReportedText, todoReturnedHtml, todoStory, todoWordsOf } from "../todo-part.mjs";
import { answeredHtml, answeringJobOf } from "./request.mjs";
import { COUNCIL_LANE_WORDS, TASK_LANE_ALL, asksNobodyNow, boardOf, cardAsks, cardOf, cardQuestions, raisedKindOf, requestsOf, residentQuestionIdOf, shortBoardOf, withCouncilText } from "../task-board.mjs";
import { SEARCH_MAX, projectsNamed, runsTake, taskMatcher } from "../search.mjs";
import { explainWait, partsHtml, waitActionsOf, waitContextOf, waitMoreHtml } from "../wait-words.mjs";
import { creditSaidHtml } from "./plan-credit-parts.mjs";
import { RUN_ID_RE, ageText, canAct, count, hostRowOf, moneyHtml, plural, snapshotMissingText, clockHtml, dayText, timeHtml, withCreditHtml } from "./common.mjs";
import { HOME_LANES } from "./home.mjs";
import { draftPart } from "./answerer.mjs";
import { providerPlanOrKey } from "../../pool-cost-words.mjs";
import { TASK_OPEN_ANCHOR, hrefTo, needsCountOf, needsItemsOf, needsOf, needsUnreadText, projectSlot, projectsByJob, slotsOf } from "./overview.mjs";
import { requestFacts, requestWays } from "./parked.mjs";
import { sectionTabs } from "./section-tabs.mjs";
import { SET_GATE_REASONS, setOfItem, setsOnBoard } from "../../work-set-view.mjs";
import { SET_WORDS, setName, setParts, setRepos, setSay, setSpent } from "../set-part.mjs";
import { councilCameText, councilHref, councilViewerText, saidNoText, standsText } from "../council-part.mjs";

/** The page's own words, the WorkBoard card's, exported for the ledger and the tests. */
export const TASK_WORDS = Object.freeze({
  views: "Views",
  board: "Board",
  list: "List",
  timeline: "Timeline",
  all: "All",
  everyone: "Everyone",
  pi: "pi",
  people: "People",
  hints: Object.freeze({ line: "Started, waiting its turn", work: "pi is on it", you: "Tasks waiting for a person", review: "A pull request is open", merge: "Checks passed and approved", done: "Merged or closed today" }),
  hintsOwn: Object.freeze({ review: "A change waits for a person", done: "Applied or dropped today" }),
  hintsBoth: Object.freeze({ review: "A pull request is open, or a change waits", done: "Merged, applied or closed today" }),
  partial: "Part of the work could not be read, so a lane may hold more. The next refresh tries again.",
  unread: "The tasks could not be read, so where each one stands is not known. The next refresh tries again.",
  titlesUnread: "The titles could not be read, so each task shows its reference. The next refresh tries again.",
  // Without the projects file no task is any project's.
  projectsUnread: "The projects file could not be read, or does not load, so which tasks are this project's is not known. Doctor says why.",
  recordUnread: "This task's record could not be read, so its story and what it cost may be missing here. The next refresh tries again.",
  emptyTitle: "No task is in flight",
  emptyText: "Put a trigger's label on an issue, or comment its phrase, and the task shows here.",
  filteredTitle: "No task here",
  filteredText: "No task in flight matches this filter.",
  // Issue #1449: the search in the filter row. What it says of a search that found nothing is the same for whatever was typed, so
  // that a page which never looks at a title does not hint that one has the words.
  search: "Search tasks",
  searchBy: "Number or title",
  searchByNumber: "Task number",
  searchedTitle: "No task found",
  searchedText: "No task on the board has this number, or these words in its title.",
  searchedNumber: "This search looks at task numbers alone, and found none on the board.",
  // Beside a filter the board may hold one that the filter leaves out.
  searchedTextIn: "No task that matches this filter has this number, or these words in its title.",
  searchedNumberIn: "This search looks at task numbers alone, and found none that matches this filter.",
  searchTitlesUnread: "The titles could not be read, so this search looked at the numbers alone. The next refresh tries again.",
  showEvery: "Show every task",
  startNote: Object.freeze({ date: "skips the date, not the limits", check: "skips the check, not the limits" }),
  mergeNote: "merging is yours, on the forge",
  gateNote: "its merge gate merges it when its wait ends",
  asksUnread: "What it asks could not be read. The next refresh tries again.",
  answering: "Its answer is being worked on. The task moves in a moment.",
  withCouncil: COUNCIL_LANE_WORDS,
  settled: "Settled by the council",
  asksNoMore: "It waits for no answer any more. The task moves in a moment.",
  previewFirst: "Each opens a preview first.",
  // Issue #1309: the two acts on a task whose follow-ups stopped, and taking the second back (the WorkNeedsYou and WorkTask cards).
  stopFollowing: "Stop following",
  followAgain: "Follow it again",
  askedAgain: "Goes back to pi once more, as a person asked, in a few minutes",
  // Issue #1568: how a person ended the task, until a look did its part, and once it did.
  askedLast: "Goes back to pi for its last round in a few minutes",
  closing: "pi-dispatch closes its pull request and its issue in a few minutes",
  asItIs: "to merge as it is",
  message: "Message pi",
  cancel: "Cancel",
  doing: "What pi is doing",
  story: "Story",
  hood: "Under the hood",
  hoodSub: "run, machine, model",
  limitNote: " a run; what it spent shows when the run ends",
});

/** How many lines of a task's story the side panel tells, the newest. */
export const TASK_STORY_MAX = 8;

const operatorOf = (view) => view?.role === "operator";
const cap = (text) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
const lowFirst = (text) => `${text.charAt(0).toLowerCase()}${text.slice(1)}`;
const at = (v) => (Number.isSafeInteger(v) ? v : null);

/** Whether an instant is on the page clock's own day (UTC). */
const sameDay = (ms, now) => Number.isFinite(now) && new Date(ms).toISOString().slice(0, 10) === new Date(now).toISOString().slice(0, 10);


/** An item's parts: `github:acme/web#12` as its forge, repository, separator and number. */
export function itemParts(item) {
  const m = /^([a-z]+):(.+)([#!])([0-9]+)$/.exec(String(item));
  return m === null ? null : { kind: m[1], repo: m[2], sep: m[3], number: Number(m[4]) };
}

/**
 * Where a card's task opens: beside the board, whose panel is named so that a phone goes to it, or on the task's own page. Null in a
 * console without a Tasks page, whose Needs you draws the reference as text.
 */
const openHref = (view, item) => {
  const at = tasksHref(view, { open: item });
  return at === null || at.startsWith(`${hrefOf("tasks")}/`) ? at : `${at}#${TASK_OPEN_ANCHOR}`;
};
/** Issue #1470: the same task with its To do's form open at what a person pressed (`TODO_DO`). */
const todoHref = (view, item, question, what) => todoPlace((over) => tasksHref(view, { open: item, do: null, ...over }), question.id, what);

/** This page's address with `over` put over the query it was asked with; a null leaves a parameter out. */
function tasksHref(view, over = {}) {
  // Issue #1359: a board drawn on another page (an automation's Tasks tab) says where its own links go.
  if (typeof view?.boardHref === "function") return view.boardHref(over);
  const q = view?.query ?? {};
  return hrefTo(view, "tasks", { view: q.view ?? null, project: q.project ?? null, who: q.who ?? null, q: q.q ?? null, all: q.all ?? null, open: q.open ?? null, ...over });
}

/**
 * A task's title, or null. The one place a title is taken from the page's data, and only for an operator: the load reads
 * none for anyone else, and a load several tabs share still hands a viewer's none of it.
 */
export function titleOf(view, item) {
  if (!operatorOf(view)) return null;
  const titles = view.data?.workTitles?.titles;
  return titles !== null && typeof titles === "object" && Object.hasOwn(titles, item) && typeof titles[item] === "string" ? titles[item] : null;
}

/** Who opened a task, by the rule its title has (the same key and the same read), or null. */
export function openedByOf(view, item) {
  if (!operatorOf(view)) return null;
  const openers = view.data?.workTitles?.openedBy;
  return openers !== null && typeof openers === "object" && Object.hasOwn(openers, item) && typeof openers[item] === "string" ? openers[item] : null;
}

/** A project's tag in its colour (`projectSlot`). */
export function ptagOf(project, s) {
  if (typeof project !== "string") return null;
  const slot = projectSlot(project, s);
  return html`<span class="wf-ptag${slot === null ? "" : ` wf-ptag--${slot}`}">${project}</span>`;
}

/** The blank mark of a card nothing is asked of, the check of one that is ready, the triangle of one that needs a fix. */
export const NO_MARK = ui.mark();
export const READY_MARK = ui.mark("ready");
export const FIX_MARK = ui.mark("fix");

// ---- a task's pull request and checks ------------------------------------------------------------------------------------

/** What a forge writes before a pull request's number. */
const pullSepOf = (kind) => (kind === "gitlab" || kind === "azure" ? "!" : "#");

/** The item of pull request `n` in the repository of `item`, as a run on it names it. */
const pullItemOf = (item, n) => { const at = itemParts(item); return at === null ? null : `${at.kind}:${at.repo}${pullSepOf(at.kind)}${n}`; };

/** A card's pull request: its number as its forge writes it, and its page there where this deployment knows the forge. */
export function pullRequestOf(card, view) {
  const item = itemParts(card.item);
  const n = card.pr?.number ?? (card.type === "pull_request" ? item?.number : null);
  if (item === null || !Number.isSafeInteger(n)) return null;
  const sep = pullSepOf(item.kind);
  return { label: `${item.kind === "gitlab" ? "MR" : "PR"} ${sep}${n}`, href: forgeLinkOf({ kind: item.kind, target: `${item.repo}${sep}${n}` }, view.data?.env ?? view.env ?? {}), forge: FORGE_LABELS[item.kind] };
}

/** The checks in words: "9 of 9 checks passed", "checks running, 4 of 9 done"; the word alone where no count is known. */
export function checksWords(checks) {
  if (checks === null || typeof checks !== "object") return null;
  const counted = [checks.passed, checks.failed, checks.pending].every(Number.isSafeInteger);
  const of = counted ? checks.passed + checks.failed + checks.pending : 0;
  if (checks.state === "passed") return of > 0 ? `${count(checks.passed)} of ${count(of)} checks passed` : "checks passed";
  if (checks.state === "pending") return of > 0 ? `checks running, ${count(checks.passed + checks.failed)} of ${count(of)} done` : "checks running";
  if (checks.state === "failed") return of > 0 ? `${count(checks.failed)} of ${count(of)} checks failed` : "a check failed";
  if (checks.state === "none") return "no checks";
  return checks.state === "unreadable" ? "its checks are not known" : null;
}

/** The review in words; a forge whose reviews are not read yet says so, never "none". */
export function reviewWords(card) {
  if (card.pr === null) return null;
  if (card.measured === false || card.review === "unknown") return "its review is not known";
  return { approved: "approved", "changes-requested": "changes requested", none: "waits for a review" }[card.review] ?? null;
}

// ---- a second agent's review (issue #1310, `p-wb-review`) ----------------------------------------------------------------------

/**
 * The newest review verdict on a card's pull request as it stands, from its lane facts: one given for that pull request since its head
 * last moved. Null for none, or one of an earlier head.
 */
export function currentVerdict(card) {
  const v = card?.verdict;
  if (v === null || typeof v !== "object" || !Number.isSafeInteger(card?.pr?.number) || (v.pr !== null && v.pr !== card.pr.number)) return null;
  return Number.isSafeInteger(card.pr.movedAt) && Number.isSafeInteger(v.at) && v.at < card.pr.movedAt ? null : v;
}

/** The row of the automation a task's last run was, or null for none or not known. */
export function automationRowFor(card, view) {
  const index = card?.last?.triggerIndex;
  if (!Number.isSafeInteger(index)) return null;
  return (Array.isArray(view.data?.snapshot?.triggers?.triggers) ? view.data.snapshot.triggers.triggers : []).find((t) => t?.index === index) ?? null;
}

/** The review its automation has, its grant's or its own, from the row of the task's last run; null for none or not known. */
export const reviewSetFor = (card, view) => reviewOfAutomation(automationRowFor(card, view));

/** What a rejection left a task with that no lane says (issue #1573), clauses for every role. Empty where its lane or a follow-up says it. */
export const rejectionSaid = (card, view) => rejectionShort(currentVerdict(card), card.followUp, automationRowFor(card, view));

/**
 * What a card's review found, folded, as the WorkBoard card draws it: an operator's alone, a key and one line each, from the board's
 * read of the findings (`boardFindings`). Null where it found nothing, for a viewer, or where nothing could be read of it.
 */
export function reviewFold(card, view, { title, open = false }) {
  const v = card?.verdict;
  if (!operatorOf(view) || !(v?.count > 0 || v?.yours > 0)) return null;
  const read = view.data?.boardFindings;
  const reviews = read?.byItem?.[card.item] ?? [];
  const kept = [...reviews].reverse().find((r) => r.head === v.head) ?? null;
  const body = kept !== null ? keptFindings(kept) : html`<p class="wf-sys__l">${read?.unread === true ? "What it found could not be read now." : "What it found is no longer kept."}</p>`;
  return html`<details class="wf-fold"${open ? html` open` : null}><summary>${ui.icon("chev-r", { size: "sm" })}<b>${title}</b><span>${foundCount(v)}</span></summary><div class="wf-fold__b">${body}</div></details>`;
}

/** Where a task's open pull request stands, as a card says it: an operator's names the pull request first. */
function reviewLine(card, view) {
  const pr = pullRequestOf(card, view);
  const checks = checksWords(card.checks);
  const people = card.pr?.ours === false ? "a person's" : null;
  // Issue #1310: a second agent's review comes once the checks passed; one from an older job image names no finding.
  const v = currentVerdict(card);
  const second = v === null
    ? card.checks?.state === "passed" && card.pr?.draft !== true && card.pr?.ours === true && reviewSetFor(card, view) !== null ? "its review is next" : null
    : v.verdict === "reject" && v.count === null ? "the reviewer rejected it and named no finding: its job image is from before them" : null;
  const rejected = rejectionSaid(card, view);
  const said = rejected.length > 0 && card.review === "none" ? [checks, ...rejected] : card.pr?.draft === true ? ["a draft", checks] : card.checks?.state === "pending" ? [checks] : [checks, second === null ? reviewWords(card) : null, second];
  const words = [people, ...said].filter((w) => w !== null && w !== undefined);
  if (words.length === 0) words.push("not looked at yet");
  return operatorOf(view) ? [...(pr === null ? [] : [pr.label]), ...words].join(" · ") : words.join(", ");
}

/** Why a task is ready: approved and its checks, or its merge gate's word. */
function readyLine(card, view) {
  const pr = pullRequestOf(card, view);
  const gate = card.gate?.outcome === "waiting" ? "its merge gate waits to merge it" : card.gate?.outcome === "would-merge" ? "its merge gate would merge it" : null;
  // Issue #1568: what a person chose stands first, for what is still wrong with it is what they chose it over.
  const chosen = card.followUp?.word === "stopped" && card.followUp.end?.choice === "merge" ? TASK_WORDS.asItIs : null;
  const words = [chosen, card.review === "approved" ? "approved" : null, gate, checksWords(card.checks)].filter((w) => w !== null);
  return operatorOf(view) ? [...(pr === null ? [] : [pr.label]), ...words].join(" · ") : words.join(", ");
}

/** The step of one job's page a merge is on: a link to the forge, an operator's; a gate that will merge it says so. */
export function mergeActs(card, view, solid = true) {
  const pr = operatorOf(view) ? pullRequestOf(card, view) : null;
  if (pr === null || pr.href === null) return null;
  const gated = card.gate?.mode === "merge" && card.gate.outcome === "waiting";
  // The button's words are the act's (the card), and its address is the forge's own page: pi-dispatch merges nothing here.
  const label = html`${ui.icon("pr", { size: "sm" })}${gated ? "Open" : "Merge"} on ${pr.forge}`;
  return html`<div class="tk__acts">${ui.outLink({ href: pr.href, label, btn: gated || !solid ? ["sm"] : ["sm", "primary"] })}<span class="tk__note">${gated ? TASK_WORDS.gateNote : TASK_WORDS.mergeNote}</span></div>`;
}

// ---- what a running task does now ------------------------------------------------------------------------------------------

/** The running rows of the snapshot by job id, and the waiting ones. */
export const activeRow = (view, id) => (Array.isArray(view.data?.snapshot?.active) ? view.data.snapshot.active : []).find((r) => r?.jobId === id) ?? null;
export const waitingRow = (view, id) => (Array.isArray(view.data?.snapshot?.waiting?.rows) ? view.data.snapshot.waiting.rows : []).find((r) => r?.jobId === id) ?? null;

/** A job's progress: the whole snapshot this page's load read for it, else the numbers every row carries. */
export const progressOf = (view, id) => view.data?.taskProgress?.[id] ?? activeRow(view, id)?.progress ?? null;

/**
 * Which step a run is on: `{ word, at, of, name, note, list }`, or null. A run whose skill declares its steps says those
 * (`skillSteps`, the file's own names, which every role reads); any other says the phases pi named, whose names are pi's
 * words and an operator's alone, so a viewer's has no `name` and no `list`.
 */
export function taskStepOf(p, operator) {
  if (p === null || typeof p !== "object" || p.ended === true || p.absent === true) return null;
  const s = p.skillSteps;
  if (s?.reported === true && Array.isArray(s.steps) && s.steps.length > 0) {
    const now = Number.isSafeInteger(s.last) && s.last >= 0 && s.last < s.steps.length ? s.last : null;
    const states = stepStates(s, { running: true });
    const note = operator && now !== null ? (Array.isArray(p.stepNotes) ? p.stepNotes : []).find((n) => n?.step === now)?.note ?? null : null;
    return { word: "step", declared: s, at: now === null ? null : now + 1, of: s.steps.length, name: now === null ? null : s.steps[now].name, note, list: s.steps.map((step, i) => ({ name: step.name, state: states[i] })) };
  }
  const f = p.phase;
  if (!f || !Number.isSafeInteger(f.index) || f.index < 0) return null;
  const names = Array.isArray(p.phases) ? p.phases : [];
  const of = Math.max(Number.isSafeInteger(f.count) ? f.count : 0, names.length, f.index + 1);
  return { word: "phase", declared: null, at: f.index + 1, of, name: operator ? names[f.index] ?? null : null, note: null, list: operator && names.length > 0 ? Array.from({ length: of }, (_, i) => ({ name: names[i] ?? `Phase ${i + 1}`, state: i < f.index ? "done" : i === f.index ? "now" : "next" })) : null };
}

/** What pi does now, for an operator: its own note on the step, else on the run, else the step's name, else what runs. */
export function doingWords(p, step) {
  if (p === null || typeof p !== "object" || p.ended === true) return "Working";
  const tool = Array.isArray(p.running) ? p.running.at(-1)?.tool : p.running?.tool;
  const note = typeof p.note === "string" && p.note !== "" ? p.note : null;
  return step?.note ?? note ?? step?.name ?? (typeof tool === "string" && tool !== "" ? `${tool} running` : "Working");
}

/** `step 3 of 5`, and for a viewer the declared step's name after it. */
export const stepWords = (step) => (step.at === null ? `${count(step.of)} ${step.word}s, none reported yet` : `${step.word} ${count(step.at)} of ${count(step.of)}`);
/** "Step 3 of 5: Change the code" (#1355): the declared step's own name, for every role; a phase's name is pi's word. Null where none is known. */
export const stepLead = (step) => (step === null || step.at === null ? null : `${step.word === "step" ? "Step" : "Phase"} ${stepWords(step).replace(/^\S+ /, "")}${step.name === null ? "" : `: ${step.name}`}`);

/** The bar of a running card: how far through its steps the run is, or which of its rounds a follow-up is. */
function stepBar({ at, of, words }) {
  return html`<div class="tk__prog"><svg class="pbar tone-running" height="6" role="img" aria-label="${words}"><rect class="pbar__bed" width="100%" height="6" rx="3.0"/><rect class="pbar__fill" width="${(Math.min(1, at / of) * 100).toFixed(1)}%" height="6" rx="3.0"/></svg><small>${words}</small></div>`;
}

/** What went wrong with a card's pull request, for the follow-up words; the pull request named for an operator alone. */
const wrongOf = (card, view, f, checks = card.checks?.failed) => ({ cause: f?.cause ?? (card.mergeable === "conflict" ? "conflict" : "checks"), checks, findings: f?.findings ?? card.verdict?.count ?? null, pr: operatorOf(view) ? pullRequestOf(card, view)?.label ?? null : null });

/** The follow-up a running card's job is, `{ text, tries }`, or null: the card's words for it, and which round of how many. */
export function followUpOf(card, view) {
  const f = activeRow(view, card.jobs[0])?.followUp ?? null;
  return f === null ? null : { f, text: followUpDoingText(wrongOf(card, view, f, f.checks)), tries: followUpTryText(f) };
}

// ---- what a waiting task waits for -------------------------------------------------------------------------------------------

/** Queued with nothing recorded against it, or put back for a slot: a job that waits for a machine with room and nothing else. */
const plainSlot = (row) => typeof row.goneHost !== "string" && ((row.bucket === "slot" && row.why === null) || (row.why === "host-slot" && row.known === true));

/**
 * The To do a task waits for until its day (issue #1470), where no job of it is in line: `{ hold, question, text }`, the text with who
 * said so for an operator. From the card where its question was not read; null for every other task.
 */
export function heldOf(card, view) {
  const hold = card?.waits?.length === 0 ? card.holds?.[0] ?? null : null;
  if (hold === null) return null;
  const question = (Array.isArray(view.data?.snapshot?.parked) ? view.data.snapshot.parked : []).find((p) => p?.jobId === hold.jobId)?.question ?? null;
  const by = operatorOf(view) ? todoWordsOf(view, question?.id)?.hold?.by ?? null : null;
  return { hold, question, text: (question === null ? null : todoHoldText(question, view.now, by)) ?? `${hold.kind === "ordered" ? "Ordered: it asks" : "It asks"} again on ${todoDayText(hold.until)}` };
}

/** The To do whose report the first job in line of a task carries (issue #1470), or null. Withdraw takes that job back; a Cancel of it would end the To do. */
const reportedOf = (card, view) => (Array.isArray(view.data?.snapshot?.parked) ? view.data.snapshot.parked : []).find((p) => isTodo(p?.question) && recordAnswered(p) && p.answering === card?.waits?.[0]) ?? null;

/** What stands under such a card (the WorkNeedsYou card's): that its follow-ups wait too, and for an operator the one way on sooner. */
function heldTail(card, view, { hold, question }) {
  const ordered = hold.kind === "ordered";
  const act = !canAct(view) || question === null || !/^[a-f0-9]{64}$/.test(question.id ?? "") ? null : ordered ? html`${ui.btn({ href: todoHref(view, card.item, question, "done"), kind: ["sm"], icon: "done", label: TODO_WORDS.early })}<span class="tk__note">opens Done</span>` : todoReleaseForm(question, null);
  return html`${card.item?.startsWith("local:") ? null : html`<p class="ny__s">${TODO_WORDS.followUps}</p>`}${act === null ? null : html`<div class="tk__acts">${act}</div>`}`;
}

/**
 * Why a task waits, in the words Home gives a job in line (`explainWait`'s phrase), with when it frees up where that is
 * known, the date of a dated one, the task a chained one starts after by its own reference where it is on the board, and
 * the card's own words for the plainest wait, a machine with room. The open task leads with the same line.
 */
export function waitLine(card, view) {
  const s = view.data?.snapshot;
  // Issue #1470: a To do a person ordered or put off, with no job in line: what it waits for is its day, whatever else is
  // wrong on the task, since the follow-ups wait for the same.
  const held = heldOf(card, view);
  if (held !== null) return { icon: held.hold.kind === "ordered" ? "hourglass" : "clock", text: held.text, held, row: null, ex: null };
  const row = waitingRow(view, card.waits[0]);
  // Issue #1470: the job a person's report of a To do waits in, which says that, and who sent it to an operator.
  const reported = reportedOf(card, view);
  if (reported !== null) return { icon: "hourglass", text: todoReportedText(operatorOf(view) ? reported.answeringBy ?? null : null), row: null, ex: null };
  // A red pull request whose follow-up waits (#1309 part 3): what it goes back for, and what it waits for, with no job yet
  // or with one in line. Any other job in line says its own wait, the follow-up behind it.
  const back = card.followUp?.word === "held" && (card.waits.length === 0 || isFollowUpJobId(card.waits[0])) ? card.followUp : null;
  if (back !== null) {
    const ex = row === null ? null : explainWait(row, waitContextOf(s, view.role, view.now, view.data?.loginText));
    // What held it may be over since it was written down: no job of this task runs (it would be in Working), and the
    // queue says itself whether it is paused.
    const resumed = back.why === "paused" && s.queue?.pausedState === false && s.queue.pausedPartial !== true;
    // Issue #1321: a machine that is gone is what it waits for, a job in its queue or none.
    const until = followUpMachineText(back) ?? (row === null ? (resumed ? "in a few minutes" : null) : plainSlot(row) ? "once a machine is free" : row.why === "item-busy" ? "in a moment" : null);
    return { icon: "rerun", text: followUpWaitText(wrongOf(card, view, back), back.why, until), tries: followUpTryText(back), row, ex };
  }
  if (row === null && isAsked(card.followUp)) return { icon: "rerun", text: card.followUp.end ? TASK_WORDS.askedLast : TASK_WORDS.askedAgain, row: null, ex: null };
  if (row === null && card.followUp?.end?.choice === "close") return { icon: "hourglass", text: TASK_WORDS.closing, row: null, ex: null };
  if (row === null) return { icon: "hourglass", text: "In line", row: null, ex: null };
  const ex = explainWait(row, waitContextOf(s, view.role, view.now, view.data?.loginText));
  // Issue #1361: whatever it waited on, only a machine that is gone takes it.
  if (typeof row.goneHost === "string") return { icon: "hourglass", text: cap(ex.short), row, ex };
  const due = at(row.untilAt) ?? at(row.dueAt);
  if (row.why === "deferred-start" && row.known === true && due !== null) return { icon: "clock", text: html`Dated: starts ${sameDay(due, view.now) ? "at " : ""}${clockHtml(due, view.now)}`, row, ex };
  if (row.why === "chained" && row.known === true && typeof row.holder === "string") {
    const before = WORK_LANES.flatMap((lane) => s.work?.cards?.[lane] ?? []).find((c) => [...c.jobs, ...c.asks, ...c.waits].includes(row.holder) && c.item !== card.item) ?? null;
    return { icon: "chain", text: before === null ? html`Starts after <span class="code">${row.holder}</span>` : `Starts after ${shortRef(before.item)}${before.lane === "you" ? `, which ${operatorOf(view) ? "needs you" : "waits for a person"}` : ""}`, row, ex };
  }
  if (plainSlot(row)) return { icon: "hourglass", text: "Waits for a free machine", row, ex };
  // Nobody wrote down why: said as that, and as where the task is.
  if (row.why === null && row.bucket === "none") return { icon: "hourglass", text: "In line, no reason recorded", row, ex };
  const free = ex.freeAt !== null && ["check", "retry", "pause"].includes(row.bucket) ? html` until ${clockHtml(ex.freeAt, view.now)}` : null;
  // A sign-in or a credit that only a person puts right is waited for until a day, which the worker wrote down.
  const ends = ex.needsPerson && Number.isSafeInteger(row.giveUpAt) ? `If nobody does that, it ends on ${dayText(row.giveUpAt, view.now)}.` : null;
  // Issue #1605: which login it waits for, and under that why the credit its plan includes did not help (#1606).
  return { icon: { check: "clock", retry: "rerun", pause: "pause", paused: "pause", run: "chain" }[row.bucket] ?? "hourglass", text: html`${ex.login === undefined ? cap(ex.short) : partsHtml(ex.login)}${free}`, credit: ex.credit === undefined && ends === null ? null : html`${ex.credit === undefined ? null : creditSaidHtml(ex.credit, view.now)}${ex.credit !== undefined && ends !== null ? " " : null}${ends}`, row, ex };
}

/** A waiting task's own control: Start now where a person may skip what it waits on, else the page that changes it. */
export function waitActs(wait, view) {
  if (!canAct(view) || wait.row === null) return null;
  const lever = waitActionsOf(wait.row).find((a) => a.action === "start-now");
  if (lever) return html`<div class="tk__acts">${ui.actForm({ action: lever.action, hidden: lever.fields, label: lever.label, kind: ["sm"], icon: "play" })}<span class="tk__note">${TASK_WORDS.startNote[wait.row.why === "deferred-start" ? "date" : "check"]}</span></div>`;
  // A wait only a person can clear (#1298): its first lever is the page where it is cleared.
  const page = wait.ex?.needsPerson ? wait.ex.levers.find((l) => l.kind === "page") : null;
  const href = page ? hrefTo(view, page.page, page.query ?? null) : null;
  return href === null ? null : html`<div class="tk__acts">${ui.btn({ href: page.anchor ? `${href}#${page.anchor}` : href, kind: ["sm"], icon: "chev-r", label: page.label })}</div>`;
}

// ---- one card -------------------------------------------------------------------------------------------------------------------

/** How long the card has been in its lane, as the card says it: "14m", "4m in line", "scheduled" for a dated one. */
export function laneTime(card, view, wait = card.lane === "line" ? waitLine(card, view) : null) {
  if (wait?.row?.why === "deferred-start") return "scheduled";
  const since = at(card.since);
  if (since === null || !Number.isFinite(view.now) || view.now < since) return null;
  return `${ageText(view.now - since)}${card.lane === "line" ? " in line" : ""}`;
}

/** The last drawn run's model and plan or key (`gemini-3.5-flash-lite on Google AI Ultra`), or null. */
function cardModelWhere(card) {
  const last = card?.last;
  if (!last || typeof last.model !== "string" || last.model === "") return null;
  const where = last.creditMicros > 0 ? "its plan's included credit" : providerPlanOrKey(last.provider, { subscription: last.notional === true });
  return where ? `${last.model} on ${where}` : last.model;
}

/** What the card's work cost so far, with the drawn model and its plan or key when known (issue #1457). */
export const spentHtml = (card) => {
  const where = cardModelWhere(card);
  const paid = (Number.isSafeInteger(card?.spentMicros) && card.spentMicros > 0) || card?.creditMicros > 0;
  const amount = paid ? withCreditHtml(card.spentMicros, card.creditMicros) : null;
  if (paid) return where ? html`${amount} (${where})` : amount;
  if (where !== null && card?.last?.notional === true) return html`${where}`;
  return null;
};
const metaHtml = (parts) => {
  const said = parts.filter((p) => p !== null && p !== undefined);
  return said.length === 0 ? null : html`<div class="tk__meta">${said.map((p) => html`<span>${p}</span>`)}</div>`;
};

/** How and when a task ended, "merged 4h ago"; `first` where it begins its line. */
export function endedHtml(card, view, first = false) {
  const word = folderEnded(card) ?? (card.pr?.state === "merged" ? "merged" : "closed");
  const ended = at(card.folder?.back?.at) ?? at(card.pr?.closedAt) ?? at(card.closedAt) ?? at(card.since);
  return html`${first ? cap(word) : word}${ended === null ? null : html` ${timeHtml(ended, view.now)}`}`;
}

/**
 * What a card says now: `{ icon, tone, text, mark, acts, prog, meta }`, by its lane. `solid` lets its one act be the solid
 * button a card of its own may have; the list, one card of many rows, has none.
 */
export function sayOf(card, view, { solid = true } = {}) {
  const operator = operatorOf(view);
  const tone = HOME_LANES[card.lane].tone;
  if (card.lane === "line") {
    const wait = folderSaid(card) ?? waitLine(card, view);
    if (wait.held) return { icon: wait.icon, tone, text: wait.text, mark: NO_MARK, acts: null, tail: heldTail(card, view, wait.held), meta: [TODO_WORDS.noSlot, wait.held.question?.todo?.steps > 0 ? `steps ${wait.held.question.todo.ticked} of ${wait.held.question.todo.steps}` : null, spentHtml(card)] };
    return { icon: wait.icon, tone, text: wait.text, mark: wait.ex?.needsPerson ? FIX_MARK : NO_MARK, acts: waitActs(wait, view), under: wait.tries ?? wait.credit ?? null, meta: [wait.tries ?? wait.credit ?? null, laneTime(card, view, wait), spentHtml(card)] };
  }
  if (card.lane === "work") {
    const id = card.jobs[0];
    const p = progressOf(view, id);
    const step = taskStepOf(p, operator);
    const limit = view.data?.activeHolds?.[id];
    const back = followUpOf(card, view);
    // Issue #1310: a review's findings sent back say so; a viewer reads the word and how many, never a key or a line.
    const reviewed = back?.f?.cause === "review";
    const text = back !== null ? (operator ? back.text : reviewed ? `the reviewer rejected it: ${findingsCount(back.f.findings ?? card.verdict?.count ?? null) ?? "its findings"}; ${back.tries}` : `${back.text}, ${back.tries}`) : operator ? doingWords(p, step) : step === null ? "Working" : `${stepWords(step)}${step.declared !== null && step.name !== null ? `: ${step.name}` : ""}`;
    // What it spent shows once the run ends (the owner's decision of 11 Dec): a running task shows its limit.
    const bar = !operator ? null : back !== null ? { at: back.f.try, of: back.f.of, words: back.tries } : step?.at ? { at: step.at, of: step.of, words: stepWords(step) } : null;
    // Issue #1634: no step for an hour, and what keeps it going: under the step on its card, its row and in its panel.
    const idle = noStepLine(p, view.now);
    const under = bar === null || idle === null ? bar?.words ?? idle : `${bar.words}. ${idle}`;
    const prog = bar === null && idle === null ? null : html`${bar === null ? null : stepBar(bar)}${idle === null ? null : html`<p class="wf-sys__l">${idle}</p>`}`;
    const closed = closedWhileWorking(card);
    if (closed !== null) return { icon: "attention", tone: "attention", text: `${closed}${operator ? ": the attempt runs on unless you cancel it" : ""}`, mark: NO_MARK, under, prog, meta: [laneTime(card, view), Number.isSafeInteger(limit) ? html`limit ${moneyHtml(limit)}` : null] };
    return { icon: "running", tone, text, mark: NO_MARK, under, prog, fold: reviewed ? reviewFold(card, view, { title: "The reviewer rejected it", open: true }) : null, meta: [laneTime(card, view), Number.isSafeInteger(limit) ? html`limit ${moneyHtml(limit)}` : null] };
  }
  if (card.lane === "merge") return { icon: "done", tone, text: readyLine(card, view), mark: READY_MARK, fold: currentVerdict(card)?.verdict === "approve" ? reviewFold(card, view, { title: "The reviewer approved it" }) : null, acts: mergeActs(card, view, solid), meta: [laneTime(card, view), spentHtml(card)] };
  if (card.lane === "done") {
    return { icon: "done", tone, text: endedHtml(card, view), mark: READY_MARK, meta: [spentHtml(card)] };
  }
  if (card.folder) return { ...folderSaid(card), tone, mark: card.folder.change?.undone || card.folder.change?.blocked ? FIX_MARK : NO_MARK, meta: [laneTime(card, view), spentHtml(card)] };
  const v = currentVerdict(card);
  return { icon: "pr", tone, text: reviewLine(card, view), mark: v?.verdict === "approve" ? READY_MARK : NO_MARK, fold: v?.verdict === "approve" ? reviewFold(card, view, { title: "The reviewer approved it" }) : null, meta: [laneTime(card, view), spentHtml(card)] };
}

/** A card's reference, which opens the task beside the board; where a title does that, the reference repeats it. */
function refLink(card, view) {
  const short = shortRef(card.item);
  return html`<a class="tk__ref" href="${openHref(view, card.item)}" title="${wholeRef(card.item)}">${short}</a>`;
}

/**
 * That a running task's issue, or the pull request it is, closed meanwhile (#1309 part 4), as the subject of a sentence, or
 * null: its run goes on, since only a person stops one. From the look's own facts, so it may come half an hour late.
 *
 * Issue #1514: a job asked for after the close was asked for the closed item, such as the deploy test labelled on a merged
 * pull request, so nothing closed while it worked. That is judged by when the running jobs were ASKED for (`runAsked`: a
 * queue time, which a retry keeps, or a recovery's base run's), never by when the current attempt began, which every retry
 * moves. The continuation of a run answered in the console, and a recovery with no base run's time, go on with work asked
 * for before, so they are always said; a close trigger's own job is never. A polled job's queue time is the poll's, up to
 * a cycle after its event, so a label added just before a close may read as asked after it.
 * The ask must be `ITEM_CLOSE_SKEW_MS` past the close (forge times are whole seconds, the queue time the receiver's clock), so
 * an ask right at the close is said. Where either time is unknown it is said too: a close mid-run must not be hidden, and a
 * needless note costs a glance. On GitLab and Azure a pull request's close time is the look's own, and an issue's state is
 * not read there, so the note may come a look late, or not at all for an issue.
 */
export function closedWhileWorking(card) {
  if (card?.lane !== "work") return null;
  const askedAfter = (closedAt) => {
    const asked = card.runAsked;
    if (asked === null || typeof asked !== "object" || asked.resumed === true) return false;
    if (asked.forClose === true) return true;
    return Number.isSafeInteger(closedAt) && Number.isSafeInteger(asked.at) && asked.at >= closedAt + ITEM_CLOSE_SKEW_MS;
  };
  if (card.type === "pull_request") return (card.pr?.state === "merged" || card.pr?.state === "closed") && !askedAfter(card.pr.closedAt) ? `Its pull request ${card.pr.state === "merged" ? "merged" : "closed"} while pi works` : null;
  return card.itemState === "closed" && !askedAfter(card.closedAt) ? "Its issue closed while pi works" : null;
}

/** One task's card, the WorkShell card's `tk`. */
function taskCard(card, view, say = sayOf(card, view)) {
  const s = view.data.snapshot;
  const title = titleOf(view, card.item);
  // `data-slot-here`: the card Start now's preview is for, marked while that stands above the lanes (`script.mjs` `openSlot`).
  return html`<article class="tk${view.query?.open === card.item ? " tk--open" : ""}"${say.acts || say.tail ? html` data-slot-here` : null}><div class="tk__top">${say.mark}${ptagOf(card.project, s)}${refLink(card, view)}</div>${title === null ? null : html`<b class="tk__t"><a href="${openHref(view, card.item)}">${title}</a></b>`}<p class="tk__say tone-${say.tone}">${ui.icon(say.icon, { size: "sm" })}<span>${say.text}</span></p>${say.prog ?? null}${say.fold ?? null}${say.acts ?? null}${metaHtml(say.meta)}${say.tail ?? null}</article>`;
}

// ---- Needs you ---------------------------------------------------------------------------------------------------------------------

/** What each thing pi-dispatch raises is called over the open task; an operator's and a viewer's, whom nothing is left to. */
export const RAISED_WORDS = Object.freeze({ "merge-left": Object.freeze(["A merge left to you", "A merge left to a person"]), "checks-failed": Object.freeze(["Its checks failed", "Its checks failed"]), conflict: Object.freeze(["It no longer merges", "It no longer merges"]), "follow-ups-stopped": Object.freeze(["Follow-ups stopped", "Follow-ups stopped"]), "task-end": Object.freeze(["How it ends", "How it ends"]), "task-ended": Object.freeze(["Yours to finish", "A person's to finish"]), setup: Object.freeze(["A setup problem", "A setup problem"]), "folder-ended": Object.freeze(["Its run is over", "Its run is over"]) });

/**
 * What a person does about a task whose follow-ups stopped (issue #1309): where its rounds ended, they say how it ends on its page
 * (issue #1568), and what its last round left they may close; where someone else pushed, nothing goes back until they take that back.
 */
export function followActs(card, view, solid) {
  if (!canAct(view)) return null;
  const act = (action, label, kind) => ui.actForm({ action, hidden: [["item", card.item]], label, kind, atOnce: action === "follow-up-stop" });
  if (card.followUp?.why === "person") return act("follow-up-resume", TASK_WORDS.followAgain, ["sm", "ghost"]);
  if (followUpAsksEnd(card.followUp)) return ui.btn({ href: `${hrefTo(view, "task", { item: card.item })}#p-wt-ask`, kind: solid ? ["sm", "primary"] : ["sm"], icon: "chev-r", label: END_WORDS.choose });
  if (followUpEndLeft(card.followUp)) return ui.actForm({ action: "task-end", hidden: [["item", card.item], ["choice", "close"]], label: END_WORDS.close, kind: ["sm"] });
  return act("follow-up-stop", TASK_WORDS.stopFollowing, ["sm", "ghost"]);
}

/**
 * Why an open pull request is in Needs you with nobody asked (`raisedKindOf`): its merge gate left it, pi went back as often as it
 * may (issue #1309), its checks failed, or it no longer merges.
 */
function pullRequestNeed(card, view, solid = true) {
  const operator = operatorOf(view);
  const pr = pullRequestOf(card, view);
  const kind = raisedKindOf(card);
  const stopped = kind === "follow-ups-stopped" || kind === "task-end";
  const on = operator && pr !== null ? ` on ${pr.label}` : "";
  const lead = kind === "merge-left" ? `Its merge gate left this merge to ${operator ? "you" : "a person"}.`
    : stopped ? followUpStoppedText(card.followUp, { pr: operator && pr !== null ? pr.label : null, findings: card.verdict?.count ?? null })
    : kind === "task-ended" ? followUpLeftText(card.followUp, { pr: operator && pr !== null ? pr.label : null, checks: card.checks?.failed ?? null, findings: card.verdict?.count ?? null, forge: pr?.forge ?? FORGE_LABELS[itemParts(card.item)?.kind] })
    : kind === "checks-failed" ? `${cap(checksWords(card.checks) ?? "a check failed")}${on}.` : `${operator && pr !== null ? pr.label : "Its pull request"} no longer merges cleanly.`;
  const link = operator && pr?.href ? ui.outLink({ href: pr.href, label: html`${ui.icon("pr", { size: "sm" })}${kind === "merge-left" ? "Merge" : "Open"} on ${pr.forge}`, btn: solid && !stopped ? ["sm", "primary"] : ["sm"] }) : null;
  const follow = stopped || kind === "task-ended" || card.followUp?.why === "person" ? followActs(card, view, solid) : null;
  // At most two controls a card (the WorkNeedsYou card): where a person says how it ends, the pull request is its task's link.
  const acts = follow === null ? link : kind === "task-end" ? follow : html`${link}${follow}`;
  // Where nothing goes back any more, what helps, and what the one button does.
  const todo = !canAct(view) ? null
    : kind === "task-end" ? html`<b>${END_WORDS.choose}</b>, once: a last round, a smaller change, a merge as it is, or a close`
    : kind === "task-ended" ? html`merge it on its forge, or <b>${END_WORDS.close}</b>`
    : kind === "follow-ups-stopped" ? html`finish it yourself; ${lowFirst(followUpStartsText(card.followUp))}. <b>${TASK_WORDS.stopFollowing}</b>: ${STOP_FOLLOWING_DOES}` : null;
  // Issue #1319: a part whose set held it back or stopped half way names the parts, from the same facts its board card stands on.
  const its = kind === "merge-left" && SET_GATE_REASONS.includes(card.gate.reason) ? setOfItem(view.data?.workSets ?? null, card.item) : null;
  const detail = its !== null ? `${setSay(its, { operator }).text}.` : kind === "merge-left" && Object.hasOwn(MERGE_GATE_REASON_WORDS, card.gate.reason ?? "") ? `${MERGE_GATE_REASON_WORDS[card.gate.reason]}.` : kind === "merge-left" ? null : stopped ? stoppedDetail(card, on) : kind === "task-ended" ? null : followUpWhyText(card.followUp);
  if (!stopped && kind !== "task-ended") return { kind, lead, detail, why: NEED_WHY[kind], todo, acts };
  const why = stopped ? followUpWhyYouText(card.followUp) : card.followUp.end?.refused !== undefined ? "a person ended this task with a close, and the forge refused it" : null;
  // Issue #1310: the same findings twice, folded under what stopped it, for an operator.
  const fold = card.followUp?.cause === "review" ? reviewFold(card, view, { title: card.followUp.why === "follow-up-repeat" && typeof card.followUp.machine !== "string" ? "What it found, twice" : kind === "task-ended" ? "What is left" : "What it found" }) : null;
  return { kind, lead, detail, why: why ?? NEED_WHY[kind], todo, acts, ...(fold !== null && { fold }), spent: followUpSpentText(card.followUp, card.spentMicros, card.creditMicros) };
}

/**
 * What is wrong with the pull request of a task whose follow-ups stopped, under what stopped them: its failed checks in numbers, and
 * a conflict as one, also where the checks passed, unless the line above says that it still does not merge.
 */
function stoppedDetail(card, on) {
  const red = card.checks?.state === "failed" ? `${cap(checksWords(card.checks) ?? followUpProblemText(card.followUp))}${on}` : null;
  const said = card.followUp.cause === "conflict" && ["follow-up-cap", "follow-up-repeat"].includes(card.followUp.why);
  const stuck = card.mergeable === "conflict" && !said;
  if (red === null && !stuck) return null;
  return red === null ? "It no longer merges cleanly." : `${red}${stuck ? ", and it no longer merges cleanly" : ""}.`;
}

/**
 * Why a task whose last run could not start is in Needs you (`laneOf`, the closed list `SETUP_REASONS`): the catalogue's
 * own sentence for its reason, its next step as What to do, and the run's page, which has the buttons for it and a re-run.
 */
function setupNeed(card, view, solid = true) {
  const said = explainReason(card.last.reason);
  const runId = RUN_ID_RE.test(card.last.runId ?? "") ? card.last.runId : null;
  const href = runId === null || !operatorOf(view) ? null : hrefTo(view, "run", { id: runId });
  // The lead says it was refused, so the sentence is what is left: why.
  const sentence = said.sentence.replace(/^(?:Refused|Stopped|Failed|Not run): /, "").replace(/(?: Not (?:run|retried)\.)+$/, "");
  return {
    kind: "setup", runId, says: ui.withCode(sentence), lead: card.last.outcome === "failed" ? "Its last run could not start: the setup, not the task." : "Its last run was refused for the setup, not for the task.", detail: ui.withCode(cap(sentence)), why: SETUP_RERUN_REASONS.includes(card.last.reason) ? NEED_WHY["setup-rerun"] : NEED_WHY.setup, todo: ui.withCode(said.next),
    acts: href === null ? null : ui.btn({ href, kind: solid ? ["sm", "primary"] : ["sm"], icon: "chev-r", label: "Open its run" }),
  };
}

/**
 * A task the board's Needs you lane holds that nobody asked about (`raisedCardsOf`), as the Needs you item Home, Needs you and the
 * badge count it as: what its card says, its title for an operator, and its task's page behind its reference.
 */
export function raisedNeedItem(card, view) {
  const kind = raisedKindOf(card);
  const setup = kind === "setup";
  const item = kind === "folder-ended" ? folderNeed(card, view, hrefTo(view, "task", { item: card.item }), false) : setup ? setupNeed(card, view, false) : pullRequestNeed(card, view, false);
  const open = openHref(view, card.item);
  return {
    ...item, raised: true, hold: [taskHoldId(card.item)], forge: itemParts(card.item)?.kind ?? null, target: card.item.slice(card.item.indexOf(":") + 1), runId: item.runId ?? null, project: card.project, at: at(card.since), ref: shortRef(card.item), refTitle: wholeRef(card.item), refHref: open, rowHref: open, act: item.acts, title: titleOf(view, card.item),
    say: setup ? html`${card.last.outcome === "failed" ? "Could not start" : "Refused"}: ${item.says}` : item.lead, saysMore: setup ? null : item.detail ?? null,
  };
}

/**
 * What a task in Needs you needs, `{ item }` (a Needs you item's facts) or `{ said }`. What a run asked comes first, as it
 * does in `laneOf`. A task put here by a question whose words are not among the snapshot's items is said as what it is: the
 * lanes are kept a while and the questions are not, so the answer may be on its way already, or the questions were not read.
 * Only a task nobody asked about is judged by its run and its pull request.
 */
export function needOf(card, view, items, solid = true) {
  // Issue #1461: an always-on automation's question asks on its item as a run's does, by its record's id.
  const asked = items.filter((it) => card.asks.includes(it.jobId) || (it.kind === "resident-question" && cardQuestions(card).includes(residentQuestionIdOf(it.request))));
  if (asked.length > 0) return { item: asked[0], runId: asked[0].jobId, more: asked.length - 1, additional: asked.slice(1) };
  if (cardAsks(card)) {
    const s = view.data.snapshot;
    const rows = (Array.isArray(s?.parked) ? s.parked : []).filter((p) => card.asks.includes(p?.jobId));
    const answered = rows.find((p) => typeof p.answering === "string") ?? null;
    if (answered !== null) return { said: isTodo(answered.question) ? todoReportedText(operatorOf(view) ? answered.answeringBy ?? null : null) : TASK_WORDS.answering };
    return { said: s?.parkedUnreachable ? TASK_WORDS.asksUnread : TASK_WORDS.asksNoMore };
  }
  const kind = raisedKindOf(card);
  const item = kind === "folder-ended" ? folderNeed(card, view, view.query?.item === card.item ? null : hrefTo(view, "task", { item: card.item }), solid) : kind === "setup" ? setupNeed(card, view, solid) : pullRequestNeed(card, view, solid);
  return { item, runId: item.runId ?? null, more: 0 };
}

/** What a task cost, under its Needs you card: nothing only where its record says nothing, and no word where none was read. */
const needSpent = (card) => {
  const where = cardModelWhere(card);
  const limit = Number.isSafeInteger(card.followUp?.limit) ? html` of ${moneyHtml(card.followUp.limit)}` : null;
  if (Number.isSafeInteger(card?.spentMicros) && card.spentMicros > 0) {
    // Issue #1606: a task's limit is of what is billed, so what a plan's included credit paid stands after it.
    return html`<span>${moneyHtml(card.spentMicros, { spent: true })}${limit} spent${card.creditMicros > 0 ? html`, and ${withCreditHtml(0, card.creditMicros)}` : null}${where ? ` (${where})` : ""}</span>`;
  }
  if (card.creditMicros > 0) return html`<span>${withCreditHtml(0, card.creditMicros)}${where ? ` (${where})` : ""}</span>`;
  if (where !== null && card?.last?.notional === true) return html`<span>${where}</span>`;
  return card.spentMicros === 0 ? html`<span>nothing spent</span>` : null;
};

/**
 * A task's card in Needs you: the Needs you item at lane size, under the task's own project, reference and title. One whose
 * request its project's council has now stays in its lane, since a person may still decide it, and says so in place of asking.
 */
function needCard(card, view, items) {
  const s = view.data.snapshot;
  const operator = operatorOf(view);
  const need = needOf(card, view, items);
  if (need.item?.withCouncil === true) return taskCard(card, view, { icon: "fleet", tone: "fleet", text: html`<b>${TASK_WORDS.withCouncil}</b> · ${standsText(need.item.council, view.now)}`, mark: NO_MARK, meta: [laneTime(card, view), spentHtml(card)] });
  if (need.said !== undefined) return taskCard(card, view, { icon: "hourglass", tone: HOME_LANES.you.tone, text: need.said, mark: NO_MARK, meta: [laneTime(card, view), spentHtml(card)] });
  const open = openHref(view, card.item);
  const spent = needSpent(card);
  const run = need.runId === null ? null : html`<span><span class="code">${need.runId}</span></span>`;
  // A second question can be a different decision, even on the same task. Link to it
  // directly without duplicating any answer forms. Keep the compact card bounded.
  const other = !operator || !need.more ? null : html`<span>${plural(need.more, "other request")}</span>${need.additional.slice(0, 4).map((it) => {
    const task = hrefTo(view, "task", { item: card.item });
    const href = it.wholeHref ?? (task && it.jobId && RUN_ID_RE.test(it.jobId) ? `${task}#ask-${it.jobId}` : task);
    const words = typeof it.lead === "string" ? [...it.lead.replace(/\s+/gu, " ").trim()] : [];
    const what = words.length ? `“${words.slice(0, 75).join("")}${words.length > 75 ? "…" : ""}”` : it.asker ?? it.jobId;
    const label = html`${it.ref} · ${itemWordOf(it)} · ${what}`;
    return html`<span>${href ? html`<a class="link" href="${href}">${label}</a>` : label}</span>`;
  })}${need.more > 4 ? html`<span><a class="link" href="${open}">All requests</a></span>` : null}`;
  const meta = operator && (spent !== null || run !== null || other !== null) ? html`${spent}${run}${other}` : null;
  const item = { ...need.item, todo: null, ...(need.item.todoOf ? { todoOf: { ...need.item.todoOf, href: (what) => todoHref(view, card.item, need.item.todoOf.question, what) } } : {}), project: card.project, slot: projectSlot(card.project, s), at: need.item.at ?? card.since, ref: need.item.linkedRef ? need.item.ref : shortRef(card.item), refTitle: need.item.linkedRef ? need.item.refTitle : wholeRef(card.item), refHref: open, refOut: false, beside: cardAsks(card) ? meanwhileText(card) : null, title: operator ? titleOf(view, card.item) ?? need.item.title ?? null : null, titleHref: open, meta };
  return needItemHtml(item, { size: "card", now: view.now, viewer: !operator, solid: true, open: view.query?.open === card.item });
}

/**
 * Whether a board of this query says what else needs a person, and so which of the reads behind that failed: the lanes with no filter. Not
 * the list, which draws tasks alone. The page's load asks it too (issue #1583), so that the pill is Not live where the line is and
 * nowhere else.
 */
export const saysBesideNeeds = (query) => query?.view !== "list" && !query?.project && !query?.who;

/**
 * Under the lane's tasks, what else waits for a person and is no task: each question of an automation that is always on that
 * names no item on the board (issue #1461: one that does is on its task's card), in its own words, with Answer and its page; then,
 * in one line, how many more things Needs you lists, and how many that makes in
 * all: the one number (`needsCountOf`) Home, the sidebar's badge and Needs you say. The lane's count is its tasks', so where the two
 * differ the line says the other. Where that number is a floor, the last line says why, for the badge beside Tasks too.
 */
function besideNeeds(view, items, board) {
  if (!saysBesideNeeds(view.query)) return null;
  const cards = WORK_LANES.flatMap((lane) => view.data.snapshot.work?.cards?.[lane] ?? []);
  const asking = new Set(cards.flatMap(cardQuestions));
  const residents = items.filter((it) => it.kind === "resident-question" && !asking.has(residentQuestionIdOf(it.request)));
  // Issue #1359 (#1462): a workflow that stopped for a person is no task, so it stands here, the one item its page and Home draw.
  const stopped = items.filter((it) => it.kind === "workflow-stopped");
  const onBoard = new Set(cards.flatMap((card) => card.asks));
  const need = needsOf(view.data.snapshot, { now: view.now });
  const { count: inAll = null, atLeast: unread = true } = needsCountOf(need) ?? {};
  const rest = items.filter((it) => it.kind !== "resident-question" && it.kind !== "workflow-stopped" && it.raised !== true && !asksNobodyNow(it) && !onBoard.has(it.jobId)).length
    // And what counts and no row could be drawn for: the questions and the failed jobs past the ones read.
    + Math.max(0, (inAll ?? 0) - items.filter((it) => !asksNobodyNow(it)).length);
  const all = hrefTo(view, "parked");
  const flows = stopped.length === 0 ? null : html`<p class="ln__hint">And ${plural(stopped.length, "workflow")} stopped for ${operatorOf(view) ? "you" : "a person"}</p><div class="ln__cards">${stopped.map((it) => needItemHtml(it, { size: "card", now: view.now, viewer: !operatorOf(view), solid: true }))}</div>`;
  return html`${flows}${residents.length === 0 ? null : html`<p class="ln__hint">And ${plural(residents.length, "question")} from ${residents.length === 1 ? "an automation that is" : "automations that are"} always on</p><div class="ln__cards">${residents.map((it) => needItemHtml({ ...it, title: `${it.ref} asks` }, { size: "card", now: view.now, viewer: !operatorOf(view), solid: true }))}</div>`}${rest === 0 ? null : html`<p class="ln__hint">And ${unread ? "at least " : ""}${count(rest)} more ${rest === 1 ? "thing needs" : "things need"} you and ${rest === 1 ? "is" : "are"} not on the board: see <a class="link" href="${all}">Needs you</a>${inAll === null ? null : `, ${unread ? "at least " : ""}${plural(inAll, "request")} in all`}</p>`}${rest > 0 || inAll === null || inAll === board.lanes.you.total - board.lanes.you.council ? null : html`<p class="ln__hint"><a class="link" href="${all}">Needs you</a> lists ${unread ? "at least " : ""}${plural(inAll, "request")} in all</p>`}${needsUnreadText(need) === null ? null : html`<p class="ln__hint">${needsUnreadText(need)}</p>`}`;
}

// ---- the lanes ---------------------------------------------------------------------------------------------------------------------

/** What is past a lane's cards: Show all, or that there is more than a lane draws, and how to see it. */
function moreHtml(lane, l, view) {
  if (l.more === 0) return null;
  const open = view.query?.all === lane;
  if (open) return html`<p class="ln__hint">And ${count(l.more)} more: a lane draws ${count(TASK_LANE_ALL)}. Pick a project to see the rest.</p>`;
  return html`<a class="link" href="${`${tasksHref(view, { all: lane })}#lane-${lane}`}">${l.cards.length === 0 ? `Show ${count(l.total)}` : `Show all ${count(l.total)}`}</a>`;
}

/** A change across repositories as its one card (issue #1319): what merges first or what stopped it, and a line for each part, which opens it beside the board. */
function setCard(set, view) {
  const s = view.data.snapshot;
  const operator = operatorOf(view);
  const say = setSay(set, { operator });
  const title = set.parts.map((p) => (p.ref === null ? null : titleOf(view, p.ref.toLowerCase()))).find((t) => t !== null) ?? null;
  const since = Math.min(...set.cards.map((card) => at(card.since) ?? Infinity));
  const runs = set.cards.reduce((n, card) => n + (Number.isSafeInteger(card.runs) ? card.runs : 0), 0);
  const spent = setSpent(set);
  const meta = [Number.isFinite(since) && Number.isFinite(view.now) && view.now >= since ? ageText(view.now - since) : null, runs > 0 ? `${set.cards.length < set.parts.length ? "at least " : ""}${plural(runs, "run")}` : null, spent === null || spent.micros === 0 ? null : html`${spent.whole ? "" : "at least "}${moneyHtml(spent.micros, { spent: true })}`];
  const open = set.cards.some((card) => card.item === view.query?.open);
  const name = title === null ? setName(set) : `${title}, in ${listed(setRepos(set))}`;
  return html`<article class="tk${open ? " tk--open" : ""}"><div class="tk__top">${say.tone === "failed" ? FIX_MARK : say.tone === "ok" ? READY_MARK : NO_MARK}${ptagOf(set.project, s)}<span class="tk__ref">${plural(set.parts.length, "part")}</span></div><b class="tk__t">${name}</b><p class="tk__say tone-${say.tone}">${ui.icon(say.icon, { size: "sm" })}<span>${say.text}</span></p>${setParts(set, { asks: set.asks, operator, hrefOf: (item) => openHref(view, item) })}${metaHtml(meta)}</article>`;
}

/** One lane: its head with its count, its line, its cards and what is past them. */
function laneHtml(lane, board, view, items) {
  const l = board.lanes[lane];
  const w = HOME_LANES[lane];
  const cards = [...(l.sets ?? []).map((set) => setCard(set, view)), ...l.cards.map((card) => (lane === "you" ? needCard(card, view, items) : taskCard(card, view)))];
  const fold = view.query?.all === lane ? html`<a class="link" href="${tasksHref(view, { all: null })}">Show fewer</a>` : null;
  // The lane's number is of the tasks only a person can move; the ones a council has for now are said beside it (#1240).
  const own = l.total - (l.council ?? 0);
  const council = withCouncilText(own, l.council ?? 0);
  const hint = council === null ? laneHint(lane, l) : own === 0 ? `${council}, and none for a person yet` : `${TASK_WORDS.hints[lane]}, ${council}`;
  // Issue #1358: a task is added where it lands. An operator's, on a console that takes changes.
  const add = lane === "line" && canAct(view) && view.grid !== true ? html`<a class="ln__add" href="${hrefTo(view, "task-new") ?? "/tasks/new"}">${ui.icon("plus", { size: "sm" })}New task</a>` : null;
  return html`<section class="ln${lane === "you" ? " ln--you" : ""}" id="lane-${lane}" aria-label="${w.name}, ${count(own)}${council === null ? "" : `, ${council}`}"><div class="ln__h tone-${w.tone}">${ui.icon(w.icon, { size: "sm" })}<h3>${w.name}</h3><span class="ln__n">${count(own)}</span></div><p class="ln__hint">${hint}</p>${(l.apart ?? []).map((a) => html`<p class="ln__hint">${count(a.n)} ${a.n === 1 ? "is" : "are"} on the card of a change in <a class="link" href="#lane-${a.lane}">${HOME_LANES[a.lane].name}</a></p>`)}${cards.length === 0 ? null : html`<div class="ln__cards">${cards}</div>`}${moreHtml(lane, l, view)}${fold}${add}${lane === "you" && view.besides !== false ? besideNeeds(view, items, board) : null}</section>`;
}


/** What each lane says of a task, for the list: the same words as its card, a request by its kind and its ask. */
function listSay(card, view, items) {
  if (card.lane !== "you") {
    const say = sayOf(card, view, { solid: false });
    return { text: html`${say.text}${say.under ? html`<small>${say.under}</small>` : null}`, mark: say.mark, acts: say.acts ?? null };
  }
  const need = needOf(card, view, items, false);
  if (need.said !== undefined) return { text: need.said, mark: NO_MARK, acts: null };
  const { item } = need;
  if (item.withCouncil === true) return { text: html`${TASK_WORDS.withCouncil}<small>${standsText(item.council, view.now)}</small>`, mark: NO_MARK, acts: null };
  if (!cardAsks(card)) return { text: html`${item.lead}<small>${groupedWordOf(item, !operatorOf(view))}${item.detail === null ? null : html`. ${item.detail}`}</small>`, mark: item.kind === "merge-left" ? ui.mark("decide", { you: operatorOf(view) }) : FIX_MARK, acts: item.acts === null ? null : html`<div class="tk__acts">${item.acts}</div>` };
  const approval = item.kind === "approval";
  const todo = isTodo(item.request?.question);
  const word = item.word ?? (approval ? "Approval" : todo ? "To do" : "Question");
  const lead = operatorOf(view) && typeof item.lead === "string" && item.lead !== "" ? `“${item.lead}”` : null;
  // A row has no room for the choices: its button opens the task beside the list, where they stand under the question.
  const back = todo && item.request.question.returned !== undefined;
  const acts = todo && canAct(view) ? html`<div class="tk__acts">${ui.btn({ href: todoHref(view, card.item, item.request.question, back ? "again" : "done"), kind: ["sm"], icon: back ? "rerun" : "done", label: back ? TODO_WORDS.sendAgain : TODO_WORDS.more })}</div>` : canAct(view) ? html`<div class="tk__acts">${ui.btn({ href: openHref(view, card.item), kind: ["sm"], icon: approval ? "done" : "comment", label: approval ? "Decide" : "Answer" })}</div>` : null;
  return { text: html`${lead ?? `${word}: a person ${todo ? "does" : "decides"} this`}${lead === null ? null : html`<small>${back ? html`${todoReturnedHtml(item.request.question, item.todoOf?.words ?? null, view.now)} ` : null}${todo ? html`${NEED_GROUPS.do} · ${todoListText(item.request.question, view.now)}` : groupedWordOf(item, !operatorOf(view))}${item.flagged === true ? `. ${NEED_FLAGGED}` : null}</small>`}`, mark: itemMark(item, { viewer: !operatorOf(view) }), acts };
}

/** A task's status slot as the list draws it, for a project's own view of the same cards (issue #1328). */
export const taskMarkOf = (card, view, items) => listSay(card, view, items).mark;

/** The list: the board's cards as rows, lane by lane, the same cards in the same order. */
function listHtml(board, view, items) {
  const s = view.data.snapshot;
  const rows = WORK_LANES.flatMap((lane) => board.lanes[lane].cards.map((card) => {
    const w = HOME_LANES[lane];
    const say = listSay(card, view, items);
    const title = titleOf(view, card.item);
    const open = openHref(view, card.item);
    return html`<tr><td><div class="tk__top">${say.mark}${ptagOf(card.project, s)}${refLink(card, view)}</div>${title === null ? null : html`<b class="tk__t"><a href="${open}">${title}</a></b>`}</td><td>${ui.badge(w.tone, w.name, { icon: w.icon })}</td><td class="wt__t">${say.text}${say.acts}</td><td class="num">${(laneTime(card, view) ?? "-").replace(/ in line$/, "")}</td><td class="num">${spentHtml(card) ?? "-"}</td></tr>`;
  }));
  const more = WORK_LANES.filter((lane) => board.lanes[lane].more > 0).map((lane) => html`<span>${HOME_LANES[lane].name}: ${view.query?.all === lane ? `${count(board.lanes[lane].more)} more` : html`<a class="link" href="${tasksHref(view, { all: lane })}">Show ${board.lanes[lane].cards.length === 0 ? "" : "all "}${count(board.lanes[lane].total)}</a>`}</span>`);
  // With no row the sentence over the list has said so, and an empty card says nothing.
  if (rows.length === 0 && more.length === 0) return null;
  return html`<div class="wf-card">${rows.length === 0 ? null : html`<div class="wt-wrap" role="region" aria-label="Every task, lane by lane" tabindex="0"><table class="wt"><thead><tr><th scope="col">Task</th><th scope="col">Where it stands</th><th scope="col">Now</th><th scope="col" class="num">In its lane</th><th scope="col" class="num">Spent</th></tr></thead><tbody>${rows}</tbody></table></div>`}${more.length === 0 ? null : html`<p class="tk__meta">${more}</p>`}</div>`;
}

/** The board's query with the search's own rule (issue #1449): an operator's looks at the titles the load read, anyone else's at numbers. */
function searchedQuery(view) {
  const query = { ...view.query, now: view.now };
  return typeof query.q === "string" ? { ...query, keep: taskMatcher(query.q, operatorOf(view) ? view.data?.workTitles?.titles ?? null : null) } : query;
}

/** The board, `p-wb-board`: the six lanes, or the same tasks as a list. */
export function tasksBoard(view) {
  const s = view?.data?.snapshot;
  if (!s) return html`<div class="wf-card"><p class="wf-sys__l">${snapshotMissingText(view)}</p></div>`;
  // Issue #1319: a change across repositories is one card on the board; the list has a row for each task, as it had.
  const facts = view.data?.workSets ?? null;
  const sets = view.query?.view === "list" ? [] : setsOnBoard(facts, s);
  const board = boardOf(s, { ...searchedQuery(view), sets });
  if (board === null) return html`<div class="wf-card"><p class="wf-sys__l">${TASK_WORDS.unread}</p></div>`;
  const words = typeof view.query?.q === "string" ? view.query.q : null;
  // Whether titles were looked at: never for a viewer or an agent, nor on the page a fleet chat reads, whose load asks for none, nor where
  // they could not be read.
  const byTitle = operatorOf(view) && Boolean(view.data?.workTitles?.titles);
  const filtered = typeof view.query?.project === "string" || typeof view.query?.who === "string";
  const need = needsOf(s, { now: view.now, held: true });
  const items = needsItemsOf(need, view, projectsByJob(s));
  const partial = board.read === "partial" ? html`<p class="wf-sys__l">${TASK_WORDS.partial}</p>` : null;
  // Over lanes read in part there is no "no task" sentence: the part not read may hold some.
  const none = board.total > 0 || partial !== null ? null : board.of > 0
    ? html`<article class="stt">${NO_MARK}<div><b>${words === null ? TASK_WORDS.filteredTitle : TASK_WORDS.searchedTitle}</b><p>${words === null ? TASK_WORDS.filteredText : TASK_WORDS[`${byTitle ? "searchedText" : "searchedNumber"}${filtered ? "In" : ""}`]} <a class="link" href="${tasksHref(view, { project: null, who: null, q: null, all: null })}">${TASK_WORDS.showEvery}</a></p></div></article>`
    : html`<article class="stt">${NO_MARK}<div><b>${TASK_WORDS.emptyTitle}</b><p>${TASK_WORDS.emptyText}</p></div></article>`;
  // Issue #1359: an automation's Tasks tab draws its lanes as its card does, three by two with Needs you first, and adds no task
  // (`grid`); the board scrolls its six lanes in one row.
  const body = view.query?.view === "list"
    ? listHtml(board, view, items)
    : view.grid === true
      ? html`<div class="stts" role="region" aria-label="${view.gridLabel ?? "Its tasks, by lane"}" data-slot-above>${["you", ...WORK_LANES.filter((lane) => lane !== "you")].map((lane) => laneHtml(lane, board, view, items))}</div>`
      : html`<div class="lanes" role="region" aria-label="The board, by lane" tabindex="0" data-slot-above>${WORK_LANES.map((lane) => laneHtml(lane, board, view, items))}</div>`;
  const untitled = operatorOf(view) && view.data?.workTitles?.unreachable === true ? html`<p class="wf-sys__l">${words === null ? TASK_WORDS.titlesUnread : TASK_WORDS.searchTitlesUnread}</p>` : null;
  // What was not read is said over the board, where a reader looks first: a tall lane would put it screens below.
  // A stack with nothing else in it too: a preview the script puts above the lanes stands off them by its gap.
  const apart = facts?.state === "unread" ? html`<p class="wf-sys__l">${SET_WORDS.unread}</p>` : null;
  return html`<div class="wf-stack">${partial}${untitled}${apart}${none}${body}</div>`;
}

// ---- a project's board in short ----------------------------------------------------------------------------------------------------

/**
 * `p-wp-board`, a project's Overview (issue #1309, the WorkProject card): the five lanes and Done, each with how
 * many of the project's tasks stand in it and the first ones, from the same cards as the Tasks board. A task opens beside that
 * board, a lane's name opens the lane. An operator reads titles, anyone else the references. No lane is left out for being
 * empty: 0 there is what was read, and where the lanes were not read no number is drawn.
 */
export function projectBoard(view) {
  const id = view?.query?.id;
  const s = view?.data?.snapshot ?? null;
  const tasks = (over = {}) => hrefTo(view, "tasks", { project: id, ...over });
  const open = html`<a class="link" href="${tasks()}">Open the board</a>`;
  const card = (body, sub = null) => html`<div class="wf-card"><div class="wf-card__h"><h2>${TASK_WORDS.board}</h2>${sub === null ? null : html`<span class="wf-card__sub">${sub}</span>`}<span class="wf-card__end">${open}</span></div>${body}</div>`;
  if (s === null) return card(html`<p class="wf-sys__l">${snapshotMissingText(view)}</p>`);
  // Without the projects file no task is any project's, which six zeros would not say.
  if (s.projects?.invalid !== undefined || s.projects?.unreadable !== undefined) return card(html`<p class="wf-sys__l">${TASK_WORDS.projectsUnread}</p>`);
  const board = shortBoardOf(s, id, view.now);
  if (board === null) return card(html`<p class="wf-sys__l">${TASK_WORDS.unread}</p>`);
  const untitled = operatorOf(view) && view.data?.workTitles?.unreachable === true;
  const lanes = WORK_LANES.map((lane) => {
    const { total, cards, council = 0 } = board.lanes[lane];
    const w = HOME_LANES[lane];
    const href = lane === "done" ? `${tasks({ all: "done" })}#lane-done` : `${tasks()}#lane-${lane}`;
    return html`<div class="mini tone-${w.tone}"><b><a href="${href}">${w.name}</a> <span>${count(total - council)}</span></b>${council === 0 ? null : html`<small>${withCouncilText(total - council, council)}</small>`}${cards.map((c) => html`<span><a href="${`${tasks({ open: c.item })}#${TASK_OPEN_ANCHOR}`}" title="${[c.item.replace(/^[a-z]+:/, ""), titleOf(view, c.item)].filter((part) => part !== null).join(": ")}">${titleOf(view, c.item) ?? shortRef(c.item)}</a></span>`)}${total > cards.length ? html`<small>and ${count(total - cards.length)} more</small>` : null}</div>`;
  });
  return card(html`${board.read === "partial" ? html`<p class="wf-sys__l">${TASK_WORDS.partial}</p>` : null}${untitled ? html`<p class="wf-sys__l">${TASK_WORDS.titlesUnread}</p>` : null}<div class="minis">${lanes}</div>`, `${board.read === "partial" ? "at least " : ""}${count(board.flight)} in flight`);
}

// ---- above the board ----------------------------------------------------------------------------------------------------------------

/** The line under the page's title (the card's). */
export function tasksHeadline(view) {
  const n = boardOf(view?.data?.snapshot ?? null, {})?.projects.length ?? 0;
  return html`Everything pi works on${n > 0 ? `, across ${plural(n, "project")}` : ""}, by where it stands`;
}

/**
 * What a search on Tasks (issue #1449) finds elsewhere, one line under the filters: the projects its words name, and the same search on
 * Runs where that page takes the words. Null where there is neither.
 */
function searchedElsewhere(view, words) {
  const named = projectsNamed(view.data?.snapshot ?? null, words);
  const more = named.length - SEARCH_PROJECTS_MAX;
  const projects = named.slice(0, SEARCH_PROJECTS_MAX).map(({ id, name }, i) => html`${i === 0 ? "" : ", "}<a class="link" href="${hrefTo(view, "project-home", { id })}">${id}</a>${name === null || name === id ? "" : ` (${name})`}`);
  const runs = runsTake(words) ? html`<a class="link" href="${hrefTo(view, "runs", { q: words })}">Search runs for the same words</a>` : null;
  if (projects.length === 0 && runs === null) return null;
  return html`<p class="wf-sys__l">${projects.length === 0 ? null : html`Projects: ${projects}${more > 0 ? html` and <a class="link" href="${hrefTo(view, "projects")}">${count(more)} more</a>` : null}${runs === null ? "" : ". "}`}${runs}</p>`;
}
/** The most projects that line names; how many more there are leads to Projects, which lists them all. */
const SEARCH_PROJECTS_MAX = 5;

/**
 * The search in the filter row (issue #1449, the WorkShell card's `p-wsh-filters`): a GET form, so it works without a script, that keeps
 * the view and the filters it stands beside. The row is the form, as on Runs.
 */
function tasksSearch(view) {
  const q = view?.query ?? {};
  const kept = ["view", "project", "who"].filter((key) => typeof q[key] === "string").map((key) => html`<input type="hidden" name="${key}" value="${q[key]}">`);
  return html`${ui.searchPill({ name: "q", value: q.q ?? null, max: SEARCH_MAX, label: TASK_WORDS.search, placeholder: operatorOf(view) ? TASK_WORDS.searchBy : TASK_WORDS.searchByNumber })}${kept}`;
}

/** The section's two pages, then the board's views and its filters (the card's `wf-tools`), each a link: no script filters. */
export function tasksTools(view) {
  const q = view?.query ?? {};
  const s = view?.data?.snapshot ?? null;
  const declared = Array.isArray(s?.projects?.projects) ? s.projects.projects.map((p) => p?.id).filter((id) => typeof id === "string") : [];
  const seen = boardOf(s, {})?.projects ?? [];
  const names = [...declared, ...seen.filter((id) => !declared.includes(id)).sort()];
  const list = q.view === "list";
  const tab = (href, icon, label, on) => html`<a href="${href}"${on ? html` aria-current="page"` : null}>${ui.icon(icon, { size: "sm" })}${label}</a>`;
  const views = html`<nav class="wf-views" aria-label="${TASK_WORDS.views}">${tab(tasksHref(view, { view: null }), "layers", TASK_WORDS.board, !list)}${tab(tasksHref(view, { view: "list" }), "runs", TASK_WORDS.list, list)}${tab(hrefTo(view, "projects-timeline"), "clock", TASK_WORDS.timeline, false)}</nav>`;
  const project = names.length === 0 ? null : ui.seg([{ label: TASK_WORDS.all, href: tasksHref(view, { project: null, all: null }), on: !q.project }, ...names.map((id) => ({ label: id, href: tasksHref(view, { project: id, all: null }), on: q.project === id }))], { label: "Project" });
  const who = ui.seg([{ label: TASK_WORDS.everyone, href: tasksHref(view, { who: null, all: null }), on: !q.who }, { label: TASK_WORDS.pi, href: tasksHref(view, { who: "pi", all: null }), on: q.who === "pi" }, { label: TASK_WORDS.people, href: tasksHref(view, { who: "people", all: null }), on: q.who === "people" }], { label: "Who works on it" });
  return html`${sectionTabs(view, "tasks")}<div class="wf-tools">${views}<form class="wf-tools__f" action="${hrefTo(view, "tasks") ?? "/tasks"}" method="get" role="search" aria-label="${TASK_WORDS.search}">${tasksSearch(view)}${project}${who}</form>${typeof q.q === "string" ? searchedElsewhere(view, q.q) : null}</div>`;
}

// ---- the side panel ------------------------------------------------------------------------------------------------------------------


/** A lane's line under its name: with a task that has no forge in it, it speaks of its change too, or of nothing else. */
function laneHint(lane, { own = 0, total }) {
  if (own === 0 || (lane !== "review" && lane !== "done")) return TASK_WORDS.hints[lane];
  return own === total ? TASK_WORDS.hintsOwn[lane] : TASK_WORDS.hintsBoth[lane];
}

/** Each cause as the subject of a sentence. */
const CAUSE_SUBJECTS = Object.freeze({ start: "The first run", answer: "The run after an answer", expiry: "The run after an approval's deadline", comment: "The run a comment started", "sent-back": "The run its change was sent back to", "follow-up": "A follow-up", review: "A merge review", drive: "The run the roadmap's drive started", dispatcher: "The run a learning automation started", council: "The run the project's council let go on" });

/** The requests on `item` that wait and that a council was asked about. */
const councilRequests = (view, item) => (typeof item === "string" ? requestsOf(view.data.snapshot, item) : []).filter((p) => p.council);

/** What councils settled by themselves on the task open here (issue #1241), newest first; none where that was not read, or for an agent. */
export const settledHere = (view) => (Array.isArray(view.data?.taskCouncils) ? view.data.taskCouncils : []);

/**
 * A task's story, oldest first, the newest `TASK_STORY_MAX` lines: each run on it, what its pull request and its merge gate
 * did, what was asked, and what runs or waits now. pi-dispatch's own words, and for an operator last what pi says it does. Each
 * line has its glyph, which a task's own page draws; `max` there is every line there is, and `answers` who answered what it
 * asked (`request.mjs` `answersOf`): one in line is that line, any other its own.
 */
export function storyOf(card, record, view, { max = TASK_STORY_MAX, answers = [] } = {}) {
  const lines = [];
  const add = (ms, text, icon = "info") => { if (Number.isSafeInteger(ms) && ms > 0) lines.push({ at: ms, text, icon }); };
  for (const run of Array.isArray(record?.runs) ? record.runs : []) {
    const spent = (Number.isSafeInteger(run.settledMicros) && run.settledMicros > 0) || run.creditMicros > 0 ? html`, ${withCreditHtml(run.settledMicros, run.creditMicros)}` : null;
    add(run.endedAt, html`${startedAgain(run, record.runs) ? "Another run" : CAUSE_SUBJECTS[run.cause] ?? "A run"} ${run.final === true ? workEndedWord(run) : "ended an attempt"}${spent}`, run.final === true && run.outcome === "failed" ? "failed" : run.final === true && run.outcome === "policy" ? "refused" : workAskedWord(run) !== null ? "parked" : "done");
  }
  const pr = card === null ? record?.pr ?? null : card.pr;
  const label = pr === null || (card ?? record) === null ? null : pullRequestOf({ item: (card ?? record).item, type: (card ?? record).type, pr }, view)?.label ?? "Its pull request";
  if (pr !== null && pr.state === "open") add(pr.movedAt, `${label} last changed`, "pr");
  if (pr !== null && (pr.state === "merged" || pr.state === "closed")) add(pr.closedAt, `${label} ${pr.state}`, "pr");
  // Issue #1358: what a person made of the change of a task pi-dispatch keeps itself.
  if (folderEnded(card ?? {}) !== null) {
    add(card.folder.closed.at, card.folder.closed.how === "applied" ? "A person applied its change to the folder" : "A person dropped it", "done");
    if (card.folder.back) add(card.folder.back.at, "A person had their files put back as they were before the Apply", "rerun");
  } else if (card?.folder?.state === "change") add(card.folder.since, "Its change was kept for a person", "pr");
  const gate = card?.gate ?? record?.gate ?? null;
  if (gate?.outcome === "left") add(gate.at, "Its merge gate left it to a person", "flag");
  if (gate?.outcome === "would-merge") add(gate.at, "Its merge gate would merge it", "done");
  if (gate?.outcome === "waiting") add(gate.at, "Its merge gate waits to merge it", "hourglass");
  // A run whose record says it ended by asking has its line above; this is for one whose record the look has not read yet.
  const told = new Set((Array.isArray(record?.runs) ? record.runs : []).filter((x) => workAskedWord(x) !== null).map((x) => x.runId));
  const rowOfRun = (id) => (view.data.snapshot?.parked ?? []).find((x) => x?.jobId === id);
  for (const id of [...(card?.asks ?? []), ...(card?.holds ?? []).map((h) => h.jobId)].filter((x) => !told.has(x))) {
    const p = rowOfRun(id);
    add(p?.parkedAt, p?.reason === "awaiting-approval" ? "pi asked for an approval" : isTodo(p?.question) ? "pi asked for something only a person can do" : "pi asked a question", "parked");
  }
  // Issue #1470: and what became of its To dos, for as long as their records say it: of each that is open, and of the last one a worker
  // took the report of (`data.storyTodo`), which is in no list any more.
  const todos = (typeof (card?.item ?? record?.item) === "string" ? requestsOf(view.data.snapshot, card?.item ?? record?.item) : []).map((p) => p.question).filter(isTodo);
  const settled = view.data?.storyTodo ?? null;
  for (const q of [...todos, ...(settled !== null && !todos.some((t) => t.id === settled.id) ? [settled] : [])]) for (const [at, text, icon] of todoStory(q, operatorOf(view) ? todoWordsOf(view, q.id) ?? q.todoWords ?? null : null)) add(at, text, icon);
  // Issue #1461: what an always-on automation asked on it, since it first asked under its key, by its name.
  for (const id of cardQuestions(card)) {
    const p = (view.data.snapshot?.parked ?? []).find((x) => residentQuestionIdOf(x) === id);
    if (p !== undefined) add(p.parkedAt, `${p.resident} asked a question`, "parked");
  }
  // Issue #1357: a request a person ended, which no row says any more.
  const own = new Set([card?.item ?? record?.item, ...(Number.isSafeInteger(pr?.number) ? [pullItemOf(card?.item ?? record?.item, pr.number)] : [])]);
  for (const e of view.data.snapshot?.approvalsEnded ?? []) if (own.has(workItemOfRun(e))) { const why = e.released === true ? "the job that took its answer was gone" : "nothing was approved"; add(e.at, operatorOf(view) ? html`A person ended the approval request of <span class="code">${e.jobId}</span>: ${why}` : `A person ended its approval request: ${why}`, "cancel"); }
  // Issue #1240: what its project's council did with a request that still waits: when it began to vote, and what came of it.
  for (const p of councilRequests(view, card?.item ?? record?.item)) {
    add(p.council.startedAt, "The council began to vote", "fleet");
    add(p.council.endedAt, operatorOf(view) ? councilCameText(p.council, view.now) : (councilViewerText(p.council, view.now) ?? "The council ended").replace(/\.$/, ""), "fleet");
  }
  // Issue #1241: what a council settled here by itself, which waits for nobody, and a person's no to it.
  for (const c of settledHere(view)) {
    add(c.settled.at, `${c.project}'s council settled what pi asked, ${count(c.members.length)} of ${count(c.members.length)}, and its run went on`, "fleet");
    if (c.person !== null) add(c.person.at, `A person said no to ${c.project}'s council: they ${saidNoText(c)}`, "cancel");
  }
  const inLine = new Set(card?.waits ?? []);
  // Issue #1470: a report in line in the words its card and its panel say it in, wherever the story is drawn.
  const reported = reportedOf(card, view);
  if (reported !== null) add(answers.find((a) => a.jobId === reported.answering)?.at ?? waitingRow(view, reported.answering)?.queuedAt, todoReportedText(operatorOf(view) ? reported.answeringBy ?? null : null), "comment");
  for (const a of answers) if (a.at !== null && a.jobId !== reported?.answering) add(a.at, `${a.by} ${a.todo === true ? "reported it" : "answered"}${a.draft ? ", from a draft" : ""}${a.jobId !== null && inLine.has(a.jobId) ? "; back in line" : ""}`, "comment");
  const answeredBy = new Set([...answers.filter((a) => a.at !== null).map((a) => a.jobId), ...(reported === null ? [] : [reported.answering])]);
  for (const id of inLine) if (!answeredBy.has(id)) add(waitingRow(view, id)?.queuedAt, "Put in line", "hourglass");
  for (const id of card?.jobs ?? []) {
    add(activeRow(view, id)?.startedAt, "pi started", "running");
    const p = progressOf(view, id);
    if (operatorOf(view) && typeof p?.note === "string" && p.note !== "") add(p.updatedAt, p.note, "comment");
  }
  const opened = record?.since ?? null;
  // Its record begins with its first run, so where that run still goes or none is kept the page says when pi took it on.
  if (lines.every((l) => l.at !== opened) && (record?.runs ?? []).length === 0 && (card?.jobs ?? []).length === 0) add(opened, "pi took it on", "running");
  return lines.sort((a, b) => a.at - b.at).slice(-max);
}

/** The trigger that started it, as its file names it: its own name (issue #1359), else "label pi:frontend". An agent's read withholds every word but its name. */
export function triggerWords(t, role) {
  if (typeof t.name === "string") return t.name;
  if (role === "agent") return null;
  const said = t.phrase ?? t.id ?? (Array.isArray(t.any) && t.any.length > 0 ? t.any.join(", ") : Array.isArray(t.all) && t.all.length > 0 ? t.all.join(" and ") : Array.isArray(t.action) ? t.action.join(", ") : null);
  return `${t.type}${typeof said === "string" && said !== "" ? ` ${said}` : ""}`;
}

/** What an open task that asks says first, to the person who decides and to one who only reads; null for any other kind. */
const askWords = (kind, operator, todo = false) => (todo ? (operator ? "pi has something for you to do" : "pi has something for a person to do") : null) ?? ({ question: operator ? "pi asks you a question" : "pi asks a person a question", approval: operator ? "pi asks for your approval" : "pi asks for a person's approval", "resident-question": operator ? "An automation that is always on asks you a question" : "An automation that is always on asks a person a question" })[kind] ?? null;

/**
 * Every request open on one task, each whole with every way to answer it (issue #1357): the Needs you item in full, what the
 * answer rule drafted for it, and its own ways to answer (`requestWays`). The most urgent first, then those a run answers now.
 * The first alone may hold the solid button, and a draft's is Open the draft. `head` gives one request its top line too, for a
 * task whose own line says something else.
 */
function requestsHtml(requests, view, items, { head = false } = {}) {
  const asked = items.filter((it) => requests.includes(it.request));
  const answering = requests.filter((p) => typeof p.answering === "string");
  const viewer = !operatorOf(view);
  return html`${asked.map((it, i) => {
    const p = it.request;
    const draft = comesFirst(p, view) !== null ? null : draftPart(view, p);
    const held = typeof it.lead === "string" && it.lead !== "";
    const drafted = draft !== null && view.data?.answerer?.rows?.some((r) => r?.runId === p.jobId && r.draftExists === true) === true;
    const ways = html`${draft}${requestFacts(p, { held, moved: it.moved === true })}${requestWays(p, view, { id: `answer-${i + 1}`, solid: i === 0 && !drafted, address: (over) => tasksHref(view, { open: view.query?.open ?? null, ...over }) })}`;
    // Its form says what each of its choices does, so no fold says it again.
    const item = { ...it, ...(it.todoOf && it.more ? { more: { ...it.more, effects: [] } } : {}), title: it.kind === "approval" ? it.title : null, answerHref: null, acts: null, after: it.answer ? TASK_WORDS.previewFirst : null, ways };
    return html`${needItemHtml(item, { size: "full", top: head || asked.length > 1, now: view.now, viewer, solid: i === 0 && !drafted })}${viewer ? html`${requestFacts(p, { held: true })}${draft}${requestWays(p, view)}` : null}`;
  })}${answering.map((p) => (recordAnswered(p) ? answeredHtml(p, view) : requestWays(p, view, { id: "answering" })))}`;
}

/**
 * The side panel, `p-wb-panel`: one task beside the board, in the card's order: what happens now, its facts, what pi is
 * doing, Message pi and Cancel (the run page's own), its story, and what is under the hood, folded.
 */
export function taskPanel(view) {
  const item = view?.query?.open ?? null;
  if (item === null) return html``;
  const s = view.data?.snapshot ?? null;
  const operator = operatorOf(view);
  const short = shortRef(item);
  const close = html`<a class="roundbtn wf-x" href="${tasksHref(view, { open: null })}" aria-label="Close">${ui.icon("failed", { size: "sm" })}</a>`;
  const card = cardOf(s, item);
  const task = view.data?.task ?? null;
  const record = task?.work?.record ?? null;
  const run = task?.run ?? null;
  const title = titleOf(view, item);
  // What waits for an answer on it, found by the item too, so a request opened from Needs you is drawn although the lanes were
  // not read or do not hold it yet.
  const requests = requestsOf(s, item);
  const runId = [card?.jobs[0], card?.asks[0], requests[0]?.jobId, card?.waits[0], card?.last?.runId, record?.runs?.[0]?.runId].find((id) => typeof id === "string" && RUN_ID_RE.test(id)) ?? null;
  const href = hrefTo(view, "task", { item });
  const top = html`<div class="wf-panel__top" id="${TASK_OPEN_ANCHOR}"><span class="tk__ref" title="${wholeRef(item)}">${short}</span>${href === null ? null : html`<a class="btn btn--sm btn--ghost" href="${href}">Open page${ui.icon("chev-r", { size: "sm" })}</a>`}${close}</div><h2 class="wf-panel__t">${title ?? short}</h2>`;
  if (card === null && record === null && requests.length === 0) {
    const why = s === null ? snapshotMissingText(view) : task?.work?.unread ? TASK_WORDS.recordUnread : "This task is not on the board: nothing runs, waits or asks on it, and no pull request of it is open or ended in the last 24 hours.";
    return html`${top}<p class="wf-sys__l">${why}</p>`;
  }
  const lane = card === null ? (requests.length > 0 ? HOME_LANES.you : null) : HOME_LANES[card.lane];
  const project = card?.project ?? record?.project ?? requests[0]?.project ?? null;
  const working = card?.lane === "work" ? card.jobs[0] : null;
  const facts = factsOf(view, item, { card, record, run, requests, roadmap: task?.roadmap ?? null });

  // What happens now, in the lane's colour.
  const p = working === null ? null : progressOf(view, working);
  const step = working === null ? null : taskStepOf(p, operator);
  let now = null;
  let ask = null;
  const waiting = requests.filter((p) => typeof p.answering !== "string");
  if (card !== null) {
    const time = laneTime(card, view);
    if (card.lane === "work") {
      const back = followUpOf(card, view);
      const lead = back?.text ?? step?.name ?? (operator ? doingWords(p, step) : "Working");
      now = html`<b>${lead}</b>${back !== null ? ` · ${back.tries}` : step === null ? null : ` · ${stepWords(step)}`}${time === null ? null : ` · ${time}`}`;
    } else if (card.lane === "line") {
      // Issue #1470: what was reported, with its Withdraw, under the line that says it is in line.
      ask = html`${requests.filter(recordAnswered).map((p) => answeredHtml(p, view))}`;
      // The card's own line first, then what holds it and what a person can do, which a card has no room for. A run's page
      // is left out: the task it waits for is named, and Start now is its own button.
      const wait = waitLine(card, view);
      const more = wait.row === null ? null : waitMoreHtml(wait.row, { ctx: waitContextOf(s, view.role, view.now, view.data?.loginText), href: (name, query) => hrefTo(view, name, query), operator, drop: (l) => l.page === "run" });
      now = html`<b>${wait.text}</b>${time === null ? null : ` · ${time}`}${more}`;
    } else if (card.lane === "you") {
      const items = needsItemsOf(needsOf(s, { now: view.now, held: true }), view, projectsByJob(s));
      const need = needOf(card, view, items, waiting.length === 0);
      now = need.item?.withCouncil === true ? html`<b>${TASK_WORDS.withCouncil}</b> · ${standsText(need.item.council, view.now)}` : html`<b>${need.said ?? askWords(need.item.kind, operator, isTodo(need.item.request?.question)) ?? RAISED_WORDS[need.item.kind][operator ? 0 : 1]}</b>${time === null ? null : ` · ${time}`}`;
      // The item itself, in full, so the question, its choices and what a person does about it are where the task is open:
      // on a narrow window the panel stands over the lane its card is in. An always-on automation's question is answered on its
      // page (issue #1461): its item, as Needs you draws it, after a run's requests.
      const automations = wholeWithin(items.filter((it) => it.kind === "resident-question" && cardQuestions(card).includes(residentQuestionIdOf(it.request)))).map((it) => needItemHtml({ ...onItsTask(it), title: null }, { size: "full", top: card.asks.length > 0, now: view.now, viewer: !operator, solid: waiting.length === 0 && card.asks.length === 0 }));
      ask = card.asks.length > 0 ? html`${requestsHtml(requests, view, items)}${automations}` : cardQuestions(card).length > 0 ? html`${automations}` : needItemHtml({ ...need.item, title: null }, { size: "full", top: false, now: view.now, viewer: !operator, solid: waiting.length === 0 });
    } else {
      now = html`<b>${card.lane === "done" ? endedHtml(card, view, true) : sayOf(card, view).text}</b>${time === null || card.lane === "done" ? null : ` · ${time}`}`;
      if (card.lane === "merge") ask = mergeActs(card, view);
    }
    // A request asked since the lanes were read, which are kept a while: the task still stands where it was, and what Needs
    // you opened it for is here all the same, over what the lane says of it.
    if (waiting.length > 0 && !(card.lane === "you" && card.asks.length > 0)) ask = html`${requestsHtml(waiting, view, needsItemsOf(needsOf(s, { now: view.now, held: true }), view, projectsByJob(s)), { head: !waiting.every((p) => (card.holds ?? []).some((h) => h.jobId === p.jobId)) })}${ask}`;
  } else if (requests.length > 0) {
    const items = needsItemsOf(needsOf(s, { now: view.now, held: true }), view, projectsByJob(s));
    const first = items.find((it) => requests.includes(it.request)) ?? null;
    now = html`<b>${first === null ? TASK_WORDS.answering : askWords(first.kind, operator, isTodo(first.request?.question))}</b>`;
    ask = requestsHtml(requests, view, items);
  }
  const nowHtml = now === null ? null : html`<p class="wf-now tone-${lane.tone}">${ui.icon(lane.icon, { size: "sm" })}<span>${now}</span></p>`;

  const idle = noStepLine(p, view.now);
  const doing = html`${idle === null ? null : html`<p class="wf-sys__l">${idle}</p>`}${stepsPart(step, project)}`;
  const acts = actsOf(card, view);
  const story = storyOf(card, record, view);
  const hood = hoodOf(view, item, { card, record, run, runId });

  return html`${top}${nowHtml}${ask}<dl class="wf-props">${facts.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>${doing}${acts.length === 0 ? null : html`<div class="wf-panel__acts" data-slot-here>${acts}</div>`}${task?.work?.unread ? html`<p class="wf-sys__l">${TASK_WORDS.recordUnread}</p>` : null}${story.length === 0 ? null : html`<h3 class="wf-h3">${TASK_WORDS.story}</h3><ol class="wf-story">${story.map((l) => html`<li><span>${clockHtml(l.at, view.now)}</span><span>${l.text}</span></li>`)}</ol>`}${hood}`;
}

// ---- parts the side panel and a task's own page share (issue #1357, `task.mjs`) ---------------------------------------------------------

/**
 * A task's facts, `[[term, value]]`: where it stands, its project, who works on it, what started it, its limit, its pull
 * request, its follow-ups, what it cost and its place on the roadmap. `whole` is its own page, which says the pull request
 * and the spend under This work, and the time in its lane beside the lane.
 */
export function factsOf(view, item, { card, record, run, roadmap = null, requests = [], whole = false }) {
  const s = view.data?.snapshot ?? null;
  const parts = itemParts(item);
  const facts = [];
  // A request the lanes do not hold yet, or were not read for, waits for a person all the same.
  const lane = card === null ? (requests.length > 0 ? HOME_LANES.you : null) : HOME_LANES[card.lane];
  const time = card === null || !whole ? null : laneTime(card, view);
  facts.push(["Status", lane === null ? (s?.work?.read === "whole" ? "Not on the board" : "Not known: the board was not read whole") : html`${ui.badge(lane.tone, lane.name, { icon: lane.icon })}${time === null || card.lane === "done" ? null : ` ${time.replace(/ in line$/, "")}`}`]);
  const project = card?.project ?? record?.project ?? requests[0]?.project ?? null;
  // A task pi-dispatch keeps itself is in no repository: its project, and where it is kept (issue #1358).
  const own = localShort(item) !== null;
  facts.push(["Project", html`${ptagOf(project, s)}${project === null ? null : " "}${own ? "kept in pi-dispatch" : parts?.repo ?? item}`]);
  facts.push(...(own ? folderFacts(view, item) : []));
  const people = card?.pr?.ours === false;
  const flow = run?.flow ?? card?.last?.flow ?? null;
  facts.push(["Who", people ? "a person's pull request" : html`<span class="wf-pi wf-pi--sm" aria-label="pi">pi</span> pi${flow === null ? null : `, flow ${flow}`}`]);
  const index = Number.isSafeInteger(run?.triggerIndex) ? run.triggerIndex : card?.last?.triggerIndex ?? null;
  const trigger = index === null ? null : (Array.isArray(s?.triggers?.triggers) ? s.triggers.triggers : []).find((t) => t?.index === index) ?? null;
  const triggerAt = index === null ? null : hrefTo(view, "trigger", { index });
  if (triggerAt !== null) facts.push(["Started by", html`<a class="link" href="${triggerAt}">${(trigger === null ? null : triggerWords(trigger, view.role)) ?? `Trigger ${index + 1}`}</a>`]);
  const working = card?.lane === "work" ? card.jobs[0] : null;
  const limit = working === null ? null : view.data?.activeHolds?.[working];
  if (Number.isSafeInteger(limit)) facts.push(["Limit", html`<span>${moneyHtml(limit)}${TASK_WORDS.limitNote}</span>`]);
  const pr = card === null ? null : pullRequestOf(card, view);
  if (!whole && pr !== null && card.pr !== null) facts.push(["Pull request", html`${pr.href === null ? pr.label : ui.outLink({ href: pr.href, label: pr.label })} ${card.pr.state === "open" ? (card.pr.draft ? "a draft" : "open") : card.pr.state}`], ...(card.pr.state === "open" && checksWords(card.checks) !== null ? [["Checks", checksWords(card.checks)]] : []), ...(card.pr.state === "open" && reviewWords(card) !== null ? [["Review", reviewWords(card)]] : []));
  const back = followUpFactText(record?.followUps ?? null, working === null ? null : followUpOf(card, view)?.f ?? null);
  if (back !== null) facts.push(["Follow-ups", back]);
  const spent = record ?? null;
  if (!whole && spent !== null && ((Number.isSafeInteger(spent.spentMicros) && spent.spentMicros > 0) || spent.creditMicros > 0)) facts.push(["Spent on it", html`<span>${withCreditHtml(spent.spentMicros, spent.creditMicros)}${workSpentTail(spent)}</span>`]);
  const road = roadmap;
  if (road !== null) {
    facts.push(["On the roadmap", road.lane === null ? "not in Now or Next" : html`<a class="link" href="${hrefTo(view, "project-roadmap", { id: road.project })}">${cap(road.lane)}, in ${road.project}</a>`]);
  }
  return facts;
}

/** What pi is doing: the steps its skill declares, or the phases pi named, with where they come from; null with neither. */
export function stepsPart(step, project) {
  if (step === null || step.list === null) return null;
  const d = step.declared;
  // The card's words for a project's own skill; the run page's for one the host keeps, which names where.
  const own = d !== null && d.source === "repository" && project !== null;
  const where = d === null ? "The phases pi named for this run." : `${own ? `The steps ${project}'s ${d.skill} skill declares in its SKILL.md${typeof d.commit === "string" ? `, at ${d.commit.slice(0, 7)}` : ""}.` : `The steps ${d.skill} declares, read from ${stepsFileText(d)}.`} pi says which one it is on.`;
  // Each step's mark and, for a reader that hears neither it nor its colour, its word.
  const row = { done: ["wf-step--done", "done"], now: ["wf-step--now", "running"], next: ["wf-step--next", "minus"] };
  return html`<h3 class="wf-h3">${TASK_WORDS.doing}</h3><p class="wf-hint">${where}</p><ol class="wf-steps">${step.list.map((x) => html`<li class="wf-step ${row[x.state][0]}"${x.state === "now" ? html` aria-current="step"` : null}>${ui.icon(row[x.state][1], { size: "sm" })}<span>${x.name}<span class="sr">, ${STEP_STATE_WORDS[x.state]}</span></span></li>`)}</ol>`;
}

/**
 * Message pi where the run takes a message now, and Cancel, each the run page's own action; a waiting task's are its card's
 * Start now and the queue's Cancel. `cancel` is the Cancel button's word where a page says more than the panel has room for.
 */
export function actsOf(card, view, { cancel = TASK_WORDS.cancel } = {}) {
  const working = card?.lane === "work" ? card.jobs[0] : null;
  const acts = [];
  if (canAct(view) && working !== null && RUN_ID_RE.test(working)) {
    const row = activeRow(view, working);
    if (row?.steer === true && row.steerOpen === true) acts.push(ui.btn({ href: `${hrefTo(view, "run", { id: working })}#p-chat`, kind: ["sm"], icon: "steer", label: TASK_WORDS.message }));
    if (row !== null) acts.push(ui.actForm({ action: "cancel-active", hidden: [["jobId", working]], label: cancel, kind: ["sm", "danger"], icon: "cancel" }));
  } else if (canAct(view) && card?.lane === "line" && reportedOf(card, view) === null) {
    const row = waitingRow(view, card.waits[0]);
    const start = row === null ? null : waitActionsOf(row).find((a) => a.action === "start-now");
    if (start) acts.push(ui.actForm({ action: start.action, hidden: start.fields, label: start.label, kind: ["sm"], icon: "play" }));
    if (row !== null && row.attemptsMade === 0 && row.stalled === 0 && row.recovery !== true && row.schedulerNext !== true && typeof row.queue === "string") acts.push(ui.actForm({ action: "cancel-queued", hidden: [["jobId", row.jobId], ["queue", row.queue]], label: cancel, kind: ["sm", "danger"], icon: "cancel" }));
  }
  return acts;
}

/** Under the hood, folded: the run, its machine, its model and its session; null where none is known. */
export function hoodOf(view, item, { card, record, run, runId }) {
  const s = view.data?.snapshot ?? null;
  const parts = itemParts(item);
  const working = card?.lane === "work" ? card.jobs[0] : null;
  const hood = [];
  if (runId !== null) hood.push(["Run", html`<a class="link" href="${hrefTo(view, "run", { id: runId })}"><span class="code">${runId}</span></a>${Number.isSafeInteger(run?.attempt) ? ` · attempt ${run.attempt}` : null}`]);
  if (typeof run?.host === "string") {
    const sl = slotsOf(hostRowOf(view, run.host), Boolean(s?.queue?.fleetDegraded));
    hood.push(["Machine", html`${run.host}${typeof run.backend === "string" ? `, ${run.backend}` : null}${working !== null && sl.unknown === null && sl.total !== null ? ` · ${count(sl.run + sl.hold)} of ${count(sl.total)} slots busy` : null}`]);
  }
  const model = [run?.provider, run?.model].filter((v) => typeof v === "string" && v !== "").join("/");
  if (model !== "") hood.push(["Model", html`<span class="code">${model}</span>`]);
  // Issue #1240: the council of what it asks, whose own page has its votes and its job; an agent's copy names no project of one.
  const council = councilRequests(view, item).map((p) => p.council).find((c) => typeof c.project === "string" && typeof c.jobId === "string");
  const settled = settledHere(view)[0] ?? null;
  if (council === undefined && settled !== null) hood.push(["Council run", html`<a class="link" href="${councilHref(settled.project, settled.id)}"><span class="code">${settled.jobId ?? "its votes"}</span></a>`]);
  if (council) hood.push(["Council run", html`<a class="link" href="${councilHref(council.project, council.id)}"><span class="code">${council.jobId}</span></a>`]);
  if (parts !== null && (card?.type ?? record?.type) === "issue") hood.push(["Session", html`<span class="code">pi/issue-${parts.number}</span>`]);
  return hood.length === 0 ? null : html`<details class="wf-fold"><summary>${ui.icon("chev-r", { size: "sm" })}<b>${TASK_WORDS.hood}</b><span>${TASK_WORDS.hoodSub}</span></summary><div class="wf-fold__b"><dl class="wf-props">${hood.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl></div></details>`;
}
