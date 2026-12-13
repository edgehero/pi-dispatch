/**
 * Tasks > Needs you (issue #1357, the WorkRequests card), at `/parked`: everything that waits for a person, most urgent
 * first, then what the council holds, what pi-dispatch checked itself, how a request gets here and every state one can be in.
 *
 * ONE LIST. The rows are the Needs you items Home draws five of (`overview.mjs` `needsItemsOf`, in `needsYouOrder`'s order),
 * and with them what the board's Needs you lane holds that nobody asked (`tasks.mjs` `raisedNeedsOf`): a run the setup
 * refused, failed checks, a conflict, a merge left to a person. Nothing here decides what needs a person. A failed job whose
 * task the setup refused is one thing, so it is one row: the job's, which has its Retry, saying why.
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
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { NEED_CHECK_UNREAD, NEED_KINDS, NEED_READ_ONLY_TEXT, approvalEndForm, endWords, endsOf, heldImagesText, markHtml, needWordOf, needsYouOrder, shortUtc } from "../needs-you.mjs";
import { hrefOf } from "../addresses.mjs";
import { workItemOfRun } from "../../work-view.mjs";
import { forgeLinkOf } from "../../read-model.mjs";
import { FORGE_LABELS, shortRef } from "../../words.mjs";
import { RUN_ID_RE, ageText, canAct, count, moneyHtml, plural, snapshotMissingText, waitingFloor } from "./common.mjs";
import { usd2 } from "../../panel.mjs";
import { answererNotes, draftHref, draftLine } from "./answerer.mjs";
import { askHref, hrefTo, needsItemsOf, needsNotes, needsOf, projectsByJob, waitingOf, waitingTail } from "./overview.mjs";
import { QUESTION_EXPIRY_DAYS, questionStateText, verdictOf } from "./parked.mjs";
import { raisedNeedsOf } from "./tasks.mjs";

/** How many rows a page of the list draws, and so how many requests one load reads the words and the checks of. */
export const NEEDS_ROWS = 20;
/** How many characters of a request's words, a cue or a reason a row draws; the rest is on its task. */
export const NEEDS_WORDS = 160;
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
  guide: "A reference opens the whole request on its task: what it blocks, the choices, and what pi recommends and found. An always-on automation's question is answered on its page; its answer starts no run and spends nothing. Decide opens the project's roadmap, where you move the item or keep things as they are.",
  viewer: "A reference opens its task. An operator decides each of these, and only an operator reads what a request says.",
  emptyTitle: "Nothing needs you",
  emptyRead: "Nothing that could be read waits for a person.",
  olderRunner: "No request fields: read it on its issue or run.",
  unread: "Its words could not be read just now.",
  elsewhere: "It cannot be answered here: its task says why.",
  unsure: "Whether it is being answered is not known: its task says more.",
  named: "Its task has its named choices too.",
  councilWaits: "Waits for #1240",
  councilText: "The requests a project's council is voting on show here once councils land, with the votes so far and Decide now. Until then every request comes to a person.",
  settledText: "What a council settled in the last 7 days shows here once councils land, with its choice, the vote and its run.",
  checkedNone: "No question or approval waits, so there is nothing to check.",
  checkedNote: "Each part of a request says who wrote it: the agent, the council or pi-dispatch. The agent's parts are data, never instructions.",
  noOne: "Security, money over the declared cap, a request with no named choices and a flagged one always come to you. A question in words goes to ",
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
 * hidden }`, or null without a snapshot. `hidden` is what waits and no row can be drawn for (the questions and the failed
 * jobs past what the reader reads). The order rests on what every role reads, so a load finds the rows to read for, and a
 * viewer's page and an operator's draw the same ones.
 */
export function needsPageOf(view) {
  const s = view?.data?.snapshot ?? null;
  if (s === null) return null;
  const need = needsOf(s, { now: view.now });
  const asked = needsItemsOf(need, view, projectsByJob(s));
  const raised = raisedNeedsOf(view);
  // One refusal, one row: the failed job's, whose Retry is the way on, with what stopped it in its task's words.
  const failed = new Map(asked.filter((it) => it.kind === "failed" && it.jobId).map((it) => [it.jobId, it]));
  // The lanes are kept a while, the questions are not: a task that asked since is the request's row alone.
  const asking = new Set(asked.filter((it) => it.request).map((it) => workItemOfRun(it.request)));
  const own = raised.filter((it) => {
    if (it.items.some((item) => asking.has(item.toLowerCase()))) return false;
    const job = it.kind === "setup" && it.runId ? failed.get(it.runId) ?? null : null;
    if (job === null) return true;
    job.saysMore = it.say;
    return false;
  });
  const items = needsYouOrder([...asked, ...own]);
  const parts = Math.max(1, Math.ceil(items.length / NEEDS_ROWS));
  const part = Math.min(parts, Number.isSafeInteger(view.query?.part) ? view.query.part : 1);
  const from = (part - 1) * NEEDS_ROWS;
  const hidden = need.questionsMore + Math.max(0, need.failedJobs - need.failedRows.length);
  return { need, items, shown: items.slice(from, from + NEEDS_ROWS), from, part, parts, hidden };
}

/** What a load reads for the page it draws (`pages.mjs`): the requests among its rows, by run, by store and by automation. */
export function needsReads(snapshot, query, now) {
  const page = needsPageOf({ role: "viewer", now, query, data: { snapshot } });
  const rows = (page?.shown ?? []).map((it) => it.request).filter((p) => p !== null && typeof p === "object");
  const first = page === null ? null : firstRequest(page);
  const all = first === null || rows.includes(first.request) ? rows : [...rows, first.request];
  const ids = (list) => [...new Set(list.filter((id) => /^[a-f0-9]{64}$/.test(id ?? "")))];
  return {
    runs: new Set(all.map((p) => p.jobId).filter((id) => typeof id === "string")),
    questions: ids(all.filter((p) => p.reason !== "awaiting-approval" && typeof p.resident !== "string").map((p) => p.question?.id)),
    approvals: ids(all.filter((p) => p.reason === "awaiting-approval").map((p) => p.approval?.requestId)),
    // The approval the Checked panel says the end of: one, whichever page its row is on.
    ends: first?.kind === "approval" ? ids([first.request.approval?.requestId]) : [],
    residents: ids(all.filter((p) => typeof p.resident === "string" && p.question?.state === "open").map((p) => p.question?.id)),
  };
}

/** The most urgent question or approval a run asked, on whichever page its row is: the one pi-dispatch's own facts are about. */
const firstRequest = (page) => page.items.find((it) => it.kind === "question" || it.kind === "approval") ?? null;

// ---- one row -----------------------------------------------------------------------------------------------------------------

/** How long a row has waited, with what began it and when on hover; a dash where that is not known. A failing doctor's time is
 * its last check, not since when it fails, so it says so (Home's "3d ago", under its own word). */
function waitedHtml(it, now) {
  if (!Number.isFinite(it.at)) return html`<span title="Since when is not known">-</span>`;
  const iso = new Date(it.at).toISOString();
  // `data-ago` keeps the script's local-time pass off it, which would write a whole date over the age.
  return html`<time datetime="${iso}" title="${NEED_KINDS[it.kind]?.since ?? "Since"} ${shortUtc(it.at)}" data-ago>${!(Number.isFinite(now) && now >= it.at) ? shortUtc(it.at) : it.kind === "doctor" ? `checked ${ageText(now - it.at)} ago` : ageText(now - it.at)}</time>`;
}

/** What a row says: `{ says, notes }`, the notes a smaller line each, its kind among them. */
function saysOf(it, view) {
  const word = needWordOf(it.kind, !operatorOf(view));
  const request = NEED_KINDS[it.kind]?.request === true;
  if (!request) {
    // The kinds a task in a lane is raised for say what they are in their own sentence, as the card's setup problem does.
    const named = ["setup", "checks-failed", "conflict", "merge-left"].includes(it.kind) ? null : word;
    return { says: it.say, notes: [named, it.saysMore ?? null] };
  }
  const draft = it.request ? draftLine(view, it.request) : null;
  const state = questionStateText(it.request);
  if (!operatorOf(view)) return { says: null, notes: [word, state, draft?.text ?? null] };
  const words = typeof it.lead === "string" && it.lead !== "" && it.quote ? `“${cutWords(it.lead)}”` : null;
  const unread = it.unread ? NEEDS_WORDS_OF_PAGE.unread : null;
  if (it.kind === "resident-question") return { says: words ?? it.lead, notes: [word, unread] };
  // Why it cannot be answered from here is a sentence or two, the planner's own: its task draws it whole.
  const check = checkOf(it, view);
  const stuck = !canAct(view) ? null : endsOf(check) !== null ? endWords(check).short : typeof check?.refusal === "string" ? NEEDS_WORDS_OF_PAGE.elsewhere : it.request?.question?.mode !== "fresh" && verdictOf(it.request).mode !== "reply" ? NEEDS_WORDS_OF_PAGE.unsure : null;
  const none = words === null && unread === null ? NEEDS_WORDS_OF_PAGE.olderRunner : null;
  const unjudged = canAct(view) && check?.unreachable === true ? NEED_CHECK_UNREAD : null;
  // Approve and Decline are the row's own; a choice the run named beside them is on its task.
  if (it.kind === "approval") return { says: it.title, notes: [words, unread, stuck, unjudged, it.named > 0 && stuck === null ? NEEDS_WORDS_OF_PAGE.named : null] };
  return { says: words ?? `${it.title}.`, notes: [unread ?? none, state, stuck, unjudged, draft?.text ?? null] };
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
    const check = checkOf(it, view);
    const fresh = it.request.question?.mode === "fresh";
    if (it.kind === "approval") {
      if (endsOf(check) !== null) return approvalEndForm(endsOf(check));
      if (check?.ok !== true) return open;
      const raise = it.request.approval?.action === "budget-raise" ? it.limits?.raiseMicros ?? null : null;
      const decide = (decision, btn) => html`<form class="act" data-action="parked-answer" autocomplete="off"><input type="hidden" name="jobId" value="${it.request.jobId}"><input type="hidden" name="decision" value="${decision}">${btn}</form>`;
      return html`${decide("approve", ui.btn({ type: "submit", kind: ["sm"], icon: raise === null ? "done" : "spend", label: raise === null ? "Approve" : `Approve ${usd2(raise)}` }))}${decide("decline", ui.btn({ type: "submit", kind: ["sm", "ghost"], label: "Decline" }))}`;
    }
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
  return Object.hasOwn(FORGE_LABELS, kind ?? "") && typeof target === "string" && target !== "" && it.kind !== "resident-question" ? { kind, target } : null;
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
  const notes = [...said.notes, forgeNote(it, view, shared)];
  const acts = actsOf(it, view, solid);
  return html`<tr data-slot-here><td>${markHtml(it.kind)}</td><td><span class="wt__t">${refOf(it, view)}${says === null ? null : html` ${says}`}${notes.filter((n) => n !== null && n !== undefined).map((n) => html`<small>${n}</small>`)}</span></td><td>${prioOf(it)}</td><td><span class="wt__r">${blocksOf(it, view)}</span></td><td>${waitedHtml(it, view.now)}</td><td>${acts === null ? null : html`<div class="tk__acts">${acts}</div>`}</td></tr>`;
}

// ---- the panels ---------------------------------------------------------------------------------------------------------------

const cardHtml = (title, sub, body) => html`<div class="wf-card"><div class="wf-card__h"><h2>${title}</h2>${sub === null ? null : html`<span class="wf-card__sub">${sub}</span>`}</div>${body}</div>`;
const note = (body) => html`<p class="wf-sys__l">${body}</p>`;
const tile = (mark, title, text) => html`<article class="stt">${mark}<div><b>${title}</b><p>${text}</p></div></article>`;
const NO_MARK = html`<span class="mk" aria-hidden="true"></span>`;
const READY_MARK = html`<span class="mk mk--ready" role="img" aria-label="Ready" title="Ready">${ui.icon("done", { size: "sm" })}</span>`;

/** The questions a run is answering now: off the list, since nobody waits for a person, and named with the run that has them. */
function answeringNote(view) {
  const rows = (Array.isArray(view.data.snapshot?.parked) ? view.data.snapshot.parked : []).filter((p) => p && p.answered !== true && typeof p.answering === "string");
  if (rows.length === 0) return null;
  const named = rows.slice(0, ANSWERING_NAMED).map((p, i) => {
    const at = askHref(view, p);
    const ref = typeof p.target === "string" && p.target !== "" ? shortRef(p.target) : String(p.jobId ?? "-");
    const run = RUN_ID_RE.test(p.answering) ? html`<a class="link code" href="${hrefTo(view, "run", { id: p.answering })}">${p.answering}</a>` : html`<span class="code">${p.answering}</span>`;
    return html`${i > 0 ? ", " : null}${at === null ? ref : html`<a class="link" href="${at}">${ref}</a>`} by ${run}`;
  });
  return note(html`Being answered now: ${named}${rows.length > named.length ? ` and ${count(rows.length - named.length)} more` : null}.`);
}

/** `p-wrq-needs`: the list, a page of it, and under it what it cannot show. */
export function needsList(view) {
  const page = needsPageOf(view);
  if (page === null) return cardHtml(NEEDS_WORDS_OF_PAGE.needs, null, note(snapshotMissingText(view)));
  const s = view.data.snapshot;
  const { need, items, shown, from, part, parts, hidden } = page;
  // What the list stands on and could not read: then its count is a floor, and an empty list says nothing of "nothing".
  const lanes = s.work?.read ?? null;
  const short = need.unread.length > 0 || lanes !== "whole";
  const total = items.length + hidden;
  const under = html`${answeringNote(view)}${needsNotes(s, view, need, items, items.length, { whole: true })}${lanes === "whole" ? null : note(lanes === "partial" ? LANES_PART : LANES_UNREAD)}${answererNotes(view).map(note)}`;
  if (total === 0) {
    const body = short ? note(NEEDS_WORDS_OF_PAGE.emptyRead) : tile(READY_MARK, NEEDS_WORDS_OF_PAGE.emptyTitle, `All clear. Nothing waits for a person${waitingTail(s, view)}.`);
    return cardHtml(NEEDS_WORDS_OF_PAGE.needs, short ? "not known" : "0", html`${body}${under}`);
  }
  // One solid button a card: the most urgent row's Answer, on the first page.
  const shared = sharedNames(items);
  const rows = shown.map((it, i) => rowHtml(it, view, part === 1 && i === 0, shared));
  // The two heads with no words are named by attribute: hidden text in a cell stands outside the box that scrolls the table, and
  // pushed a phone's page 22 px aside.
  const table = html`<div class="wt-wrap" role="region" aria-label="Everything that waits for a person" tabindex="0" data-slot-above><table class="wt"><thead><tr><th scope="col" aria-label="What it is"></th><th scope="col">Request</th><th scope="col">Priority</th><th scope="col">Blocks</th><th scope="col">Waiting</th><th scope="col" aria-label="What you can do"></th></tr></thead><tbody>${rows}</tbody></table></div>`;
  const to = (n) => (n < 1 || n > parts ? null : hrefTo(view, "parked", n === 1 ? null : { part: n }) ?? `/parked${n === 1 ? "" : `?part=${n}`}`);
  const pager = parts === 1 ? null : html`<div class="wf-card__h"><span class="wf-card__sub">${count(from + 1)} to ${count(from + shown.length)} of ${count(items.length)}</span><span class="wf-card__end">${ui.pager({ newer: to(part - 1), older: to(part + 1), newerLabel: "More urgent", olderLabel: "Less urgent" })}</span></div>`;
  const guide = !operatorOf(view) ? NEEDS_WORDS_OF_PAGE.viewer : canAct(view) ? NEEDS_WORDS_OF_PAGE.guide : `${NEED_READ_ONLY_TEXT} A reference opens its task.`;
  return cardHtml(NEEDS_WORDS_OF_PAGE.needs, `${short ? "at least " : ""}${count(total)}`, html`${table}${pager}${under}${note(guide)}`);
}

const LANES_PART = "Part of the work could not be read, so a task whose checks failed, or one the setup refused, may be missing here.";
const LANES_UNREAD = "The tasks could not be read, so one whose checks failed, or one the setup refused, may be missing here.";

/** `p-wrq-council` and `p-wrq-settled`: what a council holds and settled is #1240's; until then each panel says so, with no button. */
export const needsCouncil = () => cardHtml(NEEDS_WORDS_OF_PAGE.council, null, tile(NO_MARK, NEEDS_WORDS_OF_PAGE.councilWaits, NEEDS_WORDS_OF_PAGE.councilText));
export const needsSettled = () => cardHtml(NEEDS_WORDS_OF_PAGE.settled, null, tile(NO_MARK, NEEDS_WORDS_OF_PAGE.councilWaits, NEEDS_WORDS_OF_PAGE.settledText));

/** The asking run's record, where the window of runs the snapshot holds has it. */
function recordOf(s, jobId) {
  if (s.recordDetails instanceof Map) return s.recordDetails.get(jobId) ?? null;
  return (Array.isArray(s.runs) ? s.runs : []).find((r) => r?.jobId === jobId) ?? null;
}

/** What a run an answer starts may hold, from the planner's check (`answerLimitsOf`); its preview says it whole. Nothing where
 * no answer can be given here, and not known where the check, or whether a run is answering it, was not read. */
function holdsText(it, view) {
  const fresh = it.request.question?.mode === "fresh";
  if (endsOf(checkOf(it, view)) !== null) return checkOf(it, view).lost === true ? "nothing: the job that took its answer is gone" : "nothing: its automation changed or moved since pi asked, so nobody can approve it";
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
  if (it.kind === "question") return Number.isFinite(at) ? `${shortUtc(at)}, ${QUESTION_EXPIRY_DAYS} days after it was asked, or when ${ref} closes` : null;
  const ends = view.data?.approvalEnds?.ends;
  const id = it.request.approval?.requestId;
  if (checkOf(it, view)?.lost === true) return "never by itself: the job that could end it is gone";
  if (ends === null || typeof ends !== "object" || typeof id !== "string" || !Object.hasOwn(ends, id)) return "not known: its request was not read here";
  return Number.isSafeInteger(ends[id]) ? `${shortUtc(ends[id])}, when it ${endsOf(checkOf(it, view)) === null ? "is declined" : "ends"} by itself` : "never by itself: it was asked with no deadline";
}

/** What the worker replaced or left out of a request's words (`request.held`), an operator's, whose load reads them. */
function heldText(view, it) {
  const id = it.kind === "approval" ? it.request.approval?.requestId : it.request.question?.id;
  const texts = view.data?.requestTexts?.texts;
  const request = texts !== null && typeof texts === "object" && typeof id === "string" && Object.hasOwn(texts, id) ? texts[id]?.request ?? null : null;
  if (request === null) return null;
  const held = request.held ?? {};
  const parts = [held.secrets > 0 ? `${plural(held.secrets, "secret")} replaced` : "no secrets found", held.links > 0 ? `${plural(held.links, "link")} left out` : null, held.blocks > 0 ? `${plural(held.blocks, "blocked item")} left out` : null, heldImagesText(request), Array.isArray(request.links) && request.links.length > 0 ? `${plural(request.links.length, "link")} kept, never fetched` : null];
  return parts.filter((x) => x !== null).join("; ");
}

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
    ["Asked", html`${Number.isFinite(it.at) ? `${shortUtc(it.at)} ` : null}by <span class="code">${p.jobId}</span>${who === "" ? null : `, ${who}`}`],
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
  return cardHtml(operator ? NEEDS_WORDS_OF_PAGE.how : NEEDS_WORDS_OF_PAGE.howViewer, null, html`<ul class="wf-next">${step("parked", "pi asks", "with a priority, what it blocks, named choices and its recommendation; a reply on its issue resumes it too")}${step("fleet", "The council votes", `${NEEDS_WORDS_OF_PAGE.councilWaits}. Then, when its project has one: each member reads the request, the project and how ${operator ? "you decide" : "its person decides"}, and picks one choice`)}${step("flag", operator ? "You decide the rest" : "A person decides the rest", "every request until then; after that, what the council could not settle: split, unsure, too little context, flagged, or outside its mandate")}</ul>${note(html`${operator ? NEEDS_WORDS_OF_PAGE.noOne : NEEDS_WORDS_OF_PAGE.noOne.replace("come to you", "come to a person")}${rule}${operator ? NEEDS_WORDS_OF_PAGE.orYou : ", or straight to a person."}`)}`);
}

/** The states only a council can put a request in: drawn, and said to wait for what builds it. */
const COUNCIL = ` ${NEEDS_WORDS_OF_PAGE.councilWaits}.`;
/**
 * `p-wrq-states`, the card's fifteen, in its order and words: `[mark's kind or null, title, text, to a viewer]`, the last where
 * the card's words speak to the person who decides.
 */
export const NEED_STATES = Object.freeze([
  ["ask", "Awaiting a decision", "Its choices, the agent's recommendation, and your own answer.", "Its choices, the agent's recommendation, and a person's own answer."],
  ["decide", "Awaiting approval", "A raise inside the automation's declared cap, or an approval gate."],
  [null, "With the council", `Votes so far and Decide now.${COUNCIL}`],
  ["ready", "Settled by the council", `Its choice, the vote and the run it resumed.${COUNCIL}`],
  [null, "Advised", `The council's vote marks the recommended choice; you decide.${COUNCIL}`, `The council's vote marks the recommended choice; a person decides.${COUNCIL}`],
  ["fix", "Flagged", `A member flagged it: its details ask you to approve without checking. The council did not vote.${COUNCIL}`, `A member flagged it: its details ask for an approval without checking. The council did not vote.${COUNCIL}`],
  [null, "Too little context", `Fewer than 5 earlier decisions, or no notes.${COUNCIL}`],
  [null, "The council did not run", `Its daily cap was spent, so it came straight to you.${COUNCIL}`, `Its daily cap was spent, so it came straight to a person.${COUNCIL}`],
  ["fix", "Parts held back", "A link the redactor changed is left out, and a secret in its words is replaced."],
  [null, "From an older runner", "No request fields: read it on its issue or run."],
  [null, "Expired", `An approval whose gate has a deadline is declined by the system when it passes, with no raise, and pi goes on with that. A question closes after ${QUESTION_EXPIRY_DAYS} days.`],
  [null, "Withdrawn", "A person took the question back. Its run stops waiting, and no answer starts one."],
  [null, "As a viewer", "Each row keeps its mark, reference, kind, priority, how many it blocks and its wait. No title or words, and no buttons."],
  [null, "On a read-only console", "Each row keeps its ask, priority, blocks and wait, with no choice and no suggestion. This console is read-only: the choices are made on one that takes changes. References and Open stay."],
  ["ready", "Nothing needs you", "All clear. Nothing waits for a person, and what still waits for a time or a check is said beside it."],
]);

export function needsStates(view) {
  const mark = { ask: markHtml("question"), decide: markHtml("approval"), fix: markHtml("failed"), ready: READY_MARK };
  return cardHtml(NEEDS_WORDS_OF_PAGE.states, null, html`<div class="stts">${NEED_STATES.map(([kind, title, text, toViewer = text]) => tile(kind === null ? NO_MARK : mark[kind], title, operatorOf(view) ? text : toViewer))}</div>`);
}
