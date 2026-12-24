import assert from "node:assert/strict";
import { test } from "node:test";
import { questionSetText } from "@edgehero/pi-dispatch/request-contract";
import { setAnswerOf } from "@edgehero/pi-dispatch/question-set";
import { answerTargetForChat, parkedForChat } from "../src/chat-reads.mjs";
import { draftAnswer } from "../src/chat-service.mjs";
import { AGENT_READ_PRIVATE_FIELDS } from "../src/agent-read.mjs";
import { answerPreviewWords } from "../src/console/actions.mjs";
import { SET_WORDS } from "../src/console/question-set-part.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { answeredWords } from "../src/words.mjs";
import { planQuestionAnswer, planParkedAnswer, SET_ALONE } from "../src/job-actions.mjs";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ANSWERS, ANSWER_TEXT, ASKS_BACK, QUESTION_SET_DRAW, SET, drawSet } from "./helpers/question-set-goldens.mjs";
import { Event, runConsoleScript, shown } from "./helpers/script-dom.mjs";
import { TASK_DRAW } from "./helpers/task-page-goldens.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// A set of questions (issue #1566, the WorkQuestions card): what its form posts, that a suggestion counts only once a person
// pressed for it, what both planners make of the answers, and what each role and each kind of console reads of one.

const URL_131 = "/tasks/github%3Aacme%2Fapi%23131";
const page = async (state = "task-set.operator") => runConsoleScript(CONSOLE_SCRIPT, await QUESTION_SET_DRAW[state](), { url: URL_131 });
const formOf = (w) => w.document.querySelector("form[data-set]");
const all = (el, sel) => [...el.querySelectorAll(sel)];
const click = (el) => el.dispatchEvent(new Event("click", { bubbles: true }));
const change = (el) => el.dispatchEvent(new Event("change", { bubbles: true }));
const open = (w) => all(formOf(w), ".wq-one").findIndex(shown);
const said = (w) => all(formOf(w), "[data-set-said]").map((el) => el.textContent);
const part = (w) => all(formOf(w), ".wq-one")[open(w)];
const use = (w) => click(part(w).querySelector("[data-set-use]"));
const pick = (w, value) => { for (const row of all(part(w), ".wq-opt input")) row.checked = row.value === value; change(all(part(w), ".wq-opt input").find((r) => r.checked)); };
const write = (w, words) => { const box = part(w).querySelector("textarea"); w.type(box, words); box.dispatchEvent(new Event("input", { bubbles: true })); };
const send = (w) => formOf(w).querySelector("button[type=submit]");
const text = (html) => html.replace(/<script[^]*?<\/script>|<style[^]*?<\/style>/g, " ").replace(/<[^>]*>/g, " ").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ");
const ask = (html) => { const at = html.indexOf('id="p-wt-ask"'); const end = html.indexOf('<section id="p-', at + 10); return html.slice(at, end < 0 ? undefined : end); };

test("one question stands at a time; a suggestion counts once it is used, and Submit sends every answer as one", async () => {
  const w = await page();
  assert.equal(open(w), 0);
  assert.deepEqual(said(w), ["Suggested: Per API key", "Suggested: Refuse and say when", "Yours to decide", "0 of 3 answered"]);
  assert.equal(send(w).disabled, true, "what pi suggests is no answer");
  use(w);
  assert.equal(open(w), 1, "the next question that is still open");
  assert.deepEqual(said(w), ["Per API key", "Suggested: Refuse and say when", "Yours to decide", "1 of 3 answered"]);
  assert.equal(w.document.activeElement.textContent, "What happens at the limit?", "a screen reader is told where it is");
  assert.deepEqual(w.document.scrolls.slice(-2).map((s) => [s.el.getAttribute("class"), s.options]), [["wq-steps", { block: "nearest" }], ["wq-q", { block: "nearest" }]], "the questions across the top and its heading are brought into the window");
  use(w);
  // Nothing is suggested for the third: Use this answer with nothing picked stays, and counts nothing.
  use(w);
  assert.deepEqual([open(w), said(w)[3]], [2, "2 of 3 answered"]);
  write(w, "On 1 Feb, with a mail to customers first");
  assert.equal(all(part(w), ".wq-opt input").find((r) => r.checked).value, "_words", "words typed are the person's own answer");
  assert.equal(said(w)[3], "2 of 3 answered", "and count once they are used");
  use(w);
  assert.deepEqual([open(w), said(w)[3], send(w).disabled], [3, "All 3 answered", false]);
  assert.deepEqual(all(formOf(w), "[data-set-answer]").map((el) => el.textContent), ["Per API key", "Refuse and say when", "On 1 Feb, with a mail to customers first"]);
  assert.equal(w.fetch.calls.length, 0, "nothing is asked of the server before Send");
  w.submit(formOf(w));
  assert.deepEqual(w.fetch.open("/api/act/parked-answer/preview").body, { jobId: "gh-2f6a", answers: ANSWERS.map((a) => ({ ...a })) });
});

test("Take pi's suggestions takes the ones there are, over no answer, and stops at the first question that has none", async () => {
  const w = await page();
  pick(w, "per-account");
  use(w);
  click(part(w).querySelector("[data-set-take]"));
  assert.deepEqual([open(w), said(w)], [2, ["Per account", "Refuse and say when", "Yours to decide", "2 of 3 answered"]]);
  assert.equal(shown(part(w).querySelector("[data-set-take]")), false, "nothing is left to take");
});

test("another choice takes a counted answer back until it is used; Change goes to its question", async () => {
  const w = await page();
  use(w);
  use(w);
  pick(w, "launch");
  use(w);
  assert.equal(send(w).disabled, false);
  click(all(formOf(w), "[data-set-change]")[0]);
  assert.equal(open(w), 0);
  assert.equal(said(w)[3], "All 3 answered", "looking changes nothing");
  pick(w, "both");
  assert.deepEqual([said(w)[0], said(w)[3], send(w).disabled], ["Suggested: Per API key", "2 of 3 answered", true]);
  use(w);
  assert.deepEqual([open(w), said(w)[0]], [3, "Both"], "back to Submit, where every question has its answer");
});

test("a question for pi can go before every question is answered, and says so", async () => {
  const w = await page();
  use(w);
  click(all(formOf(w), "[data-set-step]")[2]);
  write(w, "What do customers see on the first day?");
  part(w).querySelector("[data-set-ask]").checked = true;
  change(part(w).querySelector("[data-set-ask]"));
  use(w);
  assert.equal(open(w), 1, "the one still open can be answered too");
  click(all(formOf(w), "[data-set-step]")[3]);
  assert.deepEqual([said(w)[2], said(w)[3], send(w).textContent, send(w).disabled], ["You ask: What do customers see on the first day?", "With a question for pi", SET_WORDS.sendAsk, false]);
  w.submit(formOf(w));
  assert.deepEqual(w.fetch.open("/api/act/parked-answer/preview").body, { jobId: "gh-2f6a", answers: ASKS_BACK.map((a) => ({ ...a })) });
});

test("a set of one has no steps: its question, its choices and Send answer, which is the press that counts", async () => {
  const w = await page("task-set-one.operator");
  assert.equal(formOf(w).querySelector(".wq-steps"), null);
  assert.equal(formOf(w).querySelector("[data-set-use]"), null);
  assert.deepEqual([send(w).textContent, send(w).disabled], [SET_WORDS.sendOne, false]);
  w.submit(formOf(w));
  assert.deepEqual(w.fetch.open("/api/act/parked-answer/preview").body, { jobId: "gh-2f6a", answers: [{ key: "limit", choice: "per-key" }] });
  const none = await page("task-set-again.operator");
  assert.equal(send(none).disabled, true, "with nothing suggested nothing is sent before a pick");
});

test("Enter on a choice uses it and sends nothing; a half answered set holds its panel against an update", async () => {
  const w = await page();
  const row = all(part(w), ".wq-opt input").find((r) => r.checked);
  const enter = new Event("keydown", { bubbles: true, key: "Enter" });
  row.dispatchEvent(enter);
  assert.deepEqual([open(w), w.fetch.calls.length], [1, 0]);
  const stream = w.streams[0];
  stream.emit("panel", JSON.stringify({ id: "p-wt-ask", html: "<h2>Drawn anew</h2>" }));
  assert.ok(formOf(w), "the answers given so far stay");
  assert.equal(said(w)[0], "Per API key");
});

test("a question asked without a conversation posts its record and generation beside the answers", async () => {
  const w = await page("task-set-fresh.operator");
  use(w);
  use(w);
  pick(w, "at-once");
  use(w);
  w.submit(formOf(w));
  const { body } = w.fetch.open("/api/act/question-answer/preview");
  assert.deepEqual([body.questionId, body.generation, body.answers], ["a".repeat(64), 1, [{ key: "limit", choice: "per-key" }, { key: "at-limit", choice: "refuse" }, { key: "start", choice: "at-once" }]]);
});

test("the form's words: every choice is explained beside it, a suggestion is marked, and nothing pi wrote is markup", async () => {
  const hostile = [{ key: "a", name: "<b>N</b>", question: "<img src=x>?", text: "<script>1</script>", details: [{ title: "<i>t</i>", body: "<u>b</u>" }], choices: [{ key: "x", label: "\"><svg>", note: "<n>", why: "<w>", effect: "<e>", undo: "<o>" }], suggested: "x" }, SET[2]];
  const html = ask(await drawSet(hostile));
  for (const raw of ["<b>N</b>", "<img src=x>", "<script>1", "<i>t</i>", "<u>b</u>", "\"><svg>", "<n>", "<w>", "<e>", "<o>"]) assert.ok(!html.includes(raw), raw);
  const page131 = text(ask(await drawSet(SET)));
  for (const c of SET[0].choices) for (const words of [c.label, c.note, c.why, c.effect, c.undo].filter(Boolean)) assert.ok(page131.includes(words), words);
  assert.equal((ask(await drawSet(SET)).match(/<em>pi suggests<\/em>/g) ?? []).length, 2);
  assert.ok(page131.includes("Type your own Or ask pi something back"));
});

test("who reads what: a viewer how many, a read-only console the questions without a choice, and a console that cannot answer the whole ask", async () => {
  const viewer = text(ask(await QUESTION_SET_DRAW["task-set.viewer"]()));
  assert.match(viewer, /3 questions, 1 block/);
  for (const words of ["export limit count", "Per API key", "Limit", "three decisions"]) assert.ok(!viewer.includes(words), words);
  const read = text(ask(await QUESTION_SET_DRAW["task-set-read-only.operator"]()));
  assert.match(read, /1\. Limit: What does the export limit count\? 2\. At the limit: What happens at the limit\?/);
  for (const words of ["Per account", "suggest", "Refuse and say when", "data-action"]) assert.ok(!read.includes(words), words);
  const elsewhere = text(ask(await QUESTION_SET_DRAW["task-set-elsewhere.operator"]()));
  assert.match(elsewhere, /This question cannot be answered here/);
  assert.match(elsewhere, /per-key: Per API key \(suggested\)/, "so a person can answer it by its keys on the forge");
  assert.ok(!(await QUESTION_SET_DRAW["task-set-elsewhere.operator"]()).includes("data-set="));
  for (const role of ["viewer"]) for (const state of ["tasks-set", "needs-set"]) assert.ok(!text(await QUESTION_SET_DRAW[`${state}.${role}`]()).includes("What does the export limit count"), state);
});

test("a set is one item wherever requests are listed: its count and its first question, and Answer leads to its task", async () => {
  for (const state of ["tasks-set.operator", "needs-set.operator"]) {
    const html = await QUESTION_SET_DRAW[state]();
    assert.match(text(html), /What does the export limit count\? And 2 more: At the limit, Start\./, state);
    assert.match(text(html), /3 questions/, state);
    assert.ok(!html.includes("data-set="), "its form is on its task alone");
  }
  const beside = await QUESTION_SET_DRAW["tasks-set-open.operator"]();
  assert.match(beside, /href="\/tasks\/github%3Aacme%2Fapi%23131"><svg[^]{0,120}<\/svg>Answer 3 questions</);
  assert.ok(!/data-action="parked-answer"/.test(beside), "no box beside the board would take one answer for three questions");
});

test("the steps of an answer say that a council votes on each question of a set and settles all or none, to each role in its own words, and what else the way it was asked changes", async () => {
  const steps = async (state) => { const html = await QUESTION_SET_DRAW[state](); return text(html.slice(html.indexOf('id="p-wt-journey"'))).slice(0, 1200); };
  const asked = await steps("task-set.operator");
  assert.match(asked, /Others look first A project's council votes on each question with named choices, and settles all of them or none\. No rule drafts an answer\./);
  assert.match(asked, /You answer Each question with a choice or your own words, all in one go, or a question back\. You preview it/);
  assert.match(asked, /In the same session, from where it stopped/);
  assert.match(await steps("task-set-fresh.operator"), /keeps no conversation[^]*Others look first[^]*A new run starts/);
  assert.match(await steps("task-set.viewer"), /A person answers Each question with a choice or their own words, all in one go, or a question back\. An operator previews it/);
});

test("Why you says on the request itself that a set no council looked at was asked together, in either mode, and a question with named choices does not (issues #1241, #1566)", async () => {
  const why = "pi asked these questions together, and no rule drafts the answers to a set";
  for (const state of ["task-set.operator", "task-set-fresh.operator", "task-set-one.operator"]) assert.ok(text(ask(await QUESTION_SET_DRAW[state]())).includes(why), state);
  assert.ok(!text(ask(await TASK_DRAW["task-question.operator"]())).includes("asked these questions together"));
});

test("asked again, a set says how many there were, and an answered one what was given", async () => {
  assert.match(text(ask(await QUESTION_SET_DRAW["task-set-again.operator"]())), /Sets asked 2 so far, this one the last: only what is still open should be in it/);
  // One that was answered in between counts too: the record's own count of asks starts again there, the task's does not.
  assert.match(text(ask(await drawSet(SET, { asked: { generation: 3, askCount: 1 } }))), /Sets asked 3 so far/);
  assert.doesNotMatch(text(ask(await drawSet(SET))), /Sets asked/);
  assert.match(text(ask(await QUESTION_SET_DRAW["task-set-answered.operator"]())), /Answered all 3 questions on api#131/);
  assert.match(text(ask(await QUESTION_SET_DRAW["task-set-asked-back.operator"]())), /Asked pi something first on api#131/);
  assert.equal(answeredWords({ item: "acme/api#131", said: { set: { asks: false, questions: 1 } } }), "Answered the question on api#131");
});

test("the Assistant drafts a set as one card: every answer judged by the set's own rule, a suggestion only as it is named, an open question never sent", async () => {
  const q = { id: "a".repeat(64), state: "open", mode: "resume", cue: "decision", options: "free-text", generation: 1 };
  const parked = (questions) => ({ snapshot: { parked: [{ kind: "github", target: "acme/api#131", jobId: "gh-2f6a", reason: "awaiting-input", question: q, answered: false, pendingScan: { jobId: null } }] }, requestTexts: { texts: { [q.id]: { text: "x", ...(questions ? { request: { questions } } : {}) } } }, parkedChecks: {} });
  const target = (questions) => answerTargetForChat({ jobId: "gh-2f6a" }, { pages: { loadPageData: async () => parked(questions) }, pageDeps: {}, readOnly: () => false }, { role: "operator", person: "alice" });
  const set = (await target(SET)).target;
  assert.deepEqual([set.action, set.names, set.takes, set.set.map((q) => q.key)], ["parked-answer", { jobId: "gh-2f6a" }, "set", ["limit", "at-limit", "start"]]);
  const whole = draftAnswer({ answers: ANSWERS }, set);
  assert.deepEqual([whole.body, whole.open], [{ jobId: "gh-2f6a", answers: ANSWERS.map((a) => ({ ...a })) }, 0], "the body the task's own form sends");
  assert.deepEqual(whole.said.set.map((r) => [r.key, r.label ?? null, r.suggested]), [["limit", "Per API key", true], ["at-limit", "Refuse and say when", true], ["start", null, false]]);
  const part = draftAnswer({ answers: ANSWERS.slice(0, 2) }, set);
  assert.deepEqual([part.open, part.body.answers.length], [1, 2], "one left out is open, whatever pi suggests");
  assert.equal(draftAnswer({ answers: ANSWERS.slice(1, 2) }, set).open, 2);
  assert.equal(draftAnswer({ answers: ASKS_BACK }, set).open, 0, "a question back leaves the rest open on purpose");
  const no = (input) => draftAnswer(input, set).refusal;
  // Issue #1364: a question is named by its place in the set, whatever was left out before it.
  assert.match(no({ answers: [{ key: set.set[1].key, choice: "no-such-choice" }] }), /question 2 /);
  for (const input of [{}, { answers: [] }]) assert.match(no(input), /^this asks 3 questions at once: answer with answers, .* by the questions' keys: limit, at-limit, start$/);
  for (const beside of [{ choice: "per-key" }, { decision: "approve" }, { text: "yes" }, { todo: "done" }]) assert.match(no({ answers: ANSWERS, ...beside }), /and nothing beside it$/);
  assert.match(no({ answers: [{ key: "limit", choice: "per-team" }] }), /question 1 \(Limit\)/);
  assert.match(no({ answers: [{ key: "other", choice: "x" }] }), /names no question of this set/);
  assert.match(no({ answers: [{ key: "limit", choice: "per-key", words: "both" }] }), /takes one way/);
  assert.match(no({ answers: [{ key: "limit", words: "use ghp_abcdefghijklmnopqrstuvwxyz0123456789" }] }), /a key or a token/);
  for (const refusal of [no({ answers: [{ key: "other", choice: "x" }] }), no({ answers: [{ key: "limit", choice: "per-team" }] })]) assert.doesNotMatch(refusal, /queued/, "nothing was to be queued");
  assert.match(draftAnswer({ answers: ANSWERS }, { ...set, takes: "text" }).refusal, /this asks one$/);
  // One asked without a conversation is answered on its record, of the generation read now.
  Object.assign(q, { mode: "fresh" });
  assert.deepEqual(await target(SET).then(({ target: t }) => [t.action, t.names, t.takes]), ["question-answer", { questionId: q.id, generation: 1 }, "set"]);
  Object.assign(q, { mode: "resume" });
  assert.equal((await target(null)).target.takes, "text", "a single question is drafted as before");
});

test("the Assistant reads a set's questions for an operator alone, marked as the run's words", async () => {
  const q = { id: "a".repeat(64), state: "open", mode: "resume", cue: "decision", options: "free-text", generation: 1 };
  const data = { snapshot: { parked: [{ kind: "github", target: "acme/api#131", jobId: "gh-2f6a", reason: "awaiting-input", question: q, answered: false, pendingScan: { jobId: null } }] }, requestTexts: { texts: { [q.id]: { text: "x", request: { questions: SET } } } }, now: 0 };
  const read = (role) => parkedForChat({}, { pages: { loadPageData: async () => data }, pageDeps: {}, readOnly: () => false }, { role, person: "alice" });
  const item = (await read("operator")).items[0];
  assert.deepEqual(item.questions.map((one) => [one.key, one.text, one.choices.map((c) => c.key), one.suggests]), SET.map((one) => [one.key, one.question, one.choices.map((c) => c.key), one.suggested ?? null]));
  assert.ok(AGENT_READ_PRIVATE_FIELDS.has("text"), "the field its words stand in marks the answer as outside text");
  assert.doesNotMatch(JSON.stringify(await read("viewer")), /export limit count/);
});

// ---- the planners ----

const T0 = Date.UTC(2026, 11, 22, 12, 0, 0);
const QID = "c".repeat(64);
const record = (over = {}) => ({ version: 1, id: QID, state: "open", mode: "fresh", kind: "github", repo: "acme/api", target: { type: "issue", number: 131 }, flow: "triage", key: "limit", cue: "decision", options: "free-text", generation: 2, askCount: 2, askedRunId: "gh-ask", askedAt: T0, expiresAt: T0 + 1, runs: ["gh-ask"], text: questionSetText(SET), request: { questions: SET, askedRunId: "gh-ask" }, continueJobJson: JSON.stringify({ kind: "github", repo: "acme/api", flow: "triage" }), ...over });
const reading = (raw) => () => ({ on() {}, disconnect() {}, async get(key) { return key === undefined || String(key).includes(QID) ? raw : null; }, async hgetall() { return {}; }, async smembers() { return []; }, async eval() { throw new Error("no write"); } });
const fresh = (over = {}, rec = record()) => planQuestionAnswer({ url: "redis://unused", id: QID, generation: 2, by: "ops", answers: ANSWERS, redisFn: reading(JSON.stringify(rec)), random: () => Buffer.alloc(8, 1), now: () => T0, ...over });

test("a set asked without a conversation is answered as one job whose comment holds every answer", async () => {
  const got = await fresh();
  assert.equal(got.refusal, undefined, got.refusal);
  assert.equal(got.plan.job.trigger.comment.body, ANSWER_TEXT);
  assert.equal(ANSWER_TEXT, "My answers to all 3 questions:\n\n1. Limit: Per API key (per-key)\n2. At the limit: Refuse and say when (refuse)\n3. Start, in my own words: On 1 Feb, with a mail to customers first");
  assert.deepEqual(got.plan.said, { decision: null, label: null, words: null, set: { asks: false, questions: 3 } });
  assert.deepEqual((await fresh({ answers: ASKS_BACK })).plan.said.set, { asks: true, questions: null });
  assert.equal(got.ask, "1. What does the export limit count? 2. What happens at the limit? 3. When does the limit start?", "the preview quotes the questions, not every choice in one line");
});

test("a set's answers are judged against what the record holds now, and never beside another kind of answer", async () => {
  const says = async (over, rec) => (await fresh(over, rec)).refusal;
  assert.match(await says({ answers: ANSWERS.slice(0, 2) }), /question 3 \(Start\) has no answer yet/);
  assert.match(await says({}, record({ request: { questions: SET.slice(1), askedRunId: "gh-ask" } })), /names no question of this set|one for each question/);
  assert.match(await says({}, record({ request: { questions: SET, askedRunId: "gh-earlier" } })), /is not a set/, "an earlier ask's questions are not this one's");
  assert.match(await says({}, record({ request: null })), /is not a set/);
  assert.match(await says({ generation: 1 }), /asked again since the page was drawn/);
  for (const beside of [{ text: "yes" }, { decision: "approve" }, { decision: "choice", choice: "per-key" }]) assert.equal(await says(beside), SET_ALONE);
  assert.match(await says({ answers: "all" }), /one for each question/);
  // Words alone still answer it, as a comment on the forge does.
  assert.equal((await fresh({ answers: null, text: "Per key, refuse, on 1 Feb" })).plan.job.trigger.comment.body, "Per key, refuse, on 1 Feb");
});

test("a parked run's set is refused before any queue is read where an answer is missing or it asked none", async () => {
  const logsDir = tempDir("pd-1566-parked-");
  mkdirSync(logsDir, { recursive: true });
  const triggersPath = join(logsDir, "triggers.json");
  writeFileSync(triggersPath, JSON.stringify({ triggers: [] }));
  const iso = (ms) => new Date(ms).toISOString();
  writeFileSync(join(logsDir, "gh-ask.json"), JSON.stringify({ v: 1, jobId: "gh-ask", kind: "github", target: "acme/api#131", flow: "triage", outcome: "completed", reason: "awaiting-input", startedAt: iso(T0 - 120_000), endedAt: iso(T0 - 60_000), question: { id: QID, generation: 2, role: "ask", mode: "resume", cue: "decision" } }));
  const resume = (over = {}) => record({ mode: "resume", sessionKey: "s", host: "h", continueJobJson: undefined, ...over });
  const parked = (over = {}, rec = resume()) => planParkedAnswer({ url: "redis://unused", logsDir, jobId: "gh-ask", text: "", answers: ANSWERS, by: "ops", triggersPath, runsFn: async () => [], redisFn: reading(JSON.stringify(rec)), queueFn: () => { throw new Error("the queue"); }, now: () => T0, ...over });
  assert.match((await parked({ answers: ANSWERS.slice(1) })).refusal, /question 1 \(Limit\) has no answer yet/);
  assert.match((await parked({}, resume({ request: null }))).refusal, /is not a set/);
  assert.equal((await parked({ text: "yes" })).refusal, SET_ALONE);
  assert.equal((await parked({ draftRunId: "gh-a41c", draftDigest: "c".repeat(64) })).refusal, SET_ALONE);
  assert.match((await parked()).refusal, /the queue/, "a whole set goes on to the checks every answer meets");
});

test("the preview names what is sent, and that a question for pi starts one more run", () => {
  const plan = (set) => ({ kind: "parked-answer", jobId: "gh-2f6a", target: "acme/api#131", forge: "github", said: { decision: null, label: null, words: null, set }, job: { parkedReply: true, console: { by: "ops" }, trigger: { comment: { body: ANSWER_TEXT } } } });
  const whole = answerPreviewWords(plan({ asks: false, questions: 3 }), { by: "ops", ask: "x" });
  assert.deepEqual([whole.title, whole.done], ["Answer all 3 questions on api#131", "Answered all 3 questions on api#131"]);
  assert.ok(!whole.lines.some((l) => /asks again/.test(l)));
  const first = answerPreviewWords(plan({ asks: true, questions: null }), { by: "ops", ask: "x" });
  assert.equal(first.title, "Ask pi something first on api#131");
  assert.ok(first.lines.includes("pi answers your question first and then asks again what is still open. What you answered already goes with it and stands."));
});

test("the golden's answers are what the shared judge makes of them", () => {
  assert.equal(setAnswerOf(SET, ANSWERS).text, ANSWER_TEXT);
  assert.equal(setAnswerOf(SET, ASKS_BACK).asks, true);
});
