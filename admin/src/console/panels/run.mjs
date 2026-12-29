/**
 * What a run's page says of its task, for a run in any state: this work, its review, and the draft of an answer. What a person does
 * to a run is `run-actions.mjs`'s, what only a run that has not ended draws `run-live.mjs`'s, what only an ended one does
 * `run-ended.mjs`'s (issue #1360). Split out of `../panels.mjs` (issue #737), which re-exports what this module exports. The rules every panel keeps (one pure,
 * deterministic renderer per region, every value through `html`, the role and run-text rule, the action controls and
 * the PATHS rule) are stated once, in `../panels.mjs`'s header.
 */

import { localShort } from "@edgehero/pi-dispatch/local-item";
import { answererRun, offeredAnswerDraft } from "./answerer.mjs";
import { WORK_LOOK_WORDS, WORK_NEWER, WORK_RUNS_HEADING, WORK_SUB, WORK_TITLE, WORK_UNREAD, workChecksText, workLookState, workMergeText, workPullRequestText, workReviewText, workRunText, workSpentTail } from "../../work-view.mjs";
import { hrefTo } from "./overview.mjs";
import { requestOfRun } from "./request.mjs";
import { capitalised } from "../../words.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { REVIEW_WORDS, askedSaid, findingsCount, foundBody, foundCount, rejectionStays, rejectionWent, reviewOfAutomation, testsSaid, verdictMark, verdictOf, verdictWord, yoursCount } from "../review-part.mjs";
import { VERDICT_REASON_WORDS } from "../../work-view.mjs";
import { timeHtml, moneyHtml, count, runLink, canAct, usdText, withCreditHtml } from "./common.mjs";
import { hrefOf } from "../addresses.mjs";
import { END_WORDS } from "../task-end-part.mjs";
import { followUpAsksEnd } from "../../follow-up-words.mjs";
import { workPull } from "./run-parts.mjs";
export { refusedBeforeStart, runEnded, TRANSCRIPT_UNREAD_TEXT, startedNowHtml, REASON_FIXES, queuedText } from "./run-parts.mjs";
export { runLimits, runLoadedPart, runMoney, runRelated, runTerminal, roleChoiceText, capChargeMicros, notionalRows, floorCountText, settlementText, runCostPanel, runResources, runSession, roadmapUpdateText, viewProposalText, childSearchText, runChain, skillsUsedRow, runSecrets, mainCredentialText, runModels, ARTIFACT_STATES, artifactHref, runArtifacts, runNoLimit, runLoaded, runCould, runDid, runEndedActs, runEndedCrumbs, runEndedOutcome, runEndedProps, runEndedTitle } from "./run-ended.mjs";
export { INBOX_NOT_OPEN, runInbox, CHAT_ANSWERED_WORDS, chatAnsweredNow, runChat, QUESTION_STATE_WORDS, QUESTION_ANSWERED_STOP, QUESTION_LOST_STOP, TODO_REPORTED_STOP, TODO_LOST_STOP, runQuestion, runActionsPanel } from "./run-actions.mjs";

/** An amount as the side of the page says it: under a cent is no `$0.00`. Every digit on hover, as `moneyHtml` has it. */
const paidHtml = (micros) => (Number.isSafeInteger(micros) && micros > 0 && micros < 5_000 ? html`<span title="${usdText(micros)}">&lt;1¢</span>` : moneyHtml(micros));

// ---- this work (issue #1309) -----------------------------------------------------------------------------------------

/**
 * This work (the WorkRunCalm card's `p-wr-work`): the run's task across every run on it, from the item's work record. The
 * task's pull request and whether it is the job's own, its head's checks, its review and whether it merges cleanly, what
 * every run on the task cost, each run with its cause and how it ended, and when the task was last looked at. Every role
 * reads the same: the record the console reads holds no check name and no text (work-view.mjs `workShown`). A run on no
 * item (a cron run, a local run) and an item with no record draw nothing; a failed read says so.
 */
export function runWork(view) {
  const got = view.data?.work;
  if (got === null || got === undefined || got.none) return html``;
  if (got.unread) return ui.card({ title: WORK_TITLE, sub: WORK_SUB, body: html`<p>${WORK_UNREAD}</p>` });
  if (got.newer) return ui.card({ title: WORK_TITLE, sub: WORK_SUB, body: html`<p>${WORK_NEWER}</p>` });
  const r = got.record;
  // The run the page is about, as the work record names it: a recovery's own record (`<runId>.rN`) is listed under the run
  // it continues.
  const record = view.data?.run?.record ?? null;
  const runId = got.runId ?? record?.recoveryOf ?? record?.jobId ?? view.query?.id ?? null;
  // Issue #1357: the task's own page, which says what it needs now and answers it.
  const task = typeof r.item === "string" ? hrefTo(view, "task", { item: r.item }) : null;
  return ui.card({ title: WORK_TITLE, sub: WORK_SUB, end: task === null ? null : html`<a class="btn btn--sm btn--ghost" href="${task}">Open its task${ui.icon("chev-r", { size: "sm" })}</a>`, body: workBody(r, view, { runId, heading: WORK_RUNS_HEADING }) });
}

/**
 * What This work says of a task's record: its facts, every run on it, and when it was last looked at. The run page's card
 * and the task's own page (issue #1357) draw the same; `heading` stands over the runs where the caller gives one, `now`
 * is the page's clock, and `asked` says that a task with no pull request yet is one whose run asked first.
 */
export function workBody(r, view, { runId = null, heading = null, now = null, asked = false } = {}) {
  const when = (ms) => timeHtml(ms, now);
  const pull = workPull(r, view);
  const pr = pull?.pr ?? null;
  const label = pull?.label ?? null;
  const prHref = pull?.href ?? null;
  const checks = pr !== null && pr.state === "open" ? workChecksText(r.checks) : null;
  const merges = pr !== null && pr.state !== null ? workMergeText(r) : null;
  // A task pi-dispatch keeps itself has no pull request and no look (issue #1358): its change is on its own page.
  const own = localShort(r.item) !== null;
  const look = own ? null : workLookState(r);
  // Oldest first, as the card lists them: the first run, then what followed it.
  const runs = (Array.isArray(r.runs) ? [...r.runs] : []).sort((a, b) => (a.endedAt ?? 0) - (b.endedAt ?? 0));
  const rows = [
    // Its own page on its forge opens apart (`outLink`): the forge gets no handle on this window and no Referer.
    ["Pull request", own ? null : pr === null ? (asked ? "none yet: pi asked before it pushed" : "none yet") : html`${prHref ? ui.outLink({ href: prHref, label }) : label} ${pr.state === null ? WORK_LOOK_WORDS.never.replace(/\.$/, "").toLowerCase() : workPullRequestText(pr)}`],
    ["Checks", checks === null ? null : html`${checks.mark ? ui.mark(checks.mark) : null} ${checks.text}`],
    ["Review", pr === null || pr.state === null ? null : workReviewText(r)],
    ["Merges", merges],
    ["Spent on it", html`<span>${withCreditHtml(r.spentMicros, r.creditMicros, paidHtml)}${workSpentTail(r)}</span>`],
  ].filter(([, value]) => value !== null);
  return html`<dl class="wf-props">${rows.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>
      ${heading === null ? null : html`<h3 class="wf-h3">${heading}</h3>`}
      <ul class="wf-att">${runs.map((run) => html`<li><span class="code">${run.runId}</span><span>${workRunText(run, runId, runs)}</span><span class="muted">${withCreditHtml(run.settledMicros, run.creditMicros, paidHtml)}${run.final === true && Number.isSafeInteger(run.endedAt) ? html` · ${when(run.endedAt)}` : null}</span></li>`)}</ul>
      ${own ? null : html`<p class="wf-sys__l">${look ?? html`Looked at ${when(r.lookedAt)}.`}</p>`}`;
}

/**
 * The review (the WorkRunCalm card's `p-wr-review`): a second agent's verdict on the head this run pushed, once its checks had passed,
 * with when, its own run and what it cost against its cap, and what it found, a key and one line each, for an operator alone. A
 * rejection says where its findings went: back to the job as a follow-up with the cause review, or, the same keys twice, to a
 * person. An older job image's verdict names none; one that never came back is no rejection. Before a verdict, on an automation that
 * has a review, it says what it waits for. On an automation with none and no verdict, it is not drawn.
 */
export function runReview(view) {
  const got = view.data?.work;
  const r = got?.record;
  if (r === null || r === undefined || typeof r !== "object") return html``;
  const record = view.data?.run?.record ?? null;
  const runId = got.runId ?? record?.recoveryOf ?? record?.jobId ?? view.query?.id ?? null;
  const t = view.data?.trigger ?? null;
  const set = reviewOfAutomation(t);
  const v = verdictOf(r, { runId });
  const operator = view.role === "operator";
  const when = (ms) => timeHtml(ms, view.now);
  const card = (body) => ui.card({ title: REVIEW_WORDS.title, sub: REVIEW_WORDS.sub, body });
  if (v === null) {
    if (set === null || r.pr === null || r.pr?.state !== "open" || r.pr?.ours !== true) return html``;
    const state = r.checks?.state ?? null;
    const said = state === "none" ? REVIEW_WORDS.noChecks : state === "passed" ? REVIEW_WORDS.next : REVIEW_WORDS.checksFirst;
    return card(html`<dl class="wf-props"><div><dt>Verdict</dt><dd>${ui.mark()} not yet</dd></div><div><dt>Set</dt><dd>the skill ${set.flow}${set.maxCostUsd ? `, $${set.maxCostUsd} at most` : ""}${set.grant ? ", its merge grant's" : ""}</dd></div></dl><p class="wf-sys__l">${said}</p>`);
  }
  const head = typeof v.head === "string" ? v.head.slice(0, 7) : null;
  const run = (Array.isArray(r.runs) ? r.runs : []).find((x) => x.runId === v.runId) ?? null;
  const cap = typeof set?.maxCostUsd === "string" ? `$${set.maxCostUsd}` : null;
  const checks = r.checks?.state === "passed" && Number.isSafeInteger(r.checks?.passed) ? `the ${count(r.checks.passed)} checks` : "its checks";
  // Each value one span, as the card's, so no part of it stands apart from the rest.
  const rows = [
    ["Verdict", html`${verdictMark(v)} <span>${verdictWord(v)}${head === null ? "" : `, at the head ${head}`}</span>`],
    ["When", Number.isSafeInteger(v.at) ? html`<span>${when(v.at)}, once ${checks} had passed</span>` : null],
    ["By", v.runId === null ? (set === null ? null : `the skill ${set.flow}`) : html`<span>${set === null ? "its review" : set.flow}, in ${runLink(v.runId)}</span>`],
    ["Cost", run === null ? null : html`<span>${withCreditHtml(run.settledMicros, run.creditMicros, moneyHtml)}${cap === null ? "" : run.creditMicros > 0 ? `, of its ${cap}` : ` of its ${cap}`}</span>`],
  ].filter(([, value]) => value !== null);
  const went = v.verdict === "reject" ? rejectionWent(r.followUps) : null;
  const n = Number.isSafeInteger(v.count) ? v.count : null;
  // What stands besides the facts, each as the card draws a state: its mark, a title and a line (`stt`).
  const states = [];
  const state = (mark, title, text, acts = null) => states.push(html`<article class="stt">${mark}<div><b>${title}</b><p>${text}</p>${acts}</div></article>`);
  if (v.verdict === null) state(ui.mark("fix"), REVIEW_WORDS.notReviewedTitle, `${capitalised(VERDICT_REASON_WORDS[v.reason] ?? "no verdict came back")}. ${REVIEW_WORDS.notReviewed}`);
  else if (n === null) state(ui.mark(), REVIEW_WORDS.olderTitle, `${capitalised(verdictWord(v))}, and it named no finding: the job image that ran it is from before them.${v.verdict === "reject" ? " Nothing says what to fix, so nothing is sent back and the pull request waits for a person." : ""}`);
  else if (n === 0 && v.verdict === "reject" && !(v.yours > 0)) state(ui.mark(), REVIEW_WORDS.noneTitle, REVIEW_WORDS.none);
  if (went?.word === "back") state(ui.mark("fix"), REVIEW_WORDS.backTitle, operator ? `Its ${findingsCount(n)} ${REVIEW_WORDS.backToPi}: round ${went.try} of ${went.of}.` : `Rejected, ${findingsCount(n)}, round ${went.try} of ${went.of}.`);
  else if (went?.word === "twice") {
    // Issue #1568: how the task ends is asked on its own page, once, with everything that is left.
    const acts = operator && canAct(view) && followUpAsksEnd(r.followUps) ? html`<div class="tk__acts">${ui.btn({ href: `${hrefOf("task", { item: r.item })}#p-wkc-ask`, kind: ["sm"], icon: "chev-r", label: END_WORDS.choose })}</div>` : null;
    state(ui.mark("fix"), operator ? REVIEW_WORDS.twiceTitle : REVIEW_WORDS.twiceTitleViewer, operator ? REVIEW_WORDS.twice : REVIEW_WORDS.twiceViewer, acts);
  }
  // Issue #1573: a rejection that goes nowhere says why, and a test only a person can do says whether that person was asked.
  // A review that another came after says what it asked itself: where the task went since is the newer one's to say.
  const newest = (Array.isArray(r.verdicts) ? r.verdicts : []).at(-1) === v;
  const stays = newest ? rejectionStays(v, r.followUps, t) : null;
  if (stays !== null) state(ui.mark("fix"), REVIEW_WORDS.staysTitle, `${capitalised([...testsSaid({ missing: v.missing }), stays].join("; "))}. ${REVIEW_WORDS.stays}`);
  if (v.yours > 0) state(ui.mark("todo"), capitalised(yoursCount(v)), `${capitalised(askedSaid(v, newest ? r.followUps ?? null : undefined).replace(/^(?:and|but) /, ""))}.`);
  // Each a state of its own across the card, not the card's grid of other tasks' states.
  const lines = states.length === 0 ? null : states.length === 1 ? states : html`<div class="wf-stack">${states}</div>`;
  // A viewer reads the word and how many, never a key or a line (the card's As a viewer).
  const found = n === null || n + (v.yours ?? 0) === 0 ? null : operator ? html`<h3 class="wf-h3">${n === 0 ? REVIEW_WORDS.yoursFound : REVIEW_WORDS.found} · ${count(n === 0 ? v.yours : n)}</h3>${foundBody(view.data?.workFindings, v, operator)}` : went?.word === "back" ? null : html`<p class="wf-say"><span>${verdictWord(v).charAt(0).toUpperCase()}${verdictWord(v).slice(1)}, ${foundCount(v)}. ${REVIEW_WORDS.viewerFound}</span></p>`;
  // Under a grant the review is the grant's too, which its Merging tab draws.
  const merging = Number.isSafeInteger(t?.index) ? hrefOf("trigger-merging", { index: t.index }) : null;
  const foot = html`<p class="wf-sys__l">${operator ? REVIEW_WORDS.foot : REVIEW_WORDS.footViewer}${v.by === "grant" ? html` ${REVIEW_WORDS.grant} ${merging === null ? "merge grant" : html`<a class="link" href="${merging}">merge grant</a>`}.` : null}</p>`;
  return card(html`<dl class="wf-props">${rows.map(([k, value]) => html`<div><dt>${k}</dt><dd>${value}</dd></div>`)}</dl>${lines}${found}${foot}`);
}

/** The draft on the page of the run that wrote it; on the asking run's, the request itself draws it, with every way to answer. */
export const runAnswerDraft = (view) => (offeredAnswerDraft(view)?.meta.runId === view.query?.id && requestOfRun(view.data) !== null ? html`` : answererRun(view));
