import assert from "node:assert/strict";
import { test } from "node:test";
import { CHAT_REFUSALS, parkedVerdictOf } from "@edgehero/pi-dispatch/chat-mode";
import { ACTIONS } from "../src/console/actions.mjs";
import { PARKED_CHECKS_MAX, PARKED_FRESH_QUESTION_WHERE, PARKED_QUESTION_WHERE, QUESTION_STATE_UNREAD, parkedCheckRows, parkedChoiceIds, parkedResidentIds } from "../src/console/panels/parked.mjs";
import { REQUEST_WORDS } from "../src/console/panels/request.mjs";
import { openRequest } from "./helpers/open-request.mjs";

/**
 * One request, answered (issue #1706, the one open in Needs you; REQ-CONSOLE-SECURITY clause l). Answer forms for an operator alone, on a console that takes
 * changes, only where the shared verdict says reply AND the planner's own check said ok; the planner's refusal whole in their
 * place; a question's record answered and withdrawn on itself; and which rows a load checks. Every view is canned at a fixed
 * instant: nothing here reads a Valkey or the wall clock.
 */

const T0 = Date.UTC(2026, 9, 18, 12, 0, 0);
const MIN = 60_000;

/** A parked row as the fleet reader's snapshot carries one (`readParkedRuns` plus `pendingScan` and `project`). */
const row = (jobId, over = {}) => ({ target: `acme/web#${jobId.length + 10}`, kind: "github", jobId, parkedAt: T0 - 26 * MIN, ageMs: 26 * MIN, answered: false, chainCount: 2, project: "web", pendingScan: { jobId: null }, ...over });
/** The first of `rows` as Needs you draws it open for `role`, over what its load read. */
const draw = (role, rows, data = {}, { readOnly = false } = {}) => openRequest([].concat(rows), { role, readOnly, now: T0, data });
const formsOf = (out, action) => out.match(new RegExp(`<form class="act[^"]*" data-action="${action}"[^]*?</form>`, "g")) ?? [];
const forms = (out) => formsOf(out, "parked-answer");
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const OK = { ok: true };

test("the sentences, word for word: where a question whose words no page holds is read", () => {
  assert.equal(PARKED_QUESTION_WHERE, "The question is the run's last message: read it on its issue or pull request, or on its run page while its live transcript is kept (24 hours after the run).");
  assert.equal(PARKED_FRESH_QUESTION_WHERE, "The question is posted on its issue or pull request; an operator reads the copy the skill handed over on the run page of the run that asked.");
  assert.equal(PARKED_CHECKS_MAX, 20);
  for (const s of [PARKED_QUESTION_WHERE, PARKED_FRESH_QUESTION_WHERE, ...Object.values(QUESTION_STATE_UNREAD)]) assert.doesNotMatch(s, /[\u2013\u2014]/);
});

test("a request whose words the page does not hold says where they are read, to the one who may read them; one whose words it has does not", () => {
  for (const role of ["operator", "viewer"]) {
    const out = draw(role, row("gh-2f6a", { target: "acme/api#131" }), { parkedChecks: { "gh-2f6a": OK } });
    assert.equal(out.includes(esc(PARKED_QUESTION_WHERE)), role === "operator", role);
    assert.equal(draw(role, freshRow()).includes(esc(PARKED_FRESH_QUESTION_WHERE)), role === "operator", role);
  }
  const held = draw("operator", row("gh-3", { question: question({ mode: "resume" }) }), { parkedChecks: { "gh-3": OK }, requestTexts: { texts: { [QID]: { text: "Per key?" } } } });
  assert.ok(held.includes(">Per key?<") && !held.includes(esc(PARKED_QUESTION_WHERE)), held);
  const lost = draw("operator", row("gh-3", { question: question({ mode: "resume" }) }), { parkedChecks: { "gh-3": OK }, requestTexts: { unreachable: true } });
  assert.ok(/could not be read/.test(lost) && !lost.includes(esc(PARKED_QUESTION_WHERE)), "a read that failed is said as that");
});

test("a row's stray text fields are never drawn, for either role: a request's words come from the store's read alone", () => {
  const SECRET = "QUESTION-CANARY-8f3a should the export limit apply per key?";
  const p = { ...row("gh-2f6a"), text: SECRET, message: SECRET, body: SECRET, transcript: [{ text: SECRET }] };
  for (const role of ["operator", "viewer"]) for (const checks of [{ "gh-2f6a": OK }, { "gh-2f6a": { refusal: "no" } }, {}]) {
    assert.ok(!draw(role, p, { parkedChecks: checks, transcript: { entries: [{ text: SECRET }] } }).includes("QUESTION-CANARY"), `${role} ${JSON.stringify(checks)}`);
  }
});

test("the answer form: only for an operator on a console that takes changes, only where the verdict says reply and the planner's check said ok", () => {
  const refusal = "gh-2 parked on a pull request, whose reply must carry the trigger phrase (the receiver's rule: its key needs the head branch); answer on the forge";
  const ok = draw("operator", row("gh-1"), { parkedChecks: { "gh-1": OK } });
  assert.equal(forms(ok).length, 1);
  assert.ok(ok.includes('name="jobId" value="gh-1"'));
  // A refusal: the planner's sentence whole (with its full stop; it opens with the job id, which keeps its case), no form,
  // and its item on its forge, where it can be answered.
  const no = draw("operator", row("gh-2"), { parkedChecks: { "gh-2": { refusal } } });
  assert.equal(forms(no).length, 0);
  assert.ok(no.includes("This question cannot be answered here") && no.includes(esc(`${refusal}.`)), no);
  assert.match(no, /href="https:\/\/github\.com\/acme\/web\/issues\/14" rel="noreferrer noopener" target="_blank">(?:<svg[^]*?<\/svg>)?Answer on GitHub<\/a>/);
  // A check that could not be read stops no one and says so; its preview checks again (issue #1239).
  const unread = draw("operator", row("gh-3"), { parkedChecks: { "gh-3": { unreachable: true } } });
  assert.ok(unread.includes(esc(REQUEST_WORDS.checkUnread)) && forms(unread).length === 1, unread);
  for (const out of [draw("viewer", row("gh-1"), { parkedChecks: { "gh-1": OK } }), draw("operator", row("gh-1"), { parkedChecks: { "gh-1": OK } }, { readOnly: true }), draw("viewer", row("gh-2"), { parkedChecks: { "gh-2": { refusal } } })]) {
    assert.ok(!out.includes("data-action") && !out.includes("<textarea") && !out.includes("<form"), "no control");
    assert.ok(!out.includes("cannot be answered here"));
  }
  // A check keyed by a prototype's name is no check.
  assert.equal(forms(draw("operator", row("__proto__"), { parkedChecks: {} })).length, 1);
});

test("the refusal capitalises a sentence that opens with a word, ends with one full stop, and is trimmed", () => {
  const said = (refusal) => /<p class="wf-say">.*?<\/(?:span|svg)> <span>([^<]*)<\/span><\/p>/.exec(draw("operator", row("gh-1"), { parkedChecks: { "gh-1": { refusal } } }))?.[1] ?? null;
  assert.equal(said("the job's data has expired, so no answer can be built here"), esc("The job's data has expired, so no answer can be built here."));
  assert.equal(said("No comment trigger routes a reply."), "No comment trigger routes a reply.");
  assert.equal(said("  answer on the forge instead  "), "Answer on the forge instead.");
});

test("every verdict over the pending-answer scan, the Chat panel's own (parkedVerdictOf): being answered links that run, an unknown says why, and neither draws a form", () => {
  const scans = [[{ jobId: "gh-77" }, "answering"], [{ jobId: null }, "reply"], [{ unknown: true, tooMany: false }, "unknown"], [{ unknown: true, tooMany: true }, "tooMany"], [{ unreachable: true }, "unknown"], [null, "unknown"]];
  for (const [scan, kind] of scans) {
    const p = row("gh-1", { pendingScan: scan, answering: kind === "answering" ? "gh-77" : kind === "reply" ? false : null });
    const out = draw("operator", p, { parkedChecks: { "gh-1": OK } });
    const v = parkedVerdictOf(scan);
    const said = JSON.stringify(scan);
    assert.equal(forms(out).length, kind === "reply" ? 1 : 0, `${said}: a form only for a reply`);
    // That it is being answered is a viewer's to read too.
    const viewer = draw("viewer", p, { parkedChecks: { "gh-1": OK } });
    if (kind === "answering") for (const page of [out, viewer]) assert.match(page, /Being answered[^]*takes the answer: <a [^>]*href="\/run\?id=gh-77">gh-77<\/a>/);
    if (kind === "unknown" || kind === "tooMany") for (const page of [out]) assert.ok(page.includes(`<p class="ny__s">${esc(v.says)}</p>`), `${said}: the shared verdict's sentence`);
    if (kind === "tooMany") assert.equal(v.says, CHAT_REFUSALS.parkedTooMany);
    assert.ok(!viewer.includes("<form"));
  }
});

test("the form's fields are the parked-answer action's own, as the script and the planner read them; one solid button, the answer kind", () => {
  const out = draw("operator", row("gh-1"), { parkedChecks: { "gh-1": OK } });
  const fields = ACTIONS.find((a) => a.name === "parked-answer").fields;
  // The five of issue #1736 are a session's: which asking it means, and what the person said. No form of a page sends one.
  assert.deepEqual([...fields], ["jobId", "questionId", "generation", "text", "decision", "choice", "answers", "draftRunId", "draftDigest", "keep", "onWordOf", "why", "link"]);
  const [form] = forms(out);
  const names = [...form.matchAll(/\sname="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(names.sort(), ["jobId", "text"], "an answer in words carries text and its run; a decision, a choice and a draft are other branches");
  const area = /<textarea[^>]*>/.exec(form)?.[0] ?? "";
  assert.ok(/\sname="text"/.test(area) && /\srequired/.test(area) && /\smaxlength="8192"/.test(area), area);
  assert.ok(form.includes(`for="${/\sid="([^"]+)"/.exec(area)?.[1]}"`), "the textarea is labelled");
  assert.match(form, /<button class="btn btn--sm btn--answer" type="submit" data-answerer-control disabled>/, "the answer's own button kind, armed by the script the words need");
  assert.equal(out.match(/btn--(?:answer|primary)\b/g)?.length ?? 0, 1, "one solid button");
  assert.doesNotMatch(out, /btn--(?:paid|danger|primary)\b/);
  assert.match(out, /<noscript>/);
});

test("hostile values are text: a target, a job id and a project from a record are escaped, and an id outside the run-id charset gets no form", () => {
  const out = draw("operator", row("gh-<x>", { project: "<b>p</b>" }), { parkedChecks: { "gh-<x>": OK } });
  assert.ok(!out.includes("<b>p</b>") && !out.includes("gh-<x>"), out);
  assert.equal(forms(out).length, 0, "no form for an id the action refuses");
});

test("the rows whose planner check is read: the reply rows with a run id, in the snapshot's order, at most PARKED_CHECKS_MAX, or the ones a page names", () => {
  const replies = Array.from({ length: PARKED_CHECKS_MAX + 5 }, (_, i) => row(`gh-r${i}`));
  const others = [row("gh-a", { pendingScan: { jobId: "gh-77" } }), row("gh-u", { pendingScan: { unknown: true } }), row("gh <x>"), row("gh-n", { jobId: null })];
  const snap = { parked: [others[0], replies[0], others[1], others[2], ...replies.slice(1), others[3]] };
  assert.deepEqual(parkedCheckRows(snap).map((p) => p.jobId), replies.slice(0, PARKED_CHECKS_MAX).map((p) => p.jobId));
  assert.deepEqual(parkedCheckRows(snap, new Set(["gh-r24", "gh-a", "gh-r3"])).map((p) => p.jobId), ["gh-r3", "gh-r24"], "past the first twenty, and never one that takes no answer");
  assert.deepEqual(parkedCheckRows(null), []);
  assert.deepEqual(parkedCheckRows({ parked: "x" }), []);
});

// ---- issue #917: questions a skill asked, on their records ---------------------------------------------------------

const QID = "d".repeat(64);
function question(over = {}) {
  return { id: QID, state: "open", mode: "fresh", cue: "owner-decision", cueWords: "Awaiting owner decision", options: "approve-decline", askCount: 3, generation: 3, askedRunId: "gh-ask", askedAt: T0 - 26 * MIN, expiresAt: T0 + 30 * 86_400_000, ...over };
}
const freshRow = (over = {}) => ({ target: "acme/web#1360", kind: "github", jobId: "gh-ask", parkedAt: T0 - 26 * MIN, ageMs: 26 * MIN, answered: false, chainCount: null, project: "web", answering: false, question: question(over) });
const answers = (out) => formsOf(out, "question-answer");

test("issue #917: an operator answers a fresh question on its record, by its id and generation: approve and decline, or one answer box", () => {
  const decide = draw("operator", freshRow());
  const both = answers(decide);
  assert.equal(both.length, 1, "one form, with a row each for yes and no");
  assert.ok(both[0].includes(`name="questionId" value="${QID}"`) && both[0].includes('name="generation" value="3" data-type="int"'), both[0]);
  assert.ok(both[0].includes('value="approve" data-key="decision"') && both[0].includes('value="decline" data-key="decision"'));
  assert.equal(forms(decide).length, 0, "no parked-answer form for a fresh question");
  for (const out of [draw("viewer", freshRow()), draw("operator", freshRow(), {}, { readOnly: true })]) assert.ok(!out.includes("data-action"), "no form");
  const free = answers(draw("operator", freshRow({ options: "free-text", cue: "information", cueWords: "Awaiting information" })));
  assert.equal(free.length, 1);
  assert.match(free[0], /<textarea[^>]*name="text"[^>]*required/);
  assert.deepEqual(parkedCheckRows({ parked: [freshRow()] }), [], "the parked run planner is never asked for a fresh question");
});

test("issue #917: a resume-mode park with a question keeps its own answer form; a record that could not be read says so, for an operator", () => {
  const resume = row("gh-park", { question: question({ mode: "resume", options: "free-text", cue: "input", cueWords: "Awaiting input", askCount: 1, generation: 1 }) });
  const out = draw("operator", resume, { parkedChecks: { "gh-park": OK } });
  assert.equal(forms(out).length, 1, "the parked run's own answer form");
  for (const state of ["unreachable", "unknown", "newer"]) for (const role of ["operator"]) for (const mode of ["resume", "fresh"]) {
    const unread = draw(role, row("gh-park", { answered: null, question: { id: QID, state, mode, cue: "input", cueWords: "Awaiting input" } }), { parkedChecks: { "gh-park": OK } });
    assert.ok(unread.includes(esc(QUESTION_STATE_UNREAD[state])), `${role} ${mode} ${state}`);
    assert.ok(!unread.includes('data-action="question-withdraw"') && !unread.includes('data-action="question-answer"'), "nothing is done on a state nobody could read");
  }
});

// Issue #1165: a choice question. An operator gets one row per choice, each its label escaped (the operator's load reads
// the labels), or its key where they could not be read; a viewer reads nothing of the choices, labels or keys.
const CHOICE_LABELS = [{ key: "fix", label: "Fix <it> now" }, { key: "review", label: "Ask for a review" }, { key: "skip", label: "Leave it" }];
const choiceQuestion = (over = {}) => ({ options: "choice", choiceKeys: CHOICE_LABELS.map((c) => c.key), cue: "decision", cueWords: "Awaiting decision", askCount: 1, generation: 2, ...over });

test("issue #1165: an operator answers a fresh choice question with one row per choice, each its label escaped, sending the key", () => {
  const out = draw("operator", freshRow(choiceQuestion()), { questionChoices: { choices: { [QID]: CHOICE_LABELS } } });
  const [form, ...more] = answers(out);
  assert.equal(more.length, 0, "one form, and one row for the person's own words (#1566)");
  assert.ok(form.includes(`name="questionId" value="${QID}"`) && form.includes('name="generation" value="2" data-type="int"'), form);
  for (const c of CHOICE_LABELS) assert.ok(form.includes(`value="${c.key}" data-key="choice"`) && form.includes(esc(c.label)), form);
  assert.ok(form.includes("<textarea") && form.includes("Something else"), form);
  assert.ok(!out.includes("Fix <it> now"), "a label is text, never markup");
  // The labels unread, or nothing known at all: a sentence, and the box for words.
  for (const none of [draw("operator", freshRow(choiceQuestion()), { questionChoices: { unreachable: true } }), draw("operator", freshRow(choiceQuestion({ choiceKeys: undefined })))]) assert.ok(none.includes("Its choices could not be read here.") && answers(none).length === 1 && !answers(none)[0].includes('data-key="choice"'), none);
  assert.deepEqual(parkedChoiceIds({ parked: [freshRow(choiceQuestion()), freshRow(), row("gh-x")] }), [QID], "the rows whose labels a load reads");
});

test("issue #1165: a viewer reads nothing of a choice question's choices: no form, no label, no key", () => {
  const out = draw("viewer", freshRow(choiceQuestion()), { questionChoices: { choices: { [QID]: CHOICE_LABELS } } });
  assert.ok(!out.includes("<form"), "a viewer answers nothing");
  for (const word of ["Fix &lt;it&gt; now", "Ask for a review", "Leave it", ">fix<", ">review<", ">skip<", "choice"]) assert.ok(!out.includes(word), word);
});

test("issue #1165: a resume-mode choice question is answered through its parked run, one row per choice, parked-answer with the key", () => {
  const resume = row("gh-park", { question: question(choiceQuestion({ mode: "resume", generation: 1 })) });
  const out = draw("operator", resume, { parkedChecks: { "gh-park": OK }, questionChoices: { choices: { [QID]: CHOICE_LABELS } } });
  const [form, ...more] = forms(out);
  assert.equal(more.length, 0);
  assert.ok(form.includes('name="jobId" value="gh-park"') && !form.includes('data-key="decision"') && form.includes("<textarea"), form);
  for (const c of CHOICE_LABELS) assert.ok(form.includes(`value="${c.key}" data-key="choice"`) && form.includes(esc(c.label)), form);
  // Its choices unknown: a sentence, and the box alone.
  const none = draw("operator", row("gh-park", { question: question(choiceQuestion({ mode: "resume", choiceKeys: undefined })) }), { parkedChecks: { "gh-park": OK } });
  assert.ok(none.includes("Its choices could not be read here.") && forms(none).length === 1);
});

// ---- issue #1166: an always-on automation's question, asked on its living page ----

const RID = "e".repeat(64);
const residentRow = (over = {}) => ({ target: null, kind: null, jobId: null, resident: "triage", project: null, parkedAt: T0 - 12 * MIN, ageMs: 12 * MIN, answered: false, chainCount: null, question: { id: RID, state: "open", resident: "triage", mode: "page", cue: "owner-decision", cueWords: "Awaiting owner decision", options: "approve-decline", askCount: 1, generation: 2, askedAt: T0 - 12 * MIN, expiresAt: T0 + 30 * 86_400_000, runs: [], ...over } });

test("issue #1166: an always-on automation's question asks no planner check, and an operator's load may read its words with the choices' labels", () => {
  const rows = [residentRow(), residentRow({ id: "f".repeat(64), state: "answered" }), freshRow()];
  assert.deepEqual(parkedCheckRows({ parked: rows }), [], "no run to check");
  assert.deepEqual(parkedResidentIds({ parked: rows }), [RID], "open ones only");
  assert.deepEqual(parkedChoiceIds({ parked: [residentRow({ options: "choice", choiceKeys: ["fix", "skip"] })] }), [RID], "its choice question's labels too");
});
