/**
 * A review after the checks (issue #1310), as the run page (`p-wr-review`, the WorkRun card) and the board's cards (`p-wb-review`,
 * the WorkBoard card) say it: the verdict on a head, how many findings, what they were for an operator, and where a rejection went.
 *
 * WHAT THE REVIEWER WROTE IS AN AGENT'S TEXT. The worker scrubs each line of secrets and keeps the keys and lines in a key of their
 * own (`work:fd:<item>`), which an operator's page alone reads; `html` escapes every one where it is drawn. A viewer reads the word
 * and how many, and an agent token the same on `work`, never a key or a line.
 */
import { PERSON_ASKS_MAX } from "@edgehero/pi-dispatch/person-tests";
import { isAsked } from "../follow-up-words.mjs";
import { html } from "./html.mjs";
import * as ui from "./kit.mjs";

/** The panel's and the card's words, for the ledger, the docs and the tests. */
export const REVIEW_WORDS = Object.freeze({
  title: "The review",
  sub: "by a second agent, after the checks passed",
  found: "What it found",
  foot: "A second agent read the change, with no token and nothing it can write to. Its words are plain, scrubbed for secrets, and only operators read them. Nothing of it is on the pull request.",
  footViewer: "A second agent read the change, with no token and nothing it can write to. Nothing of it is on the pull request.",
  grant: "One review serves this and the automation's",
  checksFirst: "The review waits until every check of the head has passed. A head whose checks fail is not reviewed: the checks go back to pi, and no review is paid for.",
  noChecks: "No checks on this repository: it starts once the head has stayed the same for two looks.",
  next: "Its checks passed: its review is next.",
  older: "It named no finding: the job image that ran it is from before them. Nothing says what to fix, so nothing is sent back and the pull request waits for a person.",
  none: "It named no finding, so nothing says what to fix: nothing is sent back.",
  notReviewed: "That is no rejection: the pull request waits for a person, as with no review.",
  backToPi: "went back to the job in the same session, as a follow-up with the cause review",
  backTitle: "Rejected: back to pi",
  twiceTitle: "The same findings twice: to you",
  twiceTitleViewer: "The same findings twice: to a person",
  twice: "The same ones are never sent twice, so the task came to you, as it does when the same checks fail twice.",
  twiceViewer: "The same ones are never sent twice, so the task came to a person, as it does when the same checks fail twice.",
  olderTitle: "From an older job image",
  notReviewedTitle: "Not reviewed",
  noneTitle: "No finding",
  unread: "What it found could not be read now. Reload to try again.",
  gone: "What it found is no longer kept: only the newest three reviews of a task keep their words.",
  viewerFound: "Only operators read what it found.",
  staysTitle: "Rejected, and it stays here",
  stays: "The pull request waits for a person, and nothing merges it by itself.",
  yoursFound: "Tests for a person",
  missing: "A test the pipeline can run is missing",
});

/** A verdict as a word: approved, rejected, or not reviewed (no verdict came back). */
export const verdictWord = (v) => (v?.verdict === "approve" ? "approved" : v?.verdict === "reject" ? "rejected" : "not reviewed");
/** Its mark: ready for an approval, a fix for a rejection or none, none while it waits. */
export const verdictMark = (v) => (v?.verdict === "approve" ? ui.mark("ready") : ui.mark("fix"));

/** `3 findings`, `1 finding`, or null where the image named none (an older one). */
export const findingsCount = (n) => (Number.isSafeInteger(n) ? `${n} ${n === 1 ? "finding" : "findings"}` : null);
/** What a verdict found, both halves of it: `2 findings, 1 test for a person`, or the one that is there. A test nobody ran is no fault that was found (issue #1573). */
export const foundCount = (v) => [...(v?.count > 0 || !(v?.yours > 0) ? [findingsCount(v?.count ?? 0)] : []), ...(v?.yours > 0 ? [`${v.yours} ${v.yours === 1 ? "test" : "tests"} for a person`] : [])].join(", ");

/**
 * What a review says of tests nobody ran (issue #1573), a clause each, or none: how many of its findings are one the pipeline can run,
 * which go back to pi as every finding does, and how many more only a person can do, with who asks for them and when, or that nobody will.
 * `followUps` is the item's follow-ups as every role reads them: only a round on its way brings the review that asks. It is left out for a review
 * that another came after, which says of its own time alone.
 */
export function testsSaid(v, followUps) {
  const missing = Number.isSafeInteger(v?.missing) ? v.missing : 0;
  return [
    ...(missing > 0 ? [missing === 1 ? "a test the pipeline can run is missing" : `${missing} tests the pipeline can run are missing`] : []),
    ...(v?.yours > 0 ? [`${yoursCount(v)}, ${askedSaid(v, followUps)}`] : []),
  ];
}

/** `a test for a person`, `2 tests for a person`. */
export const yoursCount = (v) => (v.yours === 1 ? "a test for a person" : `${v.yours} tests for a person`);

/** Who asks for a person's tests and when, or that nobody does, and what doing them leaves to a person. */
export function askedSaid(v, followUps) {
  const [it, are] = v.yours === 1 ? ["it", "it is"] : ["them", "they are"];
  if (v.asked === true) return `asked with a To do${mergeStays(v) ? `; the merge is yours, also once ${are} done` : v.verdict === "approve" ? `; no merge grant merges this change while ${are} open` : ""}`;
  if (v.unasked === "reported") return "reported already, so the merge is yours";
  if (v.unasked === "limit") return `asked ${PERSON_ASKS_MAX} times, so not again: do ${it} before you merge`;
  if (followUps === undefined) return "not asked by this review";
  if (!(v.count > 0)) return `but no To do could be left: do ${it} before you merge`;
  return roundComes(followUps) ? "asked once the rest is done" : `and nobody asks for ${it}: do ${it} before you merge`;
}

/** Whether a review said no for a person's tests alone: a report frees no commit that a review rejected, so its merge stays theirs. */
const mergeStays = (v) => v?.verdict === "reject" && !(v.count > 0) && v.yours > 0;

/** Whether pi goes back to the task: a round that waits to be sent, or one a person asked for. */
const roundComes = (f) => f?.word === "held" || isAsked(f);

/**
 * Why a rejection that names something to fix went nowhere (issue #1573: a task never stands still without a word), one clause, or null
 * where it did go back, or came to a person. `followUps` is the item's follow-ups as every role reads them, `row` its automation's.
 */
export function rejectionStays(v, followUps, row = null) {
  if (v?.verdict !== "reject" || !(v.count > 0)) return null;
  const f = followUps ?? null;
  if (f === null || f.word === null || f.word === undefined) return row?.followUp?.mode === "off" ? "its follow-ups are off, so nothing goes back to pi" : "nothing went back to pi";
  if (f.word === "would" || f.word === "would-stop") return f.why === "forge-not-measured" ? "follow-ups are not sent on this forge yet, so nothing goes back to pi" : "its follow-ups are in shadow, so nothing goes back to pi";
  return f.word === "unable" ? "no follow-up can go" : null;
}

/** The same in a card's few words: what it was rejected for, the test left to a person, and why nothing goes back. */
export function rejectionShort(v, followUps, row = null) {
  if (v?.verdict !== "reject" && !(v?.yours > 0)) return [];
  const stays = rejectionStays(v, followUps, row);
  const missing = Number.isSafeInteger(v.missing) ? v.missing : 0;
  const what = missing === 0 ? findingsCount(v.count) : missing === v.count ? (missing === 1 ? "a missing test" : `${missing} missing tests`) : `${findingsCount(v.count)}, ${missing} a missing test`;
  return [
    ...(stays !== null ? [`rejected: ${what}`] : []),
    ...(!(v.yours > 0) || (v.asked !== true && v.unasked === undefined && roundComes(followUps)) ? [] : [`a test for a person${v.asked === true ? "" : v.unasked === "reported" ? ", reported" : ", nobody asked"}`]),
    ...(stays !== null ? [stays.split(",")[0]] : []),
  ];
}

/** The review an automation's row has, its grant's or its own (`run.review`), `{ flow, maxCostUsd?, grant }`, or null. */
export function reviewOfAutomation(t) {
  const grant = t?.mergeGrant?.review;
  if (grant && typeof grant.flow === "string") return { ...grant, grant: true };
  return t?.review && typeof t.review.flow === "string" ? { ...t.review, grant: false } : null;
}

/**
 * The newest verdict on a record for a run's head: the one whose head that run pushed (`of`), or the review's own run; else, with
 * `head`, the newest of that head. Null for none.
 */
export function verdictOf(record, { runId = null, head = null } = {}) {
  const list = Array.isArray(record?.verdicts) ? record.verdicts : [];
  for (let i = list.length - 1; i >= 0; i--) {
    const v = list[i];
    if (runId !== null && (v?.of === runId || v?.runId === runId)) return v;
    if (runId === null && head !== null && v?.head === head) return v;
  }
  return null;
}

/** What a review found, out of the findings read (`{ reviews }`), for the verdict `v`: its list, `unread`, or `gone`. */
export function findingsFor(read, v) {
  if (read === null || read === undefined || read.unread === true) return { unread: true };
  const reviews = Array.isArray(read.reviews) ? read.reviews : [];
  const kept = reviews.find((r) => r.runId === v?.runId && r.head === v?.head);
  return kept === undefined ? { gone: true } : { findings: kept.findings, ...(kept.holds ? { holds: kept.holds } : {}), ...(kept.missing ? { missing: kept.missing } : {}), ...(kept.yours ? { yours: kept.yours } : {}) };
}

/** What a finding holds a change back for (issue #1568), of a review that judged by the task's Done means: a line of it, or why it counts beside them. */
export const HOLDS_WORDS = Object.freeze({ breaks: "It breaks something that works today", security: "It affects security", safety: "It affects safety" });
const holdsText = (word) => HOLDS_WORDS[word] ?? `Not true yet: line ${word} of Done means`;

/**
 * The findings as the card draws them: a key and one line each, escaped, and what each holds the change back for, by key, where the
 * review said so, with the ones that are a test the pipeline can run (issue #1573, `missing`) said as that.
 */
export function findingsHtml(findings, holds = {}, missing = []) {
  return html`<ul class="fnd">${(Array.isArray(findings) ? findings : []).map((f) => {
    const why = [missing.includes(f.key) ? REVIEW_WORDS.missing : null, Object.hasOwn(holds, f.key) ? holdsText(holds[f.key]) : null].filter((w) => w !== null).join(". ") || null;
    return html`<li><code>${f.key}</code><span>${f.line}</span>${why === null ? null : html`<small>${why}</small>`}</li>`;
  })}</ul>`;
}

/** What a kept review found: its findings, and under a heading of their own the tests for a person (issue #1573); `named` false where the heading over it all says that already. */
export function keptFindings(kept, { named = true } = {}) {
  const yours = kept.yours ?? [];
  if (yours.length === 0) return findingsHtml(kept.findings, kept.holds, kept.missing);
  if (kept.findings.length === 0 && !named) return findingsHtml(yours, kept.holds);
  return html`${kept.findings.length > 0 ? findingsHtml(kept.findings, kept.holds, kept.missing) : null}<h3 class="wf-h3">${REVIEW_WORDS.yoursFound}</h3>${findingsHtml(yours, kept.holds)}`;
}

/** What stands for the findings: the list, or why it is not drawn. `operator` alone reads them. */
export function foundBody(read, v, operator) {
  if (!operator) return html`<p class="wf-sys__l">${REVIEW_WORDS.viewerFound}</p>`;
  const got = findingsFor(read, v);
  if (got.findings) return keptFindings(got, { named: v?.count > 0 });
  return html`<p class="wf-sys__l">${got.unread ? REVIEW_WORDS.unread : REVIEW_WORDS.gone}</p>`;
}

/** Where a rejection's findings went, from the record's follow-ups (`workFollowUps`): back to pi, to a person, or nowhere yet. */
export function rejectionWent(followUps) {
  const f = followUps ?? null;
  if (f === null || f.cause !== "review") return null;
  if (f.word === "stopped" && f.why === "follow-up-repeat" && typeof f.machine !== "string") return { word: "twice" };
  if (f.word === "held" || f.word === "stopped") return { word: f.word === "held" ? "back" : "stopped", try: f.try, of: f.of, why: f.why };
  return null;
}
