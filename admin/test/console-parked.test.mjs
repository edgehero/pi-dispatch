import assert from "node:assert/strict";
import { test } from "node:test";
import { CHAT_REFUSALS, parkedVerdictOf } from "@edgehero/pi-dispatch/chat-mode";
import { ACTIONS } from "../src/console/actions.mjs";
import {
  PARKED_ANSWERING, PARKED_ANSWER_HINT, PARKED_CHECKS_MAX, PARKED_CHECK_SKIPPED, PARKED_CHECK_UNREAD, PARKED_CHOICE_HINT, PARKED_ELSEWHERE_TITLE,
  PARKED_FRESH_QUESTION_WHERE, PARKED_QUESTION_WHERE, QUESTION_ANSWER_HINT, QUESTION_CHOICE_HINT, QUESTION_CHOICES_UNREAD, QUESTION_STATE_UNREAD,
  askedText, parkedCheckRows, parkedChoiceIds, parkedResidentIds,
} from "../src/console/panels/parked.mjs";
import { openRequest } from "./helpers/open-request.mjs";

/**
 * One request, answered (issue #1357, the open task's ways to answer; REQ-CONSOLE-SECURITY clause l): what the Parked page
 * drew a card for until Tasks' Needs you took its address. Answer forms for an operator alone, on a console that takes
 * changes, only where the shared verdict says reply AND the planner's own check said ok; the planner's refusal whole in their
 * place; a question's record answered and withdrawn on itself; and which rows a load checks. Every view is canned at a fixed
 * instant: nothing here reads a Valkey or the wall clock.
 */

const T0 = Date.UTC(2026, 9, 18, 12, 0, 0);
const MIN = 60_000;

/** A parked row as the fleet reader's snapshot carries one (`readParkedRuns` plus `pendingScan` and `project`). */
const row = (jobId, over = {}) => ({ target: `acme/web#${jobId.length + 10}`, kind: "github", jobId, parkedAt: T0 - 26 * MIN, ageMs: 26 * MIN, answered: false, chainCount: 2, project: "web", pendingScan: { jobId: null }, ...over });
/** The open task of `rows` (all on one item) for `role`, over what its load read. */
const draw = (role, rows, data = {}, { readOnly = false } = {}) => openRequest([].concat(rows), { role, readOnly, now: T0, data });
const formsOf = (out, action) => out.match(new RegExp(`<form class="act[^"]*" data-action="${action}"[^]*?</form>`, "g")) ?? [];
const forms = (out) => formsOf(out, "parked-answer");
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const OK = { ok: true };

test("the sentences, word for word: where the question is read, why it cannot be answered here, what each answer does", () => {
  assert.equal(PARKED_QUESTION_WHERE, "The question is the run's last message: read it on its issue or pull request, or on its run page while its live transcript is kept (24 hours after the run).");
  assert.equal(PARKED_FRESH_QUESTION_WHERE, "The question is posted on its issue or pull request; an operator reads the copy the skill handed over on the run page of the run that asked.");
  assert.equal(PARKED_ELSEWHERE_TITLE, "This question cannot be answered here");
  assert.equal(PARKED_ANSWER_HINT, "Nothing is sent until you confirm. The answer resumes the run as a reply on its issue would, and is posted there as a comment.");
  assert.equal(QUESTION_ANSWER_HINT, "Nothing is sent until you confirm. The answer starts a new run of the flow that asked, with the question and your answer, and is posted on its item as a comment.");
  assert.equal(PARKED_ANSWERING, "Being answered by the run queued or running on its target now:");
  assert.equal(PARKED_CHECK_UNREAD, "Whether this question can be answered here could not be read; the next refresh checks again.");
  assert.equal(PARKED_CHECK_SKIPPED, "Whether an answer can be built here was not checked on this page; its run page checks, and takes the answer there.");
  assert.equal(PARKED_CHECKS_MAX, 20);
  assert.deepEqual([askedText(1), askedText(3), askedText(0)], ["asked once", "asked 3 times", null]);
  for (const s of [PARKED_QUESTION_WHERE, PARKED_ELSEWHERE_TITLE, PARKED_ANSWER_HINT, PARKED_ANSWERING, PARKED_CHECK_UNREAD, PARKED_CHECK_SKIPPED, ...Object.values(QUESTION_STATE_UNREAD)]) assert.doesNotMatch(s, /[–—]/);
});

test("a request whose words the page does not hold says where they are read, and how often its session was resumed, for both roles; one held says neither where", () => {
  for (const role of ["operator", "viewer"]) {
    const out = draw(role, row("gh-2f6a", { target: "acme/api#131", chainCount: 2 }), { parkedChecks: { "gh-2f6a": OK } });
    assert.match(out, /href="\/run\?id=gh-2f6a"/, `${role}: the asking run is linked`);
    assert.ok(out.includes("Resumed 2 times."), `${role}: the session store's count`);
    assert.equal(out.includes(esc(PARKED_QUESTION_WHERE)), role === "operator", `${role}: where the question is read, for the one who may read it`);
  }
  // A count the session store cannot give is left out, never 0; one resume reads once.
  assert.ok(!draw("viewer", row("gh-1", { chainCount: null })).includes("esumed"));
  assert.ok(draw("viewer", row("gh-2", { chainCount: 1 })).includes("Resumed once."));
  const held = draw("operator", row("gh-3", { question: question({ mode: "resume" }) }), { parkedChecks: { "gh-3": OK }, requestTexts: { texts: { [QID]: { text: "Per key?" } } } });
  assert.ok(held.includes("“Per key?”") && !held.includes(esc(PARKED_QUESTION_WHERE)), held);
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
  assert.ok(no.includes(`<h3 class="wf-h4">${PARKED_ELSEWHERE_TITLE}</h3>`) && no.includes(`<span>${esc(`${refusal}.`)}</span>`), no);
  assert.equal(no.match(/answer on the forge/g)?.length, 1, "nothing is added to the sentence");
  assert.match(no, /<a class="btn btn--sm" href="https:\/\/github\.com\/acme\/web\/issues\/14" rel="noreferrer noopener" target="_blank">Answer on GitHub<\/a>/);
  // An unread check, a null one (no reader) and none at all: said, with the run's page, no form.
  for (const [check, said] of [[{ unreachable: true }, PARKED_CHECK_UNREAD], [null, PARKED_CHECK_SKIPPED], [undefined, PARKED_CHECK_SKIPPED]]) {
    const out = draw("operator", row("gh-3"), { parkedChecks: check === undefined ? {} : { "gh-3": check } });
    assert.ok(out.includes(`${said} <a class="link" href="/run?id=gh-3">Open its run</a>`) && forms(out).length === 0, out);
  }
  for (const out of [draw("viewer", row("gh-1"), { parkedChecks: { "gh-1": OK } }), draw("operator", row("gh-1"), { parkedChecks: { "gh-1": OK } }, { readOnly: true }), draw("viewer", row("gh-2"), { parkedChecks: { "gh-2": { refusal } } })]) {
    assert.ok(!out.includes("data-action") && !out.includes("<textarea") && !out.includes("<form"), "no control");
    for (const s of [PARKED_ELSEWHERE_TITLE, PARKED_CHECK_UNREAD, PARKED_CHECK_SKIPPED]) assert.ok(!out.includes(s), s);
  }
  // A check keyed by a prototype's name is no check.
  const proto = draw("operator", row("__proto__"), { parkedChecks: {} });
  assert.ok(proto.includes(PARKED_CHECK_SKIPPED) && forms(proto).length === 0);
});

test("the refusal capitalises a sentence that opens with a word, ends with one full stop, and is trimmed", () => {
  const said = (refusal) => /<p class="wf-say">.*?<\/span> <span>([^<]*)<\/span><\/p>/.exec(draw("operator", row("gh-1"), { parkedChecks: { "gh-1": { refusal } } }))?.[1] ?? null;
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
    // The facts are a viewer's too: being answered and not known are what both roles read.
    const viewer = draw("viewer", p, { parkedChecks: { "gh-1": OK } });
    if (kind === "answering") for (const page of [out, viewer]) assert.ok(page.includes(`${PARKED_ANSWERING} <a class="link code" href="/run?id=gh-77">gh-77</a>.`), page);
    if (kind === "unknown" || kind === "tooMany") for (const page of [out, viewer]) assert.ok(page.includes(`<p class="ny__s">${esc(v.says)}</p>`), `${said}: the shared verdict's sentence`);
    if (kind === "tooMany") assert.equal(v.says, CHAT_REFUSALS.parkedTooMany);
    assert.ok(!viewer.includes("<form"));
  }
});

test("the form's fields are the parked-answer action's own, as the script and the planner read them; one solid button, the answer kind", () => {
  const out = draw("operator", row("gh-1"), { parkedChecks: { "gh-1": OK } });
  const fields = ACTIONS.find((a) => a.name === "parked-answer").fields;
  assert.deepEqual([...fields], ["jobId", "text", "decision", "choice", "answers", "draftRunId", "draftDigest", "keep"]);
  const [form] = forms(out);
  const names = [...form.matchAll(/\sname="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(names.sort(), ["jobId", "text"], "an answer in words carries text and its run; a decision, a choice and a draft are other branches");
  const area = /<textarea[^>]*>/.exec(form)?.[0] ?? "";
  assert.ok(/\sname="text"/.test(area) && /\srequired/.test(area) && /\smaxlength="8192"/.test(area), area);
  assert.ok(form.includes(`for="${/\sid="([^"]+)"/.exec(area)?.[1]}"`), "the textarea is labelled");
  assert.match(form, /<button class="btn btn--sm btn--answer" type="submit">/, "the answer's own button kind");
  assert.ok(form.includes(PARKED_ANSWER_HINT));
  assert.match(form, /^<form class="act field"[^>]* data-slot-here>/, "its preview opens right under it");
  assert.equal(out.match(/btn--(?:answer|primary)\b/g)?.length ?? 0, 1, "one solid button");
  assert.doesNotMatch(out, /btn--(?:paid|danger|primary)\b/);
  // A rule may have drafted it: the box then waits for the script, which a person's answer needs for its preview.
  const ruled = draw("operator", row("gh-1"), { parkedChecks: { "gh-1": OK }, answerer: { state: "ok", rules: [{ id: "r" }], rows: [] } });
  assert.match(ruled, /<button class="btn btn--sm btn--answer" type="submit" data-answerer-control disabled>/);
  assert.match(ruled, /<noscript>/);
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

test("issue #917: a fresh question says how often it was asked and links its run, and only an operator gets its forms", () => {
  for (const role of ["operator", "viewer"]) {
    const out = draw(role, freshRow());
    assert.ok(out.includes("Asked 3 times."), role);
    assert.match(out, /href="\/run\?id=gh-ask"/, `${role}: the asking run is linked`);
    assert.equal(forms(out).length, 0, `${role}: no parked-answer form for a fresh question`);
  }
  assert.ok(draw("operator", freshRow()).includes(esc(PARKED_FRESH_QUESTION_WHERE)));
  for (const out of [draw("viewer", freshRow()), draw("operator", freshRow(), {}, { readOnly: true })]) assert.ok(!out.includes("data-action"), "no form");
});

test("issue #917: an operator answers a fresh question on its record, by its id and generation: approve and decline, or one answer box, and withdraws it", () => {
  const decide = draw("operator", freshRow());
  const both = answers(decide);
  assert.equal(both.length, 2, "approve and decline");
  for (const f of both) assert.ok(f.includes(`name="questionId" value="${QID}"`) && f.includes('name="generation" value="3" data-type="int"'), f);
  assert.ok(both[0].includes('name="decision" value="approve"') && both[1].includes('name="decision" value="decline"'));
  const [withdraw] = formsOf(decide, "question-withdraw");
  assert.match(withdraw, /name="questionId" value="d{64}"[^]*name="generation" value="3" data-type="int"[^]*Withdraw the question/);
  const free = answers(draw("operator", freshRow({ options: "free-text", cue: "information", cueWords: "Awaiting information" })));
  assert.equal(free.length, 1);
  assert.match(free[0], /<textarea[^>]*name="text"[^>]*required/);
  assert.ok(free[0].includes(esc(QUESTION_ANSWER_HINT)));
  assert.deepEqual(parkedCheckRows({ parked: [freshRow()] }), [], "the parked run planner is never asked for a fresh question");
});

test("issue #917: a resume-mode park with a question keeps its own answer form, plus Withdraw; a record that could not be read says so, for both roles", () => {
  const resume = row("gh-park", { question: question({ mode: "resume", options: "free-text", cue: "input", cueWords: "Awaiting input", askCount: 1, generation: 1 }) });
  const out = draw("operator", resume, { parkedChecks: { "gh-park": OK } });
  assert.equal(forms(out).length, 1, "the parked run's own answer form");
  assert.equal(formsOf(out, "question-withdraw").length, 1);
  for (const state of ["unreachable", "unknown", "newer"]) for (const role of ["operator", "viewer"]) for (const mode of ["resume", "fresh"]) {
    const unread = draw(role, row("gh-park", { answered: null, question: { id: QID, state, mode, cue: "input", cueWords: "Awaiting input" } }), { parkedChecks: { "gh-park": OK } });
    assert.ok(unread.includes(esc(QUESTION_STATE_UNREAD[state])), `${role} ${mode} ${state}`);
    assert.ok(!unread.includes('data-action="question-withdraw"') && !unread.includes('data-action="question-answer"'), "nothing is done on a state nobody could read");
  }
});

// Issue #1165: a choice question. An operator gets one button per choice, each its label escaped (the operator's load reads
// the labels), or its key where they could not be read; a viewer reads nothing of the choices, labels or keys.
const CHOICE_LABELS = [{ key: "fix", label: "Fix <it> now" }, { key: "review", label: "Ask for a review" }, { key: "skip", label: "Leave it" }];
const choiceQuestion = (over = {}) => ({ options: "choice", choiceKeys: CHOICE_LABELS.map((c) => c.key), cue: "decision", cueWords: "Awaiting decision", askCount: 1, generation: 2, ...over });

test("issue #1165: an operator answers a fresh choice question with one button per choice, each its label escaped, posting the key", () => {
  const out = draw("operator", freshRow(choiceQuestion()), { questionChoices: { choices: { [QID]: CHOICE_LABELS } } });
  const all = answers(out);
  const buttons = all.slice(0, 3);
  assert.equal(all.length, 4, "one form per choice, and one for the person's own words (#1566)");
  assert.ok(all[3].includes('<textarea') && all[3].includes('name="text"') && !all[3].includes('name="decision"') && !all[3].includes('name="choice"'), all[3]);
  for (const [i, form] of buttons.entries()) {
    assert.ok(form.includes(`name="questionId" value="${QID}"`) && form.includes('name="generation" value="2" data-type="int"') && form.includes('name="decision" value="choice"'), form);
    assert.ok(form.includes(`name="choice" value="${CHOICE_LABELS[i].key}"`), form);
    assert.ok(form.includes(`>${esc(CHOICE_LABELS[i].label)}</button>`), form);
    assert.doesNotMatch(form, /<textarea/);
  }
  assert.ok(!out.includes("Fix <it> now"), "a label is text, never markup");
  assert.ok(out.includes(esc(QUESTION_CHOICE_HINT)));
  assert.equal(formsOf(out, "question-withdraw").length, 1);
  // The labels unread: the buttons read the keys; nothing known at all: a sentence instead of a form.
  const keys = answers(draw("operator", freshRow(choiceQuestion()), { questionChoices: { unreachable: true } }));
  assert.deepEqual(keys.map((f) => />([^<]*)<\/button>/.exec(f)?.[1]), ["fix", "review", "skip", "Preview the answer"]);
  const none = draw("operator", freshRow(choiceQuestion({ choiceKeys: undefined })));
  assert.ok(none.includes(esc(QUESTION_CHOICES_UNREAD)) && answers(none).length === 1 && !answers(none)[0].includes('name="choice"'));
  assert.deepEqual(parkedChoiceIds({ parked: [freshRow(choiceQuestion()), freshRow(), row("gh-x")] }), [QID], "the rows whose labels a load reads");
});

test("issue #1165: a viewer reads nothing of a choice question's choices: no form, no label, no key", () => {
  const out = draw("viewer", freshRow(choiceQuestion()), { questionChoices: { choices: { [QID]: CHOICE_LABELS } } });
  assert.ok(!out.includes("<form"), "a viewer answers nothing");
  for (const word of ["Fix &lt;it&gt; now", "Ask for a review", "Leave it", ">fix<", ">review<", ">skip<", "choice"]) assert.ok(!out.includes(word), word);
});

test("issue #1165: a resume-mode choice question is answered through its parked run, one button per choice posting parked-answer with the key", () => {
  const resume = row("gh-park", { question: question(choiceQuestion({ mode: "resume", generation: 1 })) });
  const out = draw("operator", resume, { parkedChecks: { "gh-park": OK }, questionChoices: { choices: { [QID]: CHOICE_LABELS } } });
  const all = forms(out);
  const buttons = all.slice(0, 3);
  assert.equal(all.length, 4, "a button per choice, and a box for the person's own words (#1566)");
  assert.ok(all[3].includes('<textarea') && all[3].includes('name="jobId" value="gh-park"') && !all[3].includes('name="choice"'), all[3]);
  for (const [i, form] of buttons.entries()) {
    assert.ok(form.includes('name="jobId" value="gh-park"') && form.includes(`name="choice" value="${CHOICE_LABELS[i].key}"`) && !form.includes('name="decision"'), form);
    assert.ok(form.includes(`>${esc(CHOICE_LABELS[i].label)}</button>`), form);
    assert.doesNotMatch(form, /<textarea/);
  }
  assert.ok(out.includes(esc(PARKED_CHOICE_HINT)));
  // Its choices unknown: a sentence, and the box alone.
  const none = draw("operator", row("gh-park", { question: question(choiceQuestion({ mode: "resume", choiceKeys: undefined })) }), { parkedChecks: { "gh-park": OK } });
  assert.ok(none.includes(esc(QUESTION_CHOICES_UNREAD)) && forms(none).length === 1 && !none.includes(esc(PARKED_CHOICE_HINT)));
  assert.equal(formsOf(out, "question-withdraw").length, 1);
});

test("issue #1357: two requests on one task are both there, each with its own answer; one being answered is said beside the one that waits", () => {
  const other = "9".repeat(64);
  const out = draw("operator", [{ ...freshRow() }, { ...freshRow({ id: other, generation: 1 }), jobId: "gh-ask2", parkedAt: T0 - 5 * MIN }, row("gh-old", { target: "acme/web#1360", pendingScan: { jobId: "gh-77" }, answering: "gh-77" })]);
  assert.equal(answers(out).length, 4, "approve and decline, twice");
  for (const id of [QID, other]) assert.equal(answers(out).filter((f) => f.includes(`value="${id}"`)).length, 2, id.slice(0, 4));
  assert.equal(new Set([...out.matchAll(/<textarea id="([^"]+)"/g)].map((m) => m[1])).size, 2, "a box each, with an id of its own");
  assert.ok(out.includes(`${PARKED_ANSWERING} <a class="link code" href="/run?id=gh-77">gh-77</a>.`));
  assert.equal(out.match(/btn--answer\b/g)?.length, 1, "one solid button: the first one's");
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
