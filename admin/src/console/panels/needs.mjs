/**
 * Tasks > Needs you (issue #1357, the WorkRequests card), at `/parked`: everything that waits for a person, most urgent
 * first, then what the council holds, what pi-dispatch checked itself, how a request gets here and every state one can be in.
 *
 * ONE LIST. The rows are the Needs you items Home draws five of (`overview.mjs` `needsItemsOf`, in `needsYouOrder`'s order),
 * what the board's Needs you lane holds that nobody asked among them (issue #1309): a run the setup refused, follow-ups that
 * stopped, failed checks, a conflict, a merge left to a person. Nothing here decides what needs a person, and the count is
 * `needsCountOf`'s, the number Home, the sidebar's badge and the board say too.
 *
 * A PAGE AT A TIME. A request's words are read for the rows drawn and no others, so the list is drawn `NEEDS_ROWS` to a page
 * (`needsPageOf`, which the load asks too) and says which of how many it draws: `?part=2` is the next, with no script.
 *
 * ONE ACTION A ROW (the card). What answers a request in words is on its task, which its reference and Answer open
 * (`askHref`); a row's own forms are the ones a press answers (Approve, Decline, Retry, Resume), each through its preview,
 * which opens above the rows with the row that asked ringed (`data-slot-above`): never in a cell, and never a page away.
 *
 * WHAT A ROLE SEES (REQ-CONSOLE-SECURITY (l)). An operator reads a request's own words, quoted, cut here and whole on its
 * task. A viewer, and an agent's page, read each row's mark, reference, kind, priority, how many it blocks and how long it
 * has waited, pi-dispatch's own words for what it raises itself, and no button.
 */
import { answerFirstText } from "@edgehero/pi-dispatch/approval-first";
import { isTodo } from "@edgehero/pi-dispatch/question-todo";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { choicesShown, choiceShown } from "@edgehero/pi-dispatch/council-record";
import { councilKindWord } from "../../council-view.mjs";
import { DECIDE_NOW_TEXT, ENDED, FLAGGED_VIEWER_TEXT, councilFactHtml, choiceHtml, councilHref, councilOutcomeText, councilRefText, councilSettingsHref, decideNowForm, isSet, keyWords, labelsOf, lastVotes, saidNoText, setAnswerText, settledBy, standsText, unshownText } from "../council-part.mjs";
import { backText } from "../../council-door.mjs";
import { NEED_CHECK_UNREAD, NEED_GROUP_WORDS, NEED_FLAGGED, NEED_KINDS, NEED_READ_ONLY_TEXT, approvalEndForm, endWords, endsOf, firstEvidence, heldHostsText, heldImagesText, itemMark, itemWordOf, linkedTask, markHtml, needsYouOrder, NEEDS_YOU_HELP } from "../needs-you.mjs";
import { hrefOf } from "../addresses.mjs";
import { workItemOfRun } from "../../work-view.mjs";
import { forgeLinkOf } from "../../read-model.mjs";
import { FORGE_LABELS, docsHref, shortRef } from "../../words.mjs";
import { RUN_ID_RE, canAct, count, moneyHtml, plural, snapshotMissingText, waitingFloor, clockHtml, timeHtml, waitHtml } from "./common.mjs";
import { usd2 } from "../../panel.mjs";
import { answererNotes, draftHref, draftLine } from "./answerer.mjs";
import { fileTrouble } from "./config.mjs";
import { COUNCILS_UNREAD_TEXT, askHref, hrefTo, needsCountOf, needsItemsOf, needTabsOf, needsNotes, needsOf, projectsByJob, waitingOf, waitingTail } from "./overview.mjs";
import { QUESTION_EXPIRY_DAYS, expiryFromText, questionStateText, verdictOf } from "./parked.mjs";
import { comesFirst } from "../pause-part.mjs";
import { CHANGE_WORDS } from "../protected-change-part.mjs";
import { decisionsNote, decisionsWait } from "./goal-decisions.mjs";
import { isProtectedChange } from "../../protected-change-view.mjs";
import { TODO_WORDS, todoBackText, todoReportedText, todoReturnedHtml } from "../todo-part.mjs";

/** How many rows a page of the list draws, and so how many requests one load reads the words and the checks of. */
export const NEEDS_ROWS = 20;
/** How many characters of a request's words, a cue or a reason a row draws; the rest is on its task. */
export const NEEDS_WORDS = 160;
/** How many requests the projects' councils have are drawn, the most urgent first, and so how many one load reads the words of. */
export const NEEDS_COUNCIL_ROWS = 10;
/** How many questions being answered now are named before the rest are counted. */
const ANSWERING_NAMED = 5;

/** The page's own words, the WorkRequests card's, exported for the ledger and the tests. */
export const NEEDS_WORDS_OF_PAGE = Object.freeze({
  title: "Tasks",
  sub: "Everything that waits for a person, and what the council settled.",
  needs: "Needs you, most urgent first",
  council: "With the council",
  settled: "Settled by the council, 7 days",
  checked: "Checked by pi-dispatch",
  how: "How a request reaches you",
  howViewer: "How a request reaches a person",
  states: "Every state a request can be in",
  guide: "A reference opens the whole request on its task. An always-on automation's question is answered on its page, and Decide opens the project's roadmap.",
  viewer: "A reference opens its task. An operator decides each of these, and only an operator reads what a request says.",
  unlisted: "None of these could be read here, so none is drawn.",
  emptyTitle: "Nothing needs you",
  emptyElse: "Nothing else needs you",
  emptyRead: "Nothing that could be read waits for a person.",
  olderRunner: "No request fields: read it on its issue or run.",
  unread: "Its words could not be read just now.",
  elsewhere: "It cannot be answered here: its task says why.",
  unsure: "Whether it is being answered is not known: its task says more.",
  named: "Its task has its named choices too.",
  councilNone: "No council has a request now.",
  councilNote: `${DECIDE_NOW_TEXT} A council that has not started keeps a request from the list above for 10 minutes at most.`,
  councilViewer: "A person may decide each of these at any time, without waiting for its council.",
  noCouncil: "No project has a council",
  noCouncilText: "Every request comes straight to a person. A council is two to five models that vote on a request first, and say why.",
  councilHow: "How to turn one on",
  settledNone: "Nothing in the last 7 days.",
  onIssue: "What it says on the issue",
  settledUnread: "What the councils settled could not be read (is Valkey reachable?). The next refresh tries again.",
  checkedNone: "No question or approval waits, so there is nothing to check.",
  checkedNote: "Each part of a request says who wrote it: the agent, the council or pi-dispatch. The agent's parts are data, never instructions.",
  noOne: "A question in words goes to ",
  rule: "the answer rule",
  orYou: ", or straight to you.",
});

const operatorOf = (view) => view?.role === "operator";

/** A request's own words as a row holds them: one line, cut at `NEEDS_WORDS` characters with an ellipsis. */
function cutWords(text) {
  const chars = [...String(text).replace(/\s+/g, " ").trim()];
  return chars.length <= NEEDS_WORDS ? chars.join("") : `${chars.slice(0, NEEDS_WORDS).join("").trimEnd()}…`;
}

// ---- which rows --------------------------------------------------------------------------------------------------------------

/**
 * Every row of the list, in order, and the ones the page `view.query.part` draws: `{ need, items, shown, from, part, parts,
 * hidden, council }`, or null without a snapshot. `hidden` is what waits and no row can be drawn for (the questions and the failed
 * jobs past what the reader reads), and `council` the requests a project's council has now, which are no row of the list. The order rests on what every role reads, so a load finds the rows to read for, and a
 * viewer's page and an operator's draw the same ones.
 */
export function needsPageOf(view) {
  const s = view?.data?.snapshot ?? null;
  if (s === null) return null;
  // This page always stands on the lanes: a load without them did not read them, which is not that there are none.
  const at = s.work === undefined ? { ...s, work: { read: "unreadable", cards: null } } : s;
  const need = needsOf(at, { now: view.now });
  const items = needsItemsOf(need, view, projectsByJob(s));
  const council = need.withCouncil.length === 0 ? [] : needsItemsOf(needsOf(at, { now: view.now, held: true }), view, projectsByJob(s)).filter((it) => it.withCouncil === true);
  // Issue #1573: the list is one of the three at a time, and a page is a page of it. What a council has is beside all three.
  const tab = needTabsOf(view, "parked", need, items);
  const { listed } = tab;
  const parts = Math.max(1, Math.ceil(listed.length / NEEDS_ROWS));
  const part = Math.min(parts, Number.isSafeInteger(view.query?.part) ? view.query.part : 1);
  const from = (part - 1) * NEEDS_ROWS;
  const hidden = need.questionsMore + Math.max(0, need.failedJobs - need.failedRows.length);
  return { need, items, tab, listed, shown: listed.slice(from, from + NEEDS_ROWS), from, part, parts, hidden, council };
}

/** What a load reads for the page it draws (`pages.mjs`): the requests among its rows, by run, by store and by automation. */
export function needsReads(snapshot, query, now) {
  const page = needsPageOf({ role: "viewer", now, query, data: { snapshot } });
  const rows = (page?.shown ?? []).map((it) => it.request).filter((p) => p !== null && typeof p === "object");
  const first = page === null ? null : firstRequest(page);
  const all = first === null || rows.includes(first.request) ? rows : [...rows, first.request];
  const ids = (list) => [...new Set(list.filter((id) => /^[a-f0-9]{64}$/.test(id ?? "")))];
  // The words of what a council has, read beside the rows': nothing of one can be answered there, so no check is made of it.
  const worded = [...all, ...(page?.council ?? []).slice(0, NEEDS_COUNCIL_ROWS).map((it) => it.request)];
  return {
    runs: new Set(all.map((p) => p.jobId).filter((id) => typeof id === "string")),
    questions: ids(worded.filter((p) => p.reason !== "awaiting-approval" && typeof p.resident !== "string").map((p) => p.question?.id)),
    approvals: ids(worded.filter((p) => p.reason === "awaiting-approval").map((p) => p.approval?.requestId)),
    // The approval the Checked panel says the end of: one, whichever page its row is on.
    ends: first?.kind === "approval" ? ids([first.request.approval?.requestId]) : [],
    residents: ids(all.filter((p) => typeof p.resident === "string" && p.question?.state === "open").map((p) => p.question?.id)),
  };
}

/** The most urgent question or approval a run asked, on whichever page its row is: the one pi-dispatch's own facts are about. */
const firstRequest = (page) => page.items.find((it) => it.kind === "question" || it.kind === "approval") ?? null;

// ---- one row -----------------------------------------------------------------------------------------------------------------

/** How long a row has waited, as the column's duration, with what began it and when on hover; a dash where that is not known. A
 * failing doctor's time is its last check, not since when it fails, so it says so, as an age. */
function waitedHtml(it, now) {
  if (!Number.isFinite(it.at)) return html`<span title="Since when is not known">-</span>`;
  const since = NEED_KINDS[it.kind]?.since ?? "Since";
  return it.kind === "doctor" ? html`checked ${timeHtml(it.at, now, { since })}` : waitHtml(it.at, now, { since });
}

/** What a row says: `{ says, notes }`, the notes a smaller line each, its kind among them. */
function saysOf(it, view) {
  const word = itemWordOf(it, !operatorOf(view));
  const request = NEED_KINDS[it.kind]?.request === true;
  if (!request) {
    // The kinds a task in a lane is raised for say what they are in their own sentence, as the card's setup problem does.
    const named = ["setup", "checks-failed", "conflict", "merge-left", "follow-ups-stopped", "task-end", "task-ended"].includes(it.kind) ? null : word;
    return { says: it.say, notes: [named, it.flagged !== true ? null : operatorOf(view) ? NEED_FLAGGED : FLAGGED_VIEWER_TEXT, it.saysMore ?? null] };
  }
  const draft = it.request ? draftLine(view, it.request) : null;
  const state = questionStateText(it.request);
  if (!operatorOf(view)) return { says: null, notes: [word, it.beside ?? null, state, it.said ?? null, draft?.text ?? null] };
  const words = typeof it.lead === "string" && it.lead !== "" && it.quote ? `“${cutWords(it.lead)}”` : null;
  const unread = it.unread ? NEEDS_WORDS_OF_PAGE.unread : null;
  if (it.kind === "resident-question") return { says: words ?? it.lead, notes: [word, unread] };
  // Why it cannot be answered from here is a sentence or two, the planner's own: its task draws it whole.
  const check = checkOf(it, view);
  const stuck = !canAct(view) ? null : endsOf(check) !== null ? endWords(check).short : typeof check?.refusal === "string" ? NEEDS_WORDS_OF_PAGE.elsewhere : it.request?.question?.mode !== "fresh" && !isTodo(it.request?.question) && verdictOf(it.request).mode !== "reply" ? NEEDS_WORDS_OF_PAGE.unsure : null;
  const none = words === null && unread === null ? NEEDS_WORDS_OF_PAGE.olderRunner : null;
  const flagged = it.flagged === true ? NEED_FLAGGED : null;
  const unjudged = canAct(view) && check?.unreachable === true ? NEED_CHECK_UNREAD : null;
  // Approve and Decline are the row's own; a choice the run named beside them is on its task.
  if (it.kind === "approval") return { says: it.title, notes: [isProtectedChange(it.request) ? word : null, words, flagged, it.beside ?? null, unread, stuck, unjudged, it.named > 0 && stuck === null ? NEEDS_WORDS_OF_PAGE.named : null] };
  // Issue #1571: one that cannot be answered yet says what comes first, and nothing of an answer or of a draft.
  const first = canAct(view) ? comesFirst(it.request, view) : null;
  // Issue #1470: a To do's own line says how far it is and by when, under what it asks; on the day it waited for it says that first.
  if (isTodo(it.request?.question)) {
    const todo = it.todoOf?.words ?? null;
    return { says: words ?? "To do.", notes: [todoReturnedHtml(it.request.question, todo, view.now) ?? todoBackText(it.request.question, todo, view.now), it.stands ?? null, typeof todo?.for === "string" ? `For ${todo.for}` : null, unread, it.beside ?? null, state, first === null ? null : answerFirstText(first, { report: true })] };
  }
  return { says: words ?? `${it.title}.`, notes: [word, flagged, unread ?? none, it.beside ?? null, state, ...(first !== null ? [answerFirstText(first)] : [stuck, unjudged, draft?.text ?? null])] };
}

/** The planner's check of a request's run this load read, or null. */
function checkOf(it, view) {
  const checks = view.data?.parkedChecks;
  const id = it.request?.jobId;
  return checks !== null && typeof checks === "object" && typeof id === "string" && Object.hasOwn(checks, id) ? checks[id] : null;
}

/** How a row's priority reads: the request's own word, normal where it named none. */
const prioOf = (it) => (["blocking", "high", "low"].includes(it.prio) ? it.prio : "normal");

/** What a row holds up: a request's references to an operator, how many to anyone else; the jobs behind a wait. */
function blocksOf(it, view) {
  if (NEED_KINDS[it.kind]?.request !== true) return it.holds ?? "nothing";
  if (operatorOf(view) && Array.isArray(it.blockRefs)) return html`${it.blockRefs.map((ref, i) => html`${i > 0 ? ", " : null}<span${shortRef(ref) === ref ? null : html` title="${ref}"`}>${shortRef(ref)}</span>`)}`;
  // An always-on automation's question names nothing it holds up; a request of an older runner did not say.
  if (it.kind === "resident-question") return "nothing";
  const n = it.request?.request?.blocks;
  return !Number.isSafeInteger(n) ? "not said" : n === 0 ? "nothing" : plural(n, "item");
}

/** A row's one action (the card): what answers it, or where that is. None for a viewer. */
function actsOf(it, view, solid) {
  if (!operatorOf(view)) return null;
  if (it.kind === "question" || it.kind === "approval") {
    const at = askHref(view, it.request);
    const open = at === null ? null : ui.btn({ href: at, kind: ["sm"], icon: "chev-r", label: "Open" });
    // A console that takes no change keeps the way to read it, and offers no answer whatever its load holds.
    if (!canAct(view)) return open;
    // Issue #1470: Done… opens its task with that choice picked; the other two are beside it there. One whose report's run did not
    // start leads to that report, which goes again as it is.
    const back = it.request?.question?.returned !== undefined;
    if (isTodo(it.request?.question)) return it.todoOf?.act !== true ? open : ui.btn({ href: it.todoOf.href(back ? "again" : "done"), kind: solid && it.todoOf.words !== null ? ["sm", "answer"] : ["sm"], icon: back ? "rerun" : "done", label: back ? TODO_WORDS.sendAgain : TODO_WORDS.more });
    const check = checkOf(it, view);
    const fresh = it.request.question?.mode === "fresh";
    if (it.kind === "approval") {
      if (endsOf(check) !== null) return approvalEndForm(endsOf(check));
      // Issue #1571: a change to a protected file is approved under its lines, on its task.
      const see = !isProtectedChange(it.request) || at === null ? null : ui.btn({ href: at, kind: solid ? ["sm", "answer"] : ["sm"], icon: "eye", label: CHANGE_WORDS.see });
      if (see !== null && check?.ok !== true) return see;
      if (check?.ok !== true) return open;
      const raise = it.request.approval?.action === "budget-raise" ? it.limits?.raiseMicros ?? null : null;
      const decide = (decision, btn) => html`<form class="act" data-action="parked-answer" autocomplete="off"><input type="hidden" name="jobId" value="${it.request.jobId}"><input type="hidden" name="decision" value="${decision}">${btn}</form>`;
      return html`${see ?? decide("approve", ui.btn({ type: "submit", kind: ["sm"], icon: raise === null ? "done" : "spend", label: raise === null ? "Approve" : `Approve ${usd2(raise)}` }))}${decide("decline", ui.btn({ type: "submit", kind: ["sm", "ghost"], label: "Decline" }))}`;
    }
    if (comesFirst(it.request, view) !== null) return at === null ? null : ui.btn({ href: at, kind: ["sm"], icon: "chev-r", label: "Open its task" });
    // A fresh question is answered on its record, so one whose record was not read can only be looked at.
    if (typeof check?.refusal === "string" || (fresh ? it.request.question.state !== "open" : verdictOf(it.request).mode !== "reply")) return open;
    const drafted = draftLine(view, it.request)?.draft === true;
    const href = drafted ? draftHref(view, it.request) : at;
    return href === null ? null : ui.btn({ href, kind: solid ? ["sm", "answer"] : ["sm"], icon: drafted ? "edit" : "comment", label: drafted ? "Open the draft" : "Answer" });
  }
  if (it.kind === "resident-question" && !canAct(view)) return it.pageHref ? ui.btn({ href: it.pageHref, kind: ["sm"], icon: "chev-r", label: "Open its page" }) : null;
  if (it.kind === "resident-question") return !it.answerHref ? null : html`${ui.btn({ href: it.answerHref, kind: solid ? ["sm", "answer"] : ["sm"], icon: "comment", label: "Answer" })}${it.pageHref ? ui.btn({ href: it.pageHref, kind: ["sm", "ghost"], icon: "chev-r", label: "Its page" }) : null}`;
  return it.act ?? it.acts ?? null;
}

/** A row's reference, which opens what it is about. */
function refOf(it, view) {
  const href = it.kind === "question" || it.kind === "approval" ? askHref(view, it.request) : it.rowHref ?? it.refHref ?? null;
  const title = typeof it.refTitle === "string" && it.refTitle !== it.ref ? html` title="${it.refTitle}"` : null;
  return href === null ? html`<b${title}>${it.ref}</b>` : html`<a class="link" href="${href}"${title}>${it.ref}</a>`;
}

/** What a row is about on its forge, `{ kind, target }`, or null: a machine, a subscription and a roadmap are on none. */
function forgeItemOf(it) {
  const kind = it.request?.kind ?? it.forge ?? null;
  const target = it.request?.target ?? it.target ?? null;
  return Object.hasOwn(FORGE_LABELS, kind ?? "") && typeof target === "string" && target !== "" && (it.kind !== "resident-question" || it.linkedRef) ? { kind, target } : null;
}

const repoOf = (target) => target.replace(/[#!][0-9]+$/, "").toLowerCase();
/** The short repository names two of the list's repositories share, or one repository on two forges. */
function sharedNames(items) {
  const by = new Map();
  for (const at of items.map(forgeItemOf)) if (at !== null) by.set(repoOf(shortRef(at.target)), (by.get(repoOf(shortRef(at.target))) ?? new Set()).add(`${at.kind} ${repoOf(at.target)}`));
  return new Set([...by].filter(([, repos]) => repos.size > 1).map(([name]) => name));
}

/** A row's way to its issue or pull request on its forge, for every role: the whole reference where the short one is shared. */
function forgeNote(it, view, shared) {
  const at = forgeItemOf(it);
  if (at === null) return null;
  const whole = shared.has(repoOf(shortRef(at.target)));
  const label = `${whole ? `${at.target} on` : "On"} ${FORGE_LABELS[at.kind]}`;
  const href = forgeLinkOf(at, view.data?.env ?? view.env ?? {});
  try {
    if (typeof href === "string") return ui.outLink({ href, label });
  } catch {
    // A link the kit would not write as a browser reads it back: the words alone.
  }
  return whole ? label : null;
}

function rowHtml(it, view, solid, shared) {
  const said = saysOf(it, view);
  const says = said.says;
  const action = operatorOf(view) ? [linkedTask(it), it.result, firstEvidence(it)] : [];
  const notes = [...said.notes, ...action, forgeNote(it, view, shared)];
  const acts = actsOf(it, view, solid);
  return html`<tr data-slot-here><td>${itemMark(it, { viewer: !operatorOf(view) })}</td><td><span class="wt__t">${refOf(it, view)}${says === null ? null : html` ${says}`}${notes.filter((n) => n !== null && n !== undefined).map((n) => html`<small>${n}</small>`)}</span></td><td>${prioOf(it)}</td><td><span class="wt__r">${blocksOf(it, view)}</span></td><td>${waitedHtml(it, view.now)}</td><td>${acts === null ? null : html`<div class="tk__acts">${acts}</div>`}</td></tr>`;
}

// ---- the panels ---------------------------------------------------------------------------------------------------------------

const cardHtml = (title, sub, body, help = null) => html`<div class="wf-card"><div class="wf-card__h"><h2>${title}</h2>${help === null ? null : ui.tip(help)}${sub === null ? null : html`<span class="wf-card__sub">${sub}</span>`}</div>${body}</div>`;
const note = (body) => html`<p class="wf-sys__l">${body}</p>`;
const tile = (mark, title, text) => html`<article class="stt">${mark}<div><b>${title}</b><p>${text}</p></div></article>`;
const NO_MARK = ui.mark();
const READY_MARK = ui.mark("ready");

/** What the cards of this page define behind their ? (issue #1325): Needs you's own words are the ones Home's card has. */
const SETTLED_HELP = Object.freeze({ what: "In shadow", body: "A council records what it would have settled, and the choice stays a person's. The count beside it is how often the same council would have chosen the same.", docs: "docs/council.md#where-you-see-it" });
const howHelp = (operator) => ({ what: operator ? "Always yours" : "Always a person's", body: `Security, money over the declared cap, a request with no named choices and a flagged one always come to ${operator ? "you" : "a person"}, whatever a council may decide.`, docs: "docs/council.md#when-a-request-has-no-kind" });

/** The questions a run is answering now: off the list, since nobody waits for a person, and named with the run that has them. */
function answeringNote(view) {
  const all = (Array.isArray(view.data.snapshot?.parked) ? view.data.snapshot.parked : []).filter((p) => p && p.answered !== true && typeof p.answering === "string");
  // Issue #1470: a To do that was reported is said as that, with who sent it to an operator.
  const todos = all.filter((p) => isTodo(p.question));
  const reported = todos.length === 0 ? null : note(html`${todos.slice(0, ANSWERING_NAMED).map((p, i) => { const at = askHref(view, p); const ref = shortRef(p.target); return html`${i > 0 ? " " : null}${at === null ? ref : html`<a class="link" href="${at}">${ref}</a>`}: ${todoReportedText(operatorOf(view) ? p.answeringBy ?? null : null).replace(/^R/, "r")}.`; })}${todos.length > ANSWERING_NAMED ? ` And ${count(todos.length - ANSWERING_NAMED)} more.` : null}`);
  const rows = all.filter((p) => !todos.includes(p));
  if (rows.length === 0) return reported;
  const named = rows.slice(0, ANSWERING_NAMED).map((p, i) => {
    const at = askHref(view, p);
    const ref = typeof p.target === "string" && p.target !== "" ? shortRef(p.target) : String(p.jobId ?? "-");
    const run = RUN_ID_RE.test(p.answering) ? html`<a class="link code" href="${hrefTo(view, "run", { id: p.answering })}">${p.answering}</a>` : html`<span class="code">${p.answering}</span>`;
    return html`${i > 0 ? ", " : null}${at === null ? ref : html`<a class="link" href="${at}">${ref}</a>`} by ${run}`;
  });
  return html`${note(html`Being answered now: ${named}${rows.length > named.length ? ` and ${count(rows.length - named.length)} more` : null}.`)}${reported}`;
}

/** `p-wrq-needs`: the list, a page of it, and under it what it cannot show. */
export function needsList(view) {
  const page = needsPageOf(view);
  if (page === null) return cardHtml(NEEDS_WORDS_OF_PAGE.needs, null, note(snapshotMissingText(view)));
  const s = view.data.snapshot;
  const { need, items, tab, listed, shown, from, part, parts, hidden } = page;
  // What the list stands on and could not read: then its count is a floor, and an empty list says nothing of "nothing".
  const lanes = s.work?.read ?? null;
  const short = need.unread.length > 0 || lanes !== "whole";
  // The one number (`needsCountOf`), as Home, the badge and the board say it; none where the questions were not read.
  const counted = needsCountOf(need);
  const total = counted?.count ?? items.length + hidden;
  const under = html`${decisionsNote(view)}${answeringNote(view)}${needsNotes(s, view, need, listed, listed.length, { whole: true, on: tab.on })}${answererNotes(view).map(note)}`;
  if (total === 0) {
    const body = short ? note(NEEDS_WORDS_OF_PAGE.emptyRead) : tile(READY_MARK, decisionsWait(s) ? NEEDS_WORDS_OF_PAGE.emptyElse : NEEDS_WORDS_OF_PAGE.emptyTitle, `${decisionsWait(s) ? "Nothing else" : "All clear. Nothing"} waits for a person${waitingTail(s, view)}.`);
    return cardHtml(NEEDS_WORDS_OF_PAGE.needs, short ? "not known" : "0", html`${body}${under}`);
  }
  // One solid button a card: the most urgent row's Answer, on the first page.
  const shared = sharedNames(items);
  const rows = shown.map((it, i) => rowHtml(it, view, part === 1 && i === 0, shared));
  // The two heads with no words are named by attribute: hidden text in a cell stands outside the box that scrolls the table, and
  // pushed a phone's page 22 px aside.
  const table = rows.length === 0 ? note(tab.inTab > 0 ? NEEDS_WORDS_OF_PAGE.unlisted : NEED_GROUP_WORDS[tab.on].none) : html`<div class="wt-wrap" role="region" aria-label="Everything that waits for a person" tabindex="0" data-slot-above><table class="wt"><thead><tr><th scope="col" aria-label="What it is"></th><th scope="col">Request</th><th scope="col">Priority</th><th scope="col">Blocks</th><th scope="col">Waiting</th><th scope="col" aria-label="What you can do"></th></tr></thead><tbody>${rows}</tbody></table></div>`;
  const to = (n) => (n < 1 || n > parts ? null : hrefTo(view, "parked", { kind: tab.on, ...(n === 1 ? {} : { part: n }) }) ?? `/parked?kind=${tab.on}${n === 1 ? "" : `&part=${n}`}`);
  const pager = parts === 1 ? null : html`<div class="wf-card__h"><span class="wf-card__sub">${count(from + 1)} to ${count(from + shown.length)} of ${count(listed.length)}</span><span class="wf-card__end">${ui.pager({ newer: to(part - 1), older: to(part + 1), newerLabel: "More urgent", olderLabel: "Less urgent" })}</span></div>`;
  const guide = !operatorOf(view) ? NEEDS_WORDS_OF_PAGE.viewer : canAct(view) ? NEEDS_WORDS_OF_PAGE.guide : `${NEED_READ_ONLY_TEXT} A reference opens its task.`;
  return cardHtml(NEEDS_WORDS_OF_PAGE.needs, counted === null ? "not known" : `${counted.atLeast ? "at least " : ""}${plural(total, "request")}`, html`${tab.tabs}${table}${pager}${under}${note(guide)}`, NEEDS_YOU_HELP);
}

/** Whether a project of the file has a council that votes; null where the file was not read, and an agent's copy says the mode alone. */
function anyCouncil(s) {
  const file = s?.projects;
  if (file?.unset === true) return false;
  if (!file || file.unreadable || file.invalid || !Array.isArray(file.projects)) return null;
  return file.projects.some((p) => p?.council && p.council.mode !== "off");
}
const tableOf = (label, heads, rows) => html`<div class="wt-wrap" role="region" aria-label="${label}" tabindex="0" data-slot-above><table class="wt"><thead><tr>${heads.map(([words, name]) => html`<th scope="col"${name ? html` aria-label="${name}"` : null}>${words}</th>`)}</tr></thead><tbody>${rows}</tbody></table></div>`;

/** `p-wrq-council`: the requests a project's council has now, each with its votes so far and Decide now, which gives it to a person. */
export function needsCouncil(view) {
  const page = needsPageOf(view);
  if (page === null) return cardHtml(NEEDS_WORDS_OF_PAGE.council, null, note(snapshotMissingText(view)));
  const s = view.data.snapshot;
  if (page.council.length === 0) {
    if (page.need.unread.includes("parked") || page.need.councilsUnread) return cardHtml(NEEDS_WORDS_OF_PAGE.council, "not known", note(COUNCILS_UNREAD_TEXT));
    if (anyCouncil(s) !== false) return cardHtml(NEEDS_WORDS_OF_PAGE.council, "0", note(NEEDS_WORDS_OF_PAGE.councilNone));
    const how = operatorOf(view) ? docsHref("docs/council.md#turn-it-on") : null;
    return cardHtml(NEEDS_WORDS_OF_PAGE.council, null, html`<article class="stt">${NO_MARK}<div><b>${NEEDS_WORDS_OF_PAGE.noCouncil}</b><p>${NEEDS_WORDS_OF_PAGE.noCouncilText}</p>${how === null ? null : html`<div class="tk__acts">${ui.outLink({ href: how, label: NEEDS_WORDS_OF_PAGE.councilHow })}</div>`}</div></article>`);
  }
  const shown = page.council.slice(0, NEEDS_COUNCIL_ROWS);
  const rows = shown.map((it) => {
    const words = operatorOf(view) ? (typeof it.lead === "string" && it.lead !== "" && it.quote ? `“${cutWords(it.lead)}”` : it.kind === "approval" ? it.title : null) : null;
    const votes = standsText(it.council, view.now);
    const href = typeof it.council.project === "string" ? councilHref(it.council.project, it.council.id) : null;
    return html`<tr data-slot-here><td><span class="wt__t">${refOf(it, view)}${words === null ? null : html` ${words}`}<small>${itemWordOf(it, !operatorOf(view))}</small></span></td><td><span class="wt__r">${href === null ? votes : html`<a class="link" href="${href}">${votes}</a>`}</span></td><td>${canAct(view) ? html`<div class="tk__acts">${decideNowForm(it.council)}</div>` : null}</td></tr>`;
  });
  const more = page.council.length - shown.length;
  return cardHtml(NEEDS_WORDS_OF_PAGE.council, count(page.council.length), html`${tableOf("The requests a council has", [["Request"], ["Votes so far"], ["", "What you can do"]], rows)}${more === 0 ? null : note(`${plural(more, "more request")} ${more === 1 ? "is" : "are"} with a council.`)}${note(canAct(view) ? NEEDS_WORDS_OF_PAGE.councilNote : NEEDS_WORDS_OF_PAGE.councilViewer)}`);
}

/**
 * What a person did with a request its council settled, or would have, and how often the two agreed: "a person agreed: web 6 of 10".
 * No record says which person, so nobody reads here that they did it.
 */
function choseHtml(record, tally, labelOf, view) {
  const p = record.person;
  if (settledBy(record)) {
    const run = html`<a class="link" href="${hrefTo(view, "run", { id: record.settled.runId })}">its run</a>`;
    if (p === null) return html`nobody: ${run} went on at ${clockHtml(record.settled.at, view.now)}`;
    return html`said no: ${saidNoText(record)}${record.unstopped === null ? null : html`. No machine has said that ${run} stopped, and it is told again every minute`}`;
  }
  if (p === null) return record.taken ? "a person took it over" : operatorOf(view) ? "waits for you" : "waits for a person";
  if (p.by === null) return ENDED[p.ended] ?? "it ended with no choice";
  const of = tally !== null && tally !== undefined && tally.would > 0 ? `: ${record.project} ${count(tally.agreed)} of ${count(tally.would)}` : "";
  if (isSet(record)) return `a person ${setAnswerText(record)}${of}`;
  return p.agreed === true ? `a person agreed${of}` : html`a person ${p.choice === null ? "answered in other words" : html`chose ${keyWords(p.choice, labelOf)}`}${of}`;
}

/** The rest of Settled, past the rows it draws: how many, and the page of each project's council, which lists its own. */
function moreSettled(got) {
  if (!(got.more > 0)) return null;
  const rest = Array.isArray(got.rest) ? got.rest : [];
  if (rest.length === 0) return note(`${count(got.more)} more in these 7 days.`);
  return note(html`${count(got.more)} more in these 7 days, on ${rest.length === 1 ? "its project's page" : "their projects' pages"}: ${rest.map(([project, n], i) => html`${i === 0 ? null : ", "}<a class="link" href="${councilHref(project)}">${project}'s council</a> (${count(n)})`)}.`);
}

/** `p-wrq-settled`: what the projects' councils settled in the last 7 days, or in shadow would have, and what the person then chose. */
export function needsSettled(view) {
  const title = NEEDS_WORDS_OF_PAGE.settled;
  const s = view.data?.snapshot ?? null;
  if (s === null) return cardHtml(title, null, note(snapshotMissingText(view)));
  const got = view.data.councilsSettled;
  // Which projects have a council is the projects file's to say: where it does not load, nothing here is known, and nothing is none.
  if ((got === undefined || got === null) && anyCouncil(s) === null) return cardHtml(title, "not known", note(fileTrouble(s.projects, "projects file", s) ?? NEEDS_WORDS_OF_PAGE.settledUnread));
  if (got === undefined || got === null) return cardHtml(title, "0", html`${note(NEEDS_WORDS_OF_PAGE.settledNone)}`, SETTLED_HELP);
  if (got.unreachable) return cardHtml(title, "not known", note(NEEDS_WORDS_OF_PAGE.settledUnread));
  const unshown = got.unreadable > 0 ? note(unshownText(got.unreadable)) : null;
  const back = backLines(view, got.back);
  if (got.rows.length === 0) return cardHtml(title, "0", html`${back}${note(NEEDS_WORDS_OF_PAGE.settledNone)}${unshown}`, SETTLED_HELP);
  // An agent's copy holds when each was asked and what it came to, and no choice, project or run.
  const named = got.rows.every((record) => Array.isArray(record.members));
  const rows = got.rows.map((record) => {
    if (!named) return html`<tr><td>${timeHtml(record.at, view.now)}</td><td>${councilOutcomeText(record, view.now)}</td></tr>`;
    const text = operatorOf(view) ? got.texts?.[record.id] ?? null : null;
    const labelOf = labelsOf(text);
    const ref = councilRefText(record.request);
    const href = record.request.item === null ? null : hrefTo(view, "task", { item: record.request.item });
    // One a later release settled may say its choice as what was chosen, not as what it would have: never a word that is not there.
    const key = record.would ?? record.person?.choice ?? record.lean ?? null;
    const set = isSet(record) ? choiceHtml(record, labelOf) : null;
    const votes = set !== null ? record.members.length : lastVotes(record).filter((v) => v.choice === key).length;
    return html`<tr><td><span class="wt__t">${href === null ? html`<b>${ref}</b>` : html`<a class="link" href="${href}" title="${record.request.item.replace(/^[a-z]+:/, "")}">${ref}</a>`}${text?.words ? ` “${cutWords(text.words)}”` : null}<small>${councilKindWord(record.request.kind)}, ${timeHtml(record.endedAt, view.now)}</small></span></td><td><span class="wt__t">${key === null && set === null ? "not known" : html`${record.outcomes.includes("settled") ? null : "would choose "}${set ?? keyWords(key, labelOf)}, ${count(votes)} of ${count(record.members.length)}${record.mode === "shadow" ? ", in shadow" : null}`}${settledBy(record) ? html`<small>${record.person === null ? "nobody was asked" : "a person said no"}</small>` : null}</span></td><td><a class="link" href="${councilHref(record.project, record.id)}">Its votes</a></td><td><span class="wt__t">${choseHtml(record, got.tallies?.[record.id], labelOf, view)}</span></td></tr>`;
  });
  const heads = named ? [["Request"], ["Choice"], ["Council run"], ["A person"]] : [["Asked"], ["What it came to"]];
  return cardHtml(title, got.more > 0 ? `${count(got.rows.length)} of ${count(got.rows.length + got.more)}` : count(got.rows.length), html`${back}${tableOf("What the councils settled", heads, rows)}${moreSettled(got)}${unshown}${named ? onTheIssue(got.rows.find(settledBy) ?? null, operatorOf(view) ? got.texts ?? null : null) : null}`, SETTLED_HELP);
}
/** Each council that decided and is back in shadow by itself (#1241), for 7 days: why, and where a person lets it decide again. */
function backLines(view, back) {
  const person = operatorOf(view) ? "you" : "a person";
  return (Array.isArray(back) ? back : []).map((row) => html`<p class="wf-say tone-attention">${markHtml("fix")} <span><b>${row.project}'s council is back in shadow</b> since ${clockHtml(row.ended.at, view.now)}: ${backText(row, person)}. Every request of ${row.project} comes to ${person} again.${councilSettingsHref(row.project) === null ? null : html` <a class="link" href="${councilSettingsHref(row.project)}">Its settings</a>`}</span></p>`);
}
/** The one fixed comment the worker posts on the issue of what a council settles, for the newest one here. How a person takes over ends it, and that is the automation's (`run.steer`). */
function onTheIssue(record, texts) {
  if (record === null) return null;
  const n = record.members.length;
  // A question's choice goes with its label there, as the worker writes it (`choiceShown`): the label is of the request's words, so only an operator reads it here.
  const label = record.request.kind === "question" ? texts?.[record.id]?.choices.find((c) => c.key === record.would)?.label ?? null : null;
  const set = isSet(record) ? record.questions.map((q) => ({ choice: q.would, label: labelsOf(texts?.[record.id])(q.would, q.key) })) : null;
  return html`<h3 class="wf-h4">${NEEDS_WORDS_OF_PAGE.onIssue}</h3><div class="ny ny--full"><blockquote class="ny__q"><p>The council of project ${record.project} settled ${set === null ? `this request: ${choiceShown(record.would, label)}` : `these questions: ${choicesShown(set)}`} (${count(n)} of ${count(n)}). The run resumes as ${record.settled.runId}.</p><footer>The worker posts it once on ${councilRefText(record.request)}, always in these words: the project, the choice${record.request.kind === "question" && (set === null ? label === null : set.some((c) => c.label === null)) ? " with its label" : ""}, the vote and the run, and then how a person takes over. Never the members' reasons.</footer></blockquote></div>`;
}

/** The asking run's record, where the window of runs the snapshot holds has it. */
function recordOf(s, jobId) {
  if (s.recordDetails instanceof Map) return s.recordDetails.get(jobId) ?? null;
  return (Array.isArray(s.runs) ? s.runs : []).find((r) => r?.jobId === jobId) ?? null;
}

/** What a run an answer starts may hold, from the planner's check (`answerLimitsOf`); its preview says it whole. Nothing where
 * no answer can be given here, and not known where the check, or whether a run is answering it, was not read. */
function holdsText(it, view) {
  if (isTodo(it.request.question)) return "nothing: a person reports it, and the run that then starts has its own limit";
  const fresh = it.request.question?.mode === "fresh";
  if (endsOf(checkOf(it, view)) !== null) return checkOf(it, view).runGone === true ? (checkOf(it, view).reply === false ? "nothing: the run that asked and its saved conversation are gone" : "a reply on its issue or pull request: the run that asked has left the run history") : checkOf(it, view).lost === true ? "nothing: the job that took its answer is gone" : "nothing: its automation changed or moved since pi asked, so nobody can approve it";
  if (typeof checkOf(it, view)?.refusal === "string") return "nothing: it cannot be answered here, and its task says why";
  if (fresh ? it.request.question.state !== "open" : verdictOf(it.request).mode !== "reply" || it.limits === null) return "not known: whether it can be answered here was not read";
  const { limitMicros, raiseMicros = null } = it.limits ?? {};
  if (limitMicros === undefined) return "1 job slot; its preview says how much money";
  const limit = limitMicros === null ? "no limit of its own" : html`up to ${moneyHtml(limitMicros)}, its limit`;
  return it.kind === "approval" && raiseMicros !== null && it.request.approval?.action === "budget-raise" ? html`1 job slot and up to ${moneyHtml(raiseMicros)} if you approve; ${limitMicros === null ? "no limit of its own" : html`up to ${moneyHtml(limitMicros)}`} if you decline` : html`1 job slot and ${limit}`;
}

/** What waits in line behind a request, on its own item. */
function behindHtml(view, it, ref) {
  const w = waitingOf(view.data.snapshot);
  if (w === null) return "not known: the waiting jobs could not be read";
  // An agent's copy of a waiting job leaves out the item it is on, so what waits on this one is not known from it.
  if (w.rows.some((r) => r?.item === undefined)) return "not known here: the waiting jobs' items are not in this copy";
  const item = workItemOfRun(it.request);
  const rows = item === null ? [] : w.rows.filter((r) => r?.item === item && typeof r.jobId === "string" && r.jobId !== it.request.jobId);
  const floor = waitingFloor(w) !== null ? "at least " : "";
  if (rows.length === 0) return floor === "" ? `nothing on ${ref}` : `none found on ${ref}, and one may be missing`;
  const named = rows.slice(0, 3).map((r, i) => html`${i > 0 ? ", " : null}${RUN_ID_RE.test(r.jobId) ? html`<a class="link code" href="${hrefTo(view, "run", { id: r.jobId })}">${r.jobId}</a>` : html`<span class="code">${r.jobId}</span>`}`);
  return html`${floor}${plural(rows.length, "run")} on ${ref}: ${named}${rows.length > 3 ? ` and ${count(rows.length - 3)} more` : null}`;
}

/**
 * When a request ends by itself, each at its own time: a question's is on its record, an approval's on its request
 * (`data.approvalEnds`), where it was asked with a deadline. Never the trigger's: what it says now binds only what is asked
 * from now on.
 */
function expiresText(view, it, ref) {
  const at = it.request.question?.expiresAt;
  if (it.kind === "question") return Number.isFinite(at) ? html`${clockHtml(at, view.now)}${expiryFromText(it.request.question, "it was asked")}, or when ${ref} closes` : null;
  const ends = view.data?.approvalEnds?.ends;
  const id = it.request.approval?.requestId;
  if (checkOf(it, view)?.lost === true) return "never by itself: the job that could end it is gone";
  if (ends === null || typeof ends !== "object" || typeof id !== "string" || !Object.hasOwn(ends, id)) return "not known: its request was not read here";
  return Number.isSafeInteger(ends[id]) ? html`${clockHtml(ends[id], view.now)}, when it ${endsOf(checkOf(it, view)) === null ? "is declined" : "ends"} by itself` : "never by itself: it was asked with no deadline";
}

/** What the worker replaced or left out of a request's words (`request.held`), an operator's, whose load reads them. */
function heldText(view, it) {
  const id = it.kind === "approval" ? it.request.approval?.requestId : it.request.question?.id;
  const texts = view.data?.requestTexts?.texts;
  const request = texts !== null && typeof texts === "object" && typeof id === "string" && Object.hasOwn(texts, id) ? texts[id]?.request ?? null : null;
  if (request === null) return null;
  const held = request.held ?? {};
  const parts = [held.secrets > 0 ? `${plural(held.secrets, "secret")} replaced` : heldHostsText(request) !== null ? null : "no secrets found", held.links > 0 ? `${plural(held.links, "link")} left out` : null, held.blocks > 0 ? `${plural(held.blocks, "blocked item")} left out` : null, heldImagesText(request), heldHostsText(request), Array.isArray(request.links) && request.links.length > 0 ? `${plural(request.links.length, "link")} kept, never fetched` : null];
  return parts.filter((x) => x !== null).join("; ");
}

/** The council that looked at a request, as one fact and the way to its page; an agent's copy holds what it came to alone. */
const councilFact = (view, record) => (Array.isArray(record.members) ? html`<a class="link" href="${councilHref(record.project, record.id)}">${councilFactHtml(record, view.now)}</a>` : councilOutcomeText(record, view.now));

/** `p-wrq-checked`: pi-dispatch's own facts of the most urgent question or approval, whichever page its row is on. */
export function needsChecked(view) {
  const page = needsPageOf(view);
  const it = page === null ? null : firstRequest(page);
  if (it === null) return cardHtml(NEEDS_WORDS_OF_PAGE.checked, null, note(page === null ? snapshotMissingText(view) : page.need.unread.includes("parked") ? "The questions and approvals could not be read, so what was checked is not known." : NEEDS_WORDS_OF_PAGE.checkedNone));
  const s = view.data.snapshot;
  const p = it.request;
  const ref = typeof p.target === "string" && p.target !== "" ? shortRef(p.target) : String(p.jobId);
  const record = recordOf(s, p.jobId);
  const who = [record?.flow ?? null, typeof record?.host === "string" ? `on ${record.host}` : null].filter((x) => typeof x === "string").join(" ");
  const held = operatorOf(view) ? heldText(view, it) : null;
  const expires = expiresText(view, it, ref);
  const facts = [
    ["Asked", html`${Number.isFinite(it.at) ? html`${clockHtml(it.at, view.now)} ` : null}by <span class="code">${p.jobId}</span>${who === "" ? null : `, ${who}`}`],
    ...(it.council !== null ? [["Council", councilFact(view, it.council)]] : s.councilsUnreachable === true ? [["Council", "not known: the councils could not be read"]] : []),
    ["Waiting behind it", behindHtml(view, it, ref)],
    // What an answer holds is for the person who may give one.
    ...(canAct(view) ? [["Answering holds", holdsText(it, view)]] : []),
    ...(expires === null ? [] : [["Expires", expires]]),
    ...(held === null ? [] : [["Held back", held]]),
  ];
  return cardHtml(`${NEEDS_WORDS_OF_PAGE.checked}, on ${ref}`, null, html`<dl class="wf-props">${facts.map(([k, v]) => html`<div><dt>${k}</dt><dd><span>${v}</span></dd></div>`)}</dl>${note(NEEDS_WORDS_OF_PAGE.checkedNote)}`);
}

/** `p-wrq-how`: how a request gets here. The answer rule is a link where it has a page for the reader, an operator. */
export function needsHow(view) {
  const operator = operatorOf(view);
  const step = (icon, title, text) => html`<li>${ui.icon(icon, { size: "sm" })}<span><b>${title}</b><small>${text}</small></span></li>`;
  // The card speaks to the person who decides; to anyone else it says that a person does.
  const rule = operator ? html`<a class="link" href="${hrefOf("answer-rules")}">${NEEDS_WORDS_OF_PAGE.rule}</a>` : NEEDS_WORDS_OF_PAGE.rule;
  return cardHtml(operator ? NEEDS_WORDS_OF_PAGE.how : NEEDS_WORDS_OF_PAGE.howViewer, null, html`<ul class="wf-next">${step("parked", "pi asks", "with a priority, what it blocks, named choices and its recommendation; a reply on its issue answers a question too, and never a To do")}${step("fleet", "The council votes", `when its project has one: each member reads the request, the project and how ${operator ? "you decide" : "its person decides"}, and picks one choice`)}${step("flag", operator ? "You decide the rest" : "A person decides the rest", "every request until its council may decide, with the votes as advice; after that what it could not settle: split, unsure, too little context, flagged, or outside its mandate")}</ul>${note(html`${NEEDS_WORDS_OF_PAGE.noOne}${rule}${operator ? NEEDS_WORDS_OF_PAGE.orYou : ", or straight to a person."}`)}`, howHelp(operator));
}

/**
 * `p-wrq-states`, the card's seventeen, in its order and words: `[mark's kind or null, title, text, to a viewer]`, the last where
 * the card's words speak to the person who decides.
 */
export const NEED_STATES = Object.freeze([
  ["ask", "Awaiting a decision", "Its choices, the agent's recommendation, and your own answer.", "Its choices, the agent's recommendation, and a person's own answer."],
  ["decide", "Awaiting approval", "A raise inside the automation's declared cap, or an approval gate."],
  ["todo", "A To do", "Only a person can do it, outside pi-dispatch. A reply on its issue does not settle it: you report it. One held until a day, and one that was reported, wait in line.", "Only a person can do it, outside pi-dispatch. A reply on its issue does not settle it: an operator reports it. One held until a day, and one that was reported, wait in line."],
  [null, "With the council", "Votes so far and Decide now."],
  ["ready", "Settled by the council", "Its choice, the vote and the run that went on, for 7 days. Steer or stop that run or close its issue while it works, and it counts against the council. So does a reply there with the comment phrase and /decline or another /choose, by somebody who may start its jobs. In shadow the choice stays yours.", "Its choice, the vote and the run that went on, for 7 days. A person who steers or stops that run or closes its issue while it works counts against the council, and so does a reply there with the comment phrase and /decline or another /choose, by somebody who may start its jobs. In shadow the choice stays a person's."],
  ["fix", "Back in shadow", "A council that decided works as shadow until you let it decide again: its line says why, above what it settled.", "A council that decided works as shadow until a person lets it decide again: its line says why, above what it settled."],
  [null, "Advised", "The council's vote marks the recommended choice; you decide.", "The council's vote marks the recommended choice; a person decides."],
  ["fix", "Flagged", "A member flagged it, such as for details that ask you to approve without checking. Its row says Flagged by the council, and no choice of it is marked. A roadmap with such a change says so too, without the flow's reason.", "A member flagged it, such as for details that ask for an approval without checking. It comes to a person marked, and so does a roadmap with such a change."],
  [null, "Too little context", "Fewer than 5 earlier decisions, or no notes."],
  [null, "The council did not run", "Its daily cap was spent, so it came straight to you.", "Its daily cap was spent, so it came straight to a person."],
  ["fix", "Parts held back", "A link the redactor changed is left out, and a secret in its words is replaced."],
  [null, "From an older runner", "No request fields: read it on its issue or run."],
  [null, "Expired", `An approval whose gate has a deadline is declined by the system when it passes, with no raise, and pi goes on with that. A question closes after ${QUESTION_EXPIRY_DAYS} days.`],
  [null, "Withdrawn", "A person took the question back. Its run stops waiting, and no answer starts one."],
  [null, "As a viewer", "Each row keeps its mark, reference, kind, priority, how many it blocks and its wait, and says how the council decided. No title or words, and no buttons."],
  [null, "On a read-only console", "Each row keeps its ask, priority, blocks and wait, with no choice and no suggestion. This console is read-only: the choices are made on one that takes changes. References and Open stay."],
  ["ready", "Nothing needs you", "All clear. Nothing waits for a person, and what still waits for a time or a check is said beside it."],
]);

export function needsStates(view) {
  const viewer = !operatorOf(view);
  const mark = { ask: markHtml("question", { viewer }), decide: markHtml("approval", { viewer }), todo: ui.mark("todo", { you: !viewer }), fix: markHtml("failed"), ready: READY_MARK };
  return cardHtml(NEEDS_WORDS_OF_PAGE.states, null, html`<div class="stts">${NEED_STATES.map(([kind, title, text, toViewer = text]) => tile(kind === null ? NO_MARK : mark[kind], title, operatorOf(view) ? text : toViewer))}</div>`);
}
