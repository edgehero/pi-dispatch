import { loginPinKey, writeLoginPin } from "@edgehero/pi-dispatch/login-pins";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { askerRunDigest, entryQuestionDigest } from "@edgehero/pi-dispatch/pickup-file-gates";
import { parseTriggers, TRIGGERS_FILE_VERSION } from "@edgehero/pi-dispatch/triggers";
import { makeQuestionStore, publicQuestion, questionId, questionTodoOf } from "@edgehero/pi-dispatch/question-record";
import { agentReadProjection } from "../src/agent-read.mjs";
import { answerTargetForChat, parkedForChat } from "../src/chat-reads.mjs";
import { questionAnswerForms } from "../src/console/kit.mjs";
import { stateOf } from "../src/console/live.mjs";
import { needsYouRequestIds, requestPriority } from "../src/console/needs-you.mjs";
import { PAGES, countNeeds } from "../src/console/pages.mjs";
import { homeYou } from "../src/console/panels/home.mjs";
import { needsOf, overviewHeadline } from "../src/console/panels/overview.mjs";
import { expiryFromText } from "../src/console/panels/parked.mjs";
import { overviewYou } from "../src/console/panels/project-overview.mjs";
import { countsOf } from "../src/console/panels/projects.mjs";
import { runChat, runQuestion } from "../src/console/panels/run.mjs";
import { itemStatuses } from "../src/console/roadmap-status.mjs";
import { getRun, resolveRunChat } from "../src/console/run-api.mjs";
import { timelineHtml, timelineModel } from "../src/console/timeline.mjs";
import { returnedHtml, todoStandsText } from "../src/console/todo-part.mjs";
import { changeTodo, enqueueQuestionAnswer, planQuestionAnswer, planQuestionWithdraw, planTodoChange, planTodoReport, TODO_NO_ANSWER } from "../src/job-actions.mjs";
import { createFleetReader, questionViewOf, readParkedRuns } from "../src/read-model.mjs";
import { agentWorkLanes } from "../src/work-view.mjs";
import { keyedRedis, quietQueue } from "./helpers/fleet-reader-fakes.mjs";
import { drawNeeds, needsData } from "./helpers/needs-goldens.mjs";
import { TASKS_NOW, drawTasks, tasksSnapshot } from "./helpers/task-goldens.mjs";
import { drawTask, gh, taskFleet } from "./helpers/task-page-goldens.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { panelOf } from "./helpers/panel-of.mjs";

/**
 * Issue #1470 on the console: every page that draws a To do says what it is, and none offers a box that would take words for an
 * answer; what a person does with one is `console-todo-acts.test.mjs`'s. A held one is in In line with its day and in no
 * count of what needs a person; on its day it is a need again, by the clock a page is handed. A viewer and an agent read
 * counts, dates and closed words, whatever was written. The planners are driven against the suite's Valkey.
 */
const DAY = 86_400_000;
const MIN = 60_000;
const QID = "7".repeat(64);
const HOSTILE = "EVIL<img src=x onerror=1>@all";
const OPS16 = gh("ops", 16);
const until = Date.parse("2026-10-20T00:00:00Z");
/** The record as the store hands one out, its every word hostile. */
const record = (over = {}) => ({
  version: 3, id: QID, state: "open", mode: "fresh", kind: "github", repo: "acme/ops", target: { type: "issue", number: 16 }, flow: "triage", key: "ups", cue: "action", options: "todo", generation: 2, askCount: 1, askedRunId: "gh-ups1", askedAt: TASKS_NOW - 30 * MIN, openedAt: TASKS_NOW - 30 * MIN, expiresAt: (over.hold?.until ?? TASKS_NOW - 30 * MIN) + 30 * DAY, runs: ["gh-ups1"],
  text: `${HOSTILE} buy two batteries?`, todo: { steps: [`${HOSTILE} buy them`, `${HOSTILE} swap them`], neededBy: { date: "2026-10-30", why: `${HOSTILE} runs out` }, outsideCost: { amount: "38.50", currency: "EUR", basis: "estimate", note: `${HOSTILE} a month` }, effects: { done: `${HOSTILE} checks the log`, cannot: `${HOSTILE} orders a new one` }, report: { reference: `${HOSTILE} order number`, note: true }, for: `${HOSTILE} Ada` }, ticks: [{ step: 1, at: TASKS_NOW - MIN, by: "ada-token" }], ...over,
});
const HOLD = { kind: "ordered", until, at: TASKS_NOW - 5 * MIN, by: "rob-token", note: `${HOSTILE} ordered it` };
const rowOf = (r, over = {}) => ({ kind: "github", target: "acme/ops#16", project: "ops", jobId: r.askedRunId, parkedAt: r.askedAt, waitingSince: r.askedAt, ageMs: 30 * MIN, answered: false, answering: false, chainCount: null, question: questionViewOf(publicQuestion(r)), request: { priority: "normal", blocks: 0, choices: 0, details: 0, links: 0 }, ...over });
const fleetWith = (r) => (s) => taskFleet(s, { titles: { [OPS16]: "Find out why the UPS beeps" }, texts: { [QID]: { text: r.text, todo: questionTodoOf(r) } } });
const SECRETS = ["EVIL", "38.50", "EUR", "ada-token", "rob-token"];

test("a due To do is drawn truthfully on its task, in Needs you and on the board: its words, steps, day and cost, its report, and no box to answer in", async () => {
  for (const mode of ["fresh", "resume"]) {
    const r = record({ mode });
    const s = await tasksSnapshot({ parked: [rowOf(r)] });
    assert.equal(s.work.lanes.you.count >= 1 && s.work.byItem[OPS16], "you");
    const page = await drawTask(OPS16, { snapshot: s, fleet: fleetWith(r) });
    for (const said of ["buy two batteries?", "EVIL&lt;img src=x onerror=1&gt;@all swap them", "pi asked for something only a person can do", "1 of 2 done", "Fri 30 Oct", "about €38.50 EVIL&lt;img src=x onerror=1&gt;@all a month, paid by you, not by pi-dispatch: pi&#39;s estimate", "pi never buys or books", "or pi-dispatch chat on a machine"]) assert.ok(page.includes(said), `${mode}: ${said}`);
    // What pi wants back by the name pi gave it, on the box that takes it, and what pi does after each report, in pi's words.
    assert.match(page, /ticked by (?:<[^>]+>)*ada-token/);
    assert.match(page, /<label for="[^"]+-done-reference">EVIL&lt;img src=x onerror=1&gt;@all order number<\/label>/);
    const no = await drawTask(OPS16, { snapshot: s, fleet: fleetWith(r), query: "do=no" });
    for (const [way, said] of [["Done", "EVIL&lt;img src=x onerror=1&gt;@all checks the log"], ["I can&#39;t do it", "EVIL&lt;img src=x onerror=1&gt;@all orders a new one"]]) assert.match(way === "Done" ? page : no, new RegExp(`<b>${way}</b>(?:<[^>]+>)*${said}`), way);
    const list = await drawNeeds({ snapshot: s, fleet: fleetWith(r)(s) });
    const board = await drawTasks({ snapshot: s, fleet: fleetWith(r)(s) });
    for (const [where, html] of Object.entries({ page, list, board })) {
      assert.ok(!html.includes("EVIL<img"), `${where}: escaped`);
      for (const never of ['data-action="question-answer"', 'data-action="parked-answer"']) assert.ok(!html.includes(never), `${mode}, ${where}: ${never} would settle it wrongly`);
      assert.match(html, where === "page" ? /To do/ : /aria-label="Yours to do"/, where);
    }
    assert.match(page, /data-action="question-withdraw"/, "a person may still say that it is not needed");
  }
  assert.equal(questionAnswerForms({ questionId: QID, generation: 2, options: "todo", id: "x" }), null, "nor does the kit draw a form for one");
});

test("a held To do leaves Needs you for In line with its day, in every count, and is a need again on that day with nothing written", async () => {
  const held = rowOf(record({ hold: HOLD }));
  const s = await tasksSnapshot({ parked: [held] });
  assert.equal(s.work.byItem[OPS16], "line");
  const card = s.work.cards.line.find((c) => c.item === OPS16);
  assert.deepEqual([card.asks, card.holds, card.since], [[], [{ jobId: "gh-ups1", kind: "ordered", until }], HOLD.at]);
  const none = await tasksSnapshot({ parked: [] });
  const count = (snapshot, now) => countNeeds(snapshot, now).count;
  assert.equal(count(s, TASKS_NOW), count(none, TASKS_NOW), "no number a person clears holds it");
  assert.deepEqual([needsOf(s, { now: TASKS_NOW }).questions.length, needsOf(s, { now: TASKS_NOW }).onHold.length], [0, 1]);
  assert.deepEqual(needsYouRequestIds(s, TASKS_NOW).questions, []);
  const board = await drawTasks({ snapshot: s });
  assert.match(board, /Ordered: it asks again on Tue 20 Oct/);
  const page = await drawTask(OPS16, { snapshot: s, fleet: fleetWith(record({ hold: HOLD })) });
  assert.match(page, /<div class="tln__h tone-idle"><h2>In line<\/h2><\/div>/);
  assert.match(page, /Ordered by rob-token, <time [^>]+>[^<]+<\/time>\. It asks again on Tue 20 Oct: Did it arrive\?/);
  assert.ok(page.includes("30 days after the day a person gave"), "its expiry is the hold's");
  for (const said of ["pi asked for something only a person can do", "rob-token ordered it, due Tue 20 Oct"]) assert.ok(page.includes(said), said);
  // The same rows read on its day: the lanes, the count and the words all follow the clock.
  const due = await tasksSnapshot({ parked: [held], now: until });
  assert.equal(due.work.byItem[OPS16], "you");
  assert.equal(needsOf(s, { now: until }).questions.length, 1);
  assert.equal(todoStandsText(held.question, until), "Ordered, due Tue 20 Oct. Did it arrive? 1 of 2 steps done, needed by Fri 30 Oct.");
  const bare = (kind) => ({ ...held.question, todo: { steps: 0, ticked: 0, hold: { kind, until, at: HOLD.at } } });
  assert.deepEqual([todoStandsText(bare("ordered"), until), todoStandsText(bare("remind"), until)], ["Ordered, due Tue 20 Oct. Did it arrive?", "Its reminder came on Tue 20 Oct."]);
  // And a question of another run on the same item keeps the task in Needs you whatever is held.
  const both = await tasksSnapshot({ parked: [held, { ...rowOf(record({ id: "8".repeat(64), cue: "input", options: "free-text", todo: undefined, ticks: undefined, askedRunId: "gh-ups2" })) }] });
  assert.equal(both.work.byItem[OPS16], "you");
  // Its item on a roadmap is held until that day, not parked.
  const marks = itemStatuses(s, [], null, null, TASKS_NOW).get(OPS16);
  assert.deepEqual([marks.parked, marks.held], [[], [{ until, jobId: "gh-ups1" }]]);
  assert.equal(itemStatuses(s, [], null, null, until).get(OPS16).parked.length, 1);
});

test("it is High from the day before it is needed, in the order of every list, though its run called it normal", () => {
  const row = rowOf(record());
  const day = Date.parse("2026-10-30T00:00:00Z");
  assert.deepEqual([requestPriority(row, day - DAY - 1), requestPriority(row, day - DAY), requestPriority({ ...row, request: { priority: "blocking" } }, day)], ["normal", "high", "blocking"]);
  assert.equal(requestPriority({ ...row, request: null }, day), "high");
});

test("a viewer, an agent and the state document read counts, days and closed words, and no hostile string, name or cost", async () => {
  for (const r of [record(), record({ hold: HOLD })]) {
    const s = await tasksSnapshot({ parked: [rowOf(r)] });
    for (const role of ["viewer", "agent"]) {
      for (const [where, html] of Object.entries({ page: await drawTask(OPS16, { snapshot: s, role, fleet: fleetWith(r) }), list: await drawNeeds({ snapshot: s, role, fleet: fleetWith(r)(s) }), board: await drawTasks({ snapshot: s, role, fleet: fleetWith(r)(s) }) })) {
        for (const secret of SECRETS) assert.ok(!html.includes(secret), `${role}, ${where}: ${secret}`);
        if (where !== "list" || !r.hold) assert.ok(html.includes("ops#16"), `${role}, ${where}: the task is on it`);
        assert.ok(!/data-action="(?:question|parked|todo)-/.test(html), `${role}, ${where}: no control`);
      }
    }
    // An agent's copy of a page, the live one's too, holds of the question where it stands and nothing else, and its number is a person's.
    const copy = agentReadProjection(s).parked.find((p) => p.jobId === "gh-ups1");
    assert.deepEqual(copy.question, { state: "open", options: "todo", cue: "action", cueWords: "To do", todo: { steps: 2, ticked: 1, neededBy: "2026-10-30", hold: r.hold ? { kind: "ordered", until, at: HOLD.at } : null } });
    for (const opts of [{}, { live: true }]) {
      const agentList = await drawNeeds({ snapshot: s, role: "agent", fleet: fleetWith(r)(s), ...opts });
      for (const secret of SECRETS) assert.ok(!agentList.includes(secret), secret);
    }
    const agentData = (await needsData({ snapshot: s, role: "agent", fleet: fleetWith(r)(s) })).data;
    assert.equal(countNeeds(agentData.snapshot, TASKS_NOW).count, countNeeds(s, TASKS_NOW).count, "an agent's number is a person's");
    const doc = JSON.stringify(stateOf(s));
    for (const secret of SECRETS) assert.ok(!doc.includes(secret), secret);
    const parked = stateOf(s).parked.find((p) => p.jobId === "gh-ups1");
    assert.equal(parked.question.options, "todo");
    const agentState = agentReadProjection(stateOf(s)).parked.find((p) => p.jobId === "gh-ups1");
    assert.deepEqual([agentState.question?.state, agentState.question?.todo], ["open", { steps: 2, ticked: 1, neededBy: "2026-10-30", hold: r.hold ? { kind: "ordered", until, at: null } : null }], "an agent token's state document says where it stands too");
    assert.ok(!JSON.stringify(agentState).includes("EVIL"));
    assert.deepEqual(parked.question.todo, { steps: 2, ticked: 1, neededBy: "2026-10-30", hold: r.hold ? { kind: "ordered", until } : null });
    assert.deepEqual(agentWorkLanes(s.work).cards[r.hold ? "line" : "you"].find((c) => c.item === OPS16).holds, r.hold ? [{ jobId: "gh-ups1", kind: "ordered", until }] : []);
  }
  const s = await tasksSnapshot({ parked: [rowOf(record())] });
  const home = (role) => String(homeYou({ page: "overview", role, readOnly: false, query: {}, env: {}, now: TASKS_NOW, pages: PAGES, data: { now: TASKS_NOW, snapshot: s, requestTexts: { texts: { [QID]: { text: record().text, todo: questionTodoOf(record()) } } } } }));
  assert.match(home("operator"), /By Fri 30 Oct[^]*EVIL&lt;img[^<]* buy two batteries\?[^]*Details/);
  assert.match(home("viewer"), /href="\/tasks\?pick=[^"]*"[^]*To do, ops#16[^]*By Fri 30 Oct/);
  for (const secret of SECRETS) assert.ok(!home("viewer").includes(secret), secret);
});

test("issue #1743: a reminder at a time of a day stands on the reader's own clock on every page and for every role, while it waits and once it came", async () => {
  const at = until + 19 * 3_600_000;
  // What the browser writes anew is a <time>: beside those no page may say a zone, or show one as text.
  const beside = (html, where) => { const rest = html.replace(/<time [^>]*>[^<]*<\/time>/g, "").replace(/ title="[^"]*"/g, ""); assert.ok(!/UTC|&lt;time/.test(rest), `${where}: ${/.{0,120}(?:UTC|&lt;time).{0,40}/.exec(rest)?.[0]}`); return html; };
  const asked = { id: QID, generation: 2, role: "ask", mode: "fresh", cue: "action" };
  const run = { v: 1, jobId: "gh-ups1", kind: "github", target: "acme/ops#16", project: "ops", outcome: "completed", reason: "awaiting-input", startedAt: new Date(TASKS_NOW - 40 * MIN).toISOString(), endedAt: new Date(TASKS_NOW - 30 * MIN).toISOString(), question: asked };
  for (const kind of ["remind", "ordered"]) for (const moved of [undefined, { by: "rob-token", at: TASKS_NOW - MIN }]) for (const now of [TASKS_NOW, at]) {
    const r = record({ hold: { ...HOLD, kind, until: at, ...(moved ? { moved } : {}) } });
    const s = await tasksSnapshot({ parked: [rowOf(r)], now });
    for (const role of ["operator", "viewer", "agent"]) {
      const where = `${kind}, ${role}, ${now === at ? "come" : "waits"}`;
      beside(await drawTask(OPS16, { snapshot: s, role, now, fleet: fleetWith(r) }), `${where}: task`);
      beside(await drawNeeds({ snapshot: s, role, now, fleet: fleetWith(r)(s) }), `${where}: Needs you`);
      beside(await drawTasks({ snapshot: s, role, now, fleet: fleetWith(r)(s) }), `${where}: Tasks`);
      const drawn = beside(String(runQuestion({ page: "run", role, readOnly: false, query: { id: "gh-ups1" }, env: {}, now, pages: PAGES, data: { now, snapshot: s, run: { record: run }, question: { question: questionViewOf(publicQuestion(r)), todo: questionTodoOf(r), text: r.text } } })), `${where}: its run`);
      if (now !== at) assert.ok(drawn.includes(new Date(at).toISOString()), `${where}: its run says when`);
    }
  }
});

test("the run that asked: its page draws the To do once, says what was reported to an operator alone, and its next step names no reply", () => {
  const asked = { id: QID, generation: 2, role: "ask", mode: "resume", cue: "action" };
  const run = { v: 1, jobId: "gh-ups1", kind: "github", target: "acme/ops#16", project: "ops", outcome: "completed", reason: "awaiting-input", startedAt: new Date(TASKS_NOW - 40 * MIN).toISOString(), endedAt: new Date(TASKS_NOW - 30 * MIN).toISOString(), question: asked };
  const view = (role, r, chat = { mode: "reply", state: "parked", newer: { known: true, jobId: null } }) => ({ page: "run", role, readOnly: false, query: { id: "gh-ups1" }, env: {}, now: TASKS_NOW, pages: PAGES, data: { now: TASKS_NOW, run: { record: run }, chat, question: r === null ? { unreachable: true } : { question: { ...questionViewOf(publicQuestion(r)), kind: "github", target: "acme/ops#16", flow: "triage", ...(role === "operator" ? { text: r.text, todoWords: questionTodoOf(r) } : {}) } } } });
  const open = record({ mode: "resume" });
  assert.equal(String(runChat(view("operator", open))), "", "not twice");
  const card = String(runQuestion(view("operator", open)));
  assert.match(card, /pi-dispatch chat gh-ups1/);
  assert.ok(!/data-action="(?:parked|question)-answer"/.test(card));
  const settled = record({ mode: "resume", state: "claimed", answer: { decisionId: "d", actor: { kind: "operator", id: "h" }, at: TASKS_NOW, by: "rob-token", text: `${HOSTILE} left outside`, continuation: "gh-question-777777777777-2", report: { outcome: "done", reference: `${HOSTILE} AB-1` } } });
  const over = { mode: null, state: "answered", says: "answered", newer: { known: true, jobId: "gh-question-777777777777-2" } };
  const told = String(runQuestion(view("operator", settled, over)));
  for (const said of [/reported done, and its flow continued with the report/, /Reported done by rob-token/, /reference EVIL&lt;img[^<]* AB-1/, /left outside/]) assert.match(told, said);
  // Its record unread, the card says so and neither card takes words for it.
  assert.equal(String(runChat(view("operator", null))), "");
  assert.match(String(runQuestion(view("operator", null))), /not known: the question store could not be read/);
  const onHold = String(runQuestion(view("operator", record({ mode: "resume", hold: HOLD }))));
  assert.match(onHold, /<h2>In line<\/h2>/);
  const viewer = String(runQuestion(view("viewer", settled, over)));
  assert.match(viewer, /reported done, and its flow continued with the report/);
  for (const secret of SECRETS) assert.ok(!viewer.includes(secret), secret);
});

test("the Assistant reads where one stands, held too, and may draft what became of it and no answer", async () => {
  const s = await tasksSnapshot({ parked: [rowOf(record({ hold: HOLD }))] });
  const deps = { pages: { loadPageData: async () => ({ now: TASKS_NOW, snapshot: s }) }, pageDeps: { fleet: taskFleet(s) }, readOnly: () => false };
  const who = { role: "operator", person: "alice" };
  assert.deepEqual((({ kind, action, takes }) => [kind, action, takes])((await answerTargetForChat({ questionId: QID }, deps, who)).target), ["todo", "todo-report", "todo"]);
  const listed = await parkedForChat({}, deps, who);
  assert.deepEqual(listed.items.find((i) => i.run === "gh-ups1").todo, { steps: 2, ticked: 1, neededBy: "2026-10-30", hold: { kind: "ordered", until } });
});

test("/api/run: a To do's facts for every role, its words for an operator, and both once its run has left the history", async () => {
  const r = record({ mode: "resume", hold: HOLD });
  const question = { question: { ...questionViewOf(publicQuestion(r)), kind: "github", target: "acme/ops#16", flow: "triage" } };
  const run = { jobId: "gh-ups1", kind: "github", target: "acme/ops#16", outcome: "completed", reason: "awaiting-input", endedAt: new Date(TASKS_NOW).toISOString(), question: { id: QID, generation: 2, role: "ask", mode: "resume", cue: "action" } };
  for (const gone of [false, true]) {
    const fleet = {
      runById: async () => (gone ? { missing: true } : { record: run }), jobStatus: async () => ({ found: false }), progressOfRun: async () => ({ progress: { absent: true }, continues: false, continuesAs: null }), transcriptMeta: async () => ({ exists: false }),
      question: async (_id, { withText = false } = {}) => ({ question: { ...question.question, ...(withText ? { text: r.text, todoWords: questionTodoOf(r) } : {}) } }), todoOfRun: async (id) => (id === "gh-ups1" ? question : { question: null }),
      pendingAnswer: async () => ({ jobId: "gh-unrelated" }),
    };
    const ask = (role, id = "gh-ups1") => getRun({ deps: { pageDeps: { fleet, env: {} } }, searchParams: new URLSearchParams({ id }), session: { role }, json: (status, body) => ({ status, body }) });
    const operator = await ask("operator");
    assert.equal(operator.status, 200, JSON.stringify(operator.body).slice(0, 200));
    assert.equal(operator.body.pendingRunOnTarget, null, "an unrelated job on its item takes no report");
    assert.deepEqual(operator.body.question.todo, { steps: 2, ticked: 1, neededBy: "2026-10-30", hold: { kind: "ordered", until, at: HOLD.at } });
    assert.deepEqual([operator.body.todo.steps.length, operator.body.todo.hold.by], [2, "rob-token"]);
    const viewer = JSON.stringify((await ask("viewer")).body);
    for (const secret of SECRETS) assert.ok(!viewer.includes(secret), secret);
    if (gone) assert.equal((await ask("operator", "gh-other")).status, 404);
  }
});

test("the fleet reader hands every view a To do's facts, an operator's reads its words, and finds one by the run that asked", async () => {
  const keys = { "run:question:open": { zset: [[QID, TASKS_NOW]] }, [`run:question:q:${QID}`]: JSON.stringify(record()) };
  const fleet = createFleetReader({ valkeyUrl: "redis://unused", logsDir: tempDir("pd-1470-fold-") }, { countNeedsFn: countNeeds, parseConnectionFn: () => ({}), redisFn: () => keyedRedis(keys), readLiveHostsFn: async () => ({ hosts: [] }), discoverHostQueuesFn: async () => ({ names: [], unreachable: null }), makeQueueFn: () => ({ name: "pi-jobs", on() {}, async isPaused() { return false; }, async getJobCounts() { return {}; }, async getWorkers() { return []; }, async getJobSchedulers() { return []; }, async getJobs() { return []; }, async close() {} }), nowFn: () => TASKS_NOW });
  try {
    assert.equal((await fleet.todoOfRun("gh-ups1")).question?.id, QID);
    assert.equal((await fleet.todoOfRun("gh-other")).question, null);
    assert.equal(JSON.stringify(await fleet.question(QID)).includes("EVIL"), false);
    assert.equal((await fleet.question(QID, { withText: true })).question.todoWords.for, `${HOSTILE} Ada`);
    assert.equal((await fleet.requestTexts({ questions: [QID] })).texts[QID].todo.outsideCost.currency, "EUR");
  } finally {
    await fleet.dispose();
  }
});

test("a report in line is shown as sent on its task, in either mode, with its Withdraw, and no way to report it twice", async () => {
  for (const mode of ["fresh", "resume"]) {
    const r = record({ mode, sessionUntil: mode === "resume" ? TASKS_NOW + 9 * DAY : undefined });
    const jobId = "gh-console-7777777777777777";
    const plan = { kind: "answer-withdraw", jobId, queue: "pi-jobs", questionId: QID, by: "ops", at: TASKS_NOW - 5000, said: { decision: null, label: "Done", words: null } };
    const asked = [];
    const answerBackCheck = async (id) => (asked.push(id), id === jobId ? { plan } : { refusal: "x" });
    const inLine = (id) => ({ jobId: id, queue: "pi-jobs", state: "waiting", bucket: "slot", item: OPS16, project: "ops", queuedAt: TASKS_NOW - 5000, recordedAt: TASKS_NOW, dueAt: TASKS_NOW, why: null, known: false });
    const s = await tasksSnapshot({ parked: [rowOf(r, { answering: jobId, answeringBy: "ops" })], waiting: [inLine(jobId), inLine("gh-unrelated")] });
    const page = await drawTask(OPS16, { snapshot: s, fleet: (x) => ({ ...fleetWith(r)(x), answerBackCheck }) });
    assert.deepEqual(asked, [jobId], `${mode}: its own job alone is asked about`);
    assert.match(page, /data-action="answer-withdraw"/, mode);
    assert.ok(!/data-action="todo-|Done…/.test(page), `${mode}: it was reported`);
  }
});

test("the snapshot never says that a job on its item takes a To do's report, as it says of a parked run's answer, and finds the one that carries its id", async () => {
  const logsDir = tempDir("pd-1470-scan-");
  const todoRun = { v: 1, jobId: "gh-ups1", kind: "github", target: "acme/ops#16", flow: "triage", outcome: "completed", reason: "awaiting-input", startedAt: new Date(TASKS_NOW - 40 * MIN).toISOString(), endedAt: new Date(TASKS_NOW - 30 * MIN).toISOString(), question: { id: QID, generation: 2, role: "ask", mode: "resume", cue: "action" } };
  const asked = { ...todoRun, jobId: "gh-q1", target: "acme/ops#12", question: undefined };
  for (const run of [todoRun, asked]) writeFileSync(join(logsDir, `${run.jobId}.json`), JSON.stringify(run));
  const keys = { "run:question:open": { zset: [[QID, TASKS_NOW]] }, [`run:question:q:${QID}`]: JSON.stringify(record({ mode: "resume", sessionUntil: TASKS_NOW + 9 * DAY })) };
  let reported = null;
  const listing = (connection, opts) => ({ ...quietQueue()(connection, opts), getJobs: async ([state]) => (state === "waiting" ? [...[16, 12].map((number) => ({ id: `gh-other-${number}`, data: { kind: "github", repo: "acme/ops", target: { type: "issue", number } } })), ...(reported === null ? [] : [reported])] : []) });
  const fleet = createFleetReader({ valkeyUrl: "redis://unused", logsDir }, { countNeedsFn: countNeeds, nowFn: () => TASKS_NOW, makeQueueFn: listing, parseConnectionFn: () => ({}), redisFn: () => keyedRedis(keys), readLiveHostsFn: async () => ({ hosts: [] }), discoverHostQueuesFn: async () => [] });
  try {
    const rows = Object.fromEntries((await fleet.snapshot()).parked.map((p) => [p.jobId, p.answering]));
    assert.deepEqual(rows, { "gh-ups1": false, "gh-q1": "gh-other-12" });
    assert.deepEqual(await fleet.questionAnswering(QID), { jobId: null });
    // The report itself, in any state a worker has not bound it in: queued past its item's window, so nothing but its question's id says whose it is.
    reported = { id: "gh-console-7777777777777777", data: { kind: "github", repo: "acme/ops", target: { type: "issue", number: 16 }, questionAnswer: { id: QID, generation: 2 }, console: { by: "rob-token" } } };
    assert.deepEqual(await fleet.questionAnswering(QID), { jobId: null }, "kept for a moment, as every read of a question is");
    fleet.forgetQuestions();
    const found = (await fleet.snapshot()).parked.find((p) => p.jobId === "gh-ups1");
    assert.deepEqual([found.answering, found.answeringBy], [reported.id, "rob-token"]);
    assert.deepEqual(await fleet.questionAnswering(QID), { jobId: reported.id, by: "rob-token" });
    // A report of what pi asked before answers nothing it asks now, in any list or on the run's page: the To do asks, with its form.
    const asks = (over) => { keys[`run:question:q:${QID}`] = JSON.stringify(record({ mode: "resume", sessionUntil: TASKS_NOW + 9 * DAY, generation: 3, ...over })); fleet.forgetQuestions(); };
    const said = async () => [(await fleet.snapshot()).parked.find((p) => p.jobId === "gh-ups1").answering, (await fleet.questionAnswering(QID)).jobId];
    asks({});
    assert.deepEqual(await said(), [false, null]);
    // Asked again for the same, it is an answer to this ask too.
    asks({ same: { from: 2, to: 3 } });
    assert.deepEqual(await said(), [reported.id, reported.id]);
    // And an ordinary question that is answered on its record the same way.
    const plain = { cue: "input", options: "free-text", todo: undefined, ticks: undefined, hold: undefined, mode: "fresh", sessionUntil: undefined };
    for (const [generation, answered] of [[3, [false, null]], [2, [reported.id, reported.id]]]) { asks({ ...plain, generation }); assert.deepEqual(await said(), answered, `a question of generation ${generation}`); }
    asks({ generation: 2 });
    // Who sent it is an operator's: the state document and an agent's copy hold the job and no name.
    for (const copy of [stateOf(await fleet.snapshot()), agentReadProjection(await fleet.snapshot())]) assert.ok(!JSON.stringify(copy).includes("rob-token"));
  } finally {
    await fleet.dispose();
  }
});

test("a To do in resume mode waits on its record whatever runs or is queued on its item", () => {
  const run = { v: 1, jobId: "gh-ups1", kind: "github", target: "acme/ops#16", project: "ops", outcome: "completed", reason: "awaiting-input", startedAt: new Date(TASKS_NOW - 40 * MIN).toISOString(), endedAt: new Date(TASKS_NOW - 30 * MIN).toISOString(), question: { id: QID, generation: 2, role: "ask", mode: "resume", cue: "action" } };
  const shown = publicQuestion(record({ mode: "resume", hold: HOLD }));
  const questions = { unreachable: null, records: new Map([[QID, shown]]), open: [shown] };
  const later = { ...run, jobId: "gh-later", reason: null, question: undefined, startedAt: new Date(TASKS_NOW - 9 * MIN).toISOString(), endedAt: new Date(TASKS_NOW - 8 * MIN).toISOString() };
  const rows = readParkedRuns({ runs: [later, run], now: TASKS_NOW, unansweredOnly: true, questions });
  assert.deepEqual(rows.map((p) => [p.jobId, p.answered, p.question.todo.hold.kind]), [["gh-ups1", false, "ordered"]]);
  // Its run gone from the history after a month: the To do still has its row, off its own record.
  assert.deepEqual(readParkedRuns({ runs: [later], now: TASKS_NOW, unansweredOnly: true, questions }).map((p) => [p.jobId, p.unlisted, p.target]), [["gh-ups1", true, "acme/ops#16"]]);
});

test("every other reader counts a held one in line and calls a due one a To do: the headline, the timeline, the projects and a roadmap's chip", async () => {
  const q = (over = {}) => rowOf(record({ id: "8".repeat(64), cue: "input", options: "free-text", todo: undefined, ticks: undefined, askedRunId: "gh-q1", ...over }));
  const due = rowOf(record());
  const held = rowOf(record({ hold: HOLD }));
  const snap = (parked) => tasksSnapshot({ parked });
  const view = (snapshot, over = {}) => ({ page: "overview", role: "operator", readOnly: false, query: {}, env: {}, now: TASKS_NOW, pages: PAGES, data: { now: TASKS_NOW, snapshot }, ...over });
  const plain = (html) => String(html).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  assert.match(plain(overviewHeadline(view(await snap([due, q()])))), /Needs you: 1 question, 1 To do[, ]/);
  assert.match(plain(overviewHeadline(view(await snap([held, q()])))), /Needs you: 1 question[ ,.](?!.*To do)/);
  // The timeline: an ask that waits for a person is the violet pill, a held one the completed run it was, with its day.
  const ran = { jobId: "gh-ups1", target: "acme/ops#16", project: "ops", outcome: "completed", reason: "awaiting-input", startedAt: TASKS_NOW - 40 * MIN, endedAt: TASKS_NOW - 30 * MIN };
  const kinds = (parked, runs) => { const { rows } = timelineModel({ now: TASKS_NOW, zoom: "3h", runs, parked }); return ["parked", "completed"].map((key) => rows.reduce((n, row) => n + row.counts[key], 0)); };
  assert.deepEqual([kinds([due], [ran]), kinds([held], [ran]), kinds([held], []), kinds([due], [])], [[1, 0], [0, 1], [0, 0], [1, 0]]);
  assert.match(String(timelineHtml(timelineModel({ now: TASKS_NOW, zoom: "3h", runs: [ran], parked: [held] }), { label: "x" })), /asked for a To do at [^<"]*, held until 2026-10-20/);
  // The projects: what waits for a person, and what is in line.
  const cells = async (parked) => countsOf({ ...(await snap(parked)), waiting: { rows: [] } }, TASKS_NOW).by.get("ops");
  const none = { parked: 0, waiting: 0, council: 0, unplaced: 0 };
  assert.deepEqual([await cells([due]), await cells([held])], [{ ...none, parked: 1, off: none }, { ...none, waiting: 1, off: none }]);
  const waits = async (parked) => plain(overviewYou(view(await snap(parked), { page: "project-home", query: { id: "ops" } })));
  assert.match(await waits([due]), /Needs you .*To do, ops#16/);
  assert.match(await waits([held]), /Nothing needs you.*1 To do is held until a day, in line\./);
  assert.equal(itemStatuses(await snap([due]), [], null, null, TASKS_NOW).get(OPS16).parked[0].todo, true);
  assert.equal(itemStatuses(await snap([q()]), [], null, null, TASKS_NOW).get(OPS16).parked[0].todo, undefined);
});

test("a To do is High on the board and in Needs you from the day before its day, before a question asked earlier", async () => {
  const soon = record({ askedRunId: "gh-ups1", todo: { ...record().todo, neededBy: { date: new Date(TASKS_NOW).toISOString().slice(0, 10), why: "runs out" } } });
  const todo = { ...rowOf(soon), target: "acme/ops#16" };
  const earlier = { ...rowOf(record({ id: "8".repeat(64), cue: "input", options: "free-text", todo: undefined, ticks: undefined, askedRunId: "gh-q1", target: { type: "issue", number: 12 } }), { request: { priority: "normal" } }), target: "acme/ops#12", waitingSince: TASKS_NOW - 5 * 3_600_000, parkedAt: TASKS_NOW - 5 * 3_600_000 };
  const at = async (parked, now = TASKS_NOW) => { const html = await drawTasks({ snapshot: await tasksSnapshot({ parked, now }) }); const list = panelOf(html, "p-wtc-you"); return ["by [A-Z][a-z]{2} \\d+ Oct", "5h ago"].map((words) => list.search(new RegExp(words))); };
  const [first, second] = await at([earlier, todo]);
  assert.ok(first > 0 && first < second, `the To do leads the lane: ${first}, ${second}`);
  const far = { ...todo, question: { ...todo.question, todo: { ...todo.question.todo, neededBy: "2026-10-30" } } };
  const [a, b] = await at([earlier, far]);
  assert.ok(b > 0 && b < a, "before that the one asked first does");
});

test("a report whose run did not start asks again: every role reads that and why, an operator what was sent, and a hold from before it holds no longer", async () => {
  const returned = { at: TASKS_NOW - MIN, reason: "over-budget", continuation: "gh-question-777777777777-2", report: { outcome: "done", reference: `${HOSTILE} AB-1` }, by: "rob-token", text: `${HOSTILE} two boxes`, reportedAt: TASKS_NOW - 2 * MIN };
  const r = record({ hold: HOLD, returned, sends: 1 });
  const row = rowOf(r);
  assert.equal(row.question.todo.hold, undefined, "no reader sees it held");
  const s = await tasksSnapshot({ parked: [row] });
  assert.equal(s.work.byItem[OPS16], "you");
  const page = await drawTask(OPS16, { snapshot: s, fleet: fleetWith(r) });
  for (const said of ["The run of a report did not start", "Reported done by rob-token, ", "Its run was refused: the deployment&#39;s cap on how many jobs may start in the day, week or month was already reached.", "order number EVIL&lt;img src=x onerror=1&gt;@all AB-1", "The report is kept: send it again once that is settled.", "Send it again"]) assert.ok(page.includes(said), said);
  const viewer = await drawTask(OPS16, { snapshot: s, role: "viewer", fleet: fleetWith(r) });
  assert.match(viewer, /It was reported, and the run of that report did not start/);
  for (const secret of SECRETS) assert.ok(!viewer.includes(secret), secret);
  assert.deepEqual(agentReadProjection(s).parked.find((p) => p.jobId === "gh-ups1").question.returned, { at: returned.at, reason: "over-budget" });
  // An ordinary question says the same of its answer.
  const plain = { ...record({ cue: "input", options: "free-text", todo: undefined, ticks: undefined }), returned: { at: TASKS_NOW - MIN, reason: "over-budget" } };
  assert.match(String(returnedHtml(questionViewOf(publicQuestion(plain)))), /^The last answer was put back <time /);
  // What its project's council had chosen (issue #1241): no person gave an answer, so none is asked to give one again.
  const council = String(returnedHtml(questionViewOf(publicQuestion({ ...plain, returned: { ...plain.returned, council: true } }))));
  assert.match(council, /^The project's council had answered it, and that was put back <time [\s\S]*since its run did not start\. [\s\S]* It is a person's to answer now\.$/);
  assert.doesNotMatch(council, /The last answer|Give it again/);
});

test("an agent reads what came of a To do, done or not, and nothing else of the report", async () => {
  for (const outcome of ["done", "cannot"]) {
    const settled = record({ state: "claimed", answer: { decisionId: "d", actor: { kind: "operator", id: "h" }, at: TASKS_NOW, by: "rob-token", text: `${HOSTILE} why`, continuation: "c", report: { outcome, ...(outcome === "done" ? { reference: `${HOSTILE} AB-1` } : {}) } } });
    const copy = agentReadProjection({ question: questionViewOf(publicQuestion(settled)) }).question;
    assert.deepEqual([copy.state, copy.answer], ["claimed", { outcome, at: TASKS_NOW }]);
    for (const secret of SECRETS) assert.ok(!JSON.stringify(copy).includes(secret), secret);
  }
  assert.equal(agentReadProjection({ question: { options: "todo", state: "claimed", answer: { outcome: "EVIL" } } }).question.answer, undefined);
  // Its copy of the run page draws that, and no word of it.
  const pageOf = (r) => {
    const data = agentReadProjection({ now: TASKS_NOW, run: { record: { jobId: "gh-ups1", outcome: "completed", reason: "awaiting-input", question: { id: QID, generation: 2, role: "ask", mode: "fresh", cue: "action" } } }, question: { question: questionViewOf(publicQuestion(r)) } });
    return String(runQuestion({ page: "run", role: "agent", readOnly: true, query: { id: "gh-ups1" }, env: {}, now: TASKS_NOW, pages: PAGES, data }));
  };
  const reported = pageOf(record({ state: "claimed", answer: { decisionId: "d", actor: { kind: "operator", id: "h" }, at: TASKS_NOW, by: "rob-token", text: HOSTILE, continuation: "c", report: { outcome: "cannot" } } }));
  assert.match(reported, /<b>To do<\/b>: reported as something that cannot be done, and its flow continued with the report\./);
  assert.match(pageOf(record({ hold: HOLD })), /<b>To do<\/b>: waits until Tue 20 Oct\.[^]*Ordered: it asks again on Tue 20 Oct; 1 of 2 steps done/);
  for (const secret of SECRETS) assert.ok(!reported.includes(secret), secret);
  // And so does the run lookup a script asks, for every role.
  const settled = record({ mode: "resume", state: "claimed", answer: { decisionId: "d", actor: { kind: "operator", id: "h" }, at: TASKS_NOW, by: "rob-token", text: `${HOSTILE} why`, continuation: "c", report: { outcome: "cannot" } } });
  const run = { jobId: "gh-ups1", kind: "github", target: "acme/ops#16", outcome: "completed", reason: "awaiting-input", endedAt: new Date(TASKS_NOW).toISOString(), question: { id: QID, generation: 2, role: "ask", mode: "resume", cue: "action" } };
  const fleet = { runById: async () => ({ record: run }), jobStatus: async () => ({ found: false }), transcriptMeta: async () => ({ exists: false }), inbox: async () => ({ found: false }), progress: async () => null, latestRunFor: async () => null, pendingAnswer: async () => ({ jobId: null }), question: async () => ({ question: questionViewOf(publicQuestion(settled)) }) };
  for (const role of ["operator", "viewer", "agent"]) {
    const { body } = await getRun({ deps: { pageDeps: { fleet, env: {} } }, searchParams: new URLSearchParams({ id: "gh-ups1" }), session: { role }, json: (status, b) => ({ status, body: b }) });
    assert.deepEqual(body.question.answer, { outcome: "cannot", at: TASKS_NOW }, role);
    for (const secret of SECRETS) assert.ok(!JSON.stringify(body.question).includes(secret), `${role}: ${secret}`);
  }
});

test("an open question says when it ends, and counts its 30 days only from what they count from", () => {
  const at = TASKS_NOW;
  const until30 = (from, over = {}) => ({ askedAt: at, expiresAt: from + 30 * DAY, options: "todo", state: "open", ...over });
  assert.equal(expiryFromText(until30(at)), ", 30 days after it was last asked");
  assert.equal(expiryFromText(until30(until, { todo: { hold: { kind: "ordered", until } } })), ", 30 days after the day a person gave");
  assert.equal(expiryFromText(until30(at + DAY)), "", "a hold taken off a day later counts from that moment, which is neither");
  const plain = { askedAt: at, expiresAt: at + 31 * DAY, options: "free-text", state: "open" };
  assert.deepEqual([expiryFromText(plain), expiryFromText({ ...plain, returned: { at, reason: "over-budget" } })], [", 30 days after it was last asked", ""], "an ordinary question moves only by an answer that came back");
});

test("pi-dispatch chat with an item's address opens the run whose To do is open there, before a newer run on the item", async () => {
  const todoOf = (over) => ({ ...questionViewOf(publicQuestion(record(over))), kind: "github", target: "acme/ops#16", flow: "triage" });
  const newer = { jobId: "gh-later", kind: "github", target: "acme/ops#16", outcome: "completed", endedAt: new Date(TASKS_NOW).toISOString() };
  const fleet = (openTodos) => ({ ...taskFleet({}, {}), openTodos, runsPage: async () => ({ runs: [newer], next: null }) });
  const open = (todos, url = "https://github.com/acme/ops/issues/16") => resolveRunChat({ ...fleet(async () => todos), runById: async (id) => ({ record: { ...newer, jobId: id } }), jobStatus: async () => ({ found: false }), transcriptMeta: async () => ({ exists: false }), inbox: async () => ({ found: false }), progress: async () => null, pendingAnswer: async () => ({ jobId: null }) }, { url }, {}).then((got) => got.id ?? got.body.error);
  assert.equal(await open({ todos: [todoOf()] }), "gh-ups1");
  // One that asks now before one held, and then the one asked last.
  const far = Date.now() + 20 * DAY;
  assert.equal(await open({ todos: [todoOf({ askedRunId: "gh-held", askedAt: TASKS_NOW, hold: { ...HOLD, until: far } }), todoOf()] }), "gh-ups1");
  assert.equal(await open({ todos: [{ ...todoOf(), target: "acme/ops#160" }] }), "gh-later", "another item's is not this one's");
  assert.equal(await open({ unreachable: true }), "gh-later");
});

// ---- the planners, on the suite's Valkey ----
const url = process.env.VALKEY_TEST_URL;
const skip = url ? false : "VALKEY_TEST_URL not set";
test("report, tick, hold and release: planned from the record the person saw, refused by name, and written once", { skip }, async () => {
  const { makeRedisClient } = await import("@edgehero/pi-dispatch/connection");
  const redis = makeRedisClient(url);
  redis.on("error", () => {});
  const now = () => TASKS_NOW;
  const repo = `acme/todo-${randomBytes(6).toString("hex")}`;
  const asker = `gh-ups-${randomBytes(6).toString("hex")}`;
  const store = makeQuestionStore({ redis, now });
  const ask = (over = {}) => ({ kind: "github", repo, target: { type: "pull_request", number: 16 }, flow: "triage", key: "ups", cue: "action", options: "todo", mode: "resume", sessionKey: "a".repeat(32), host: "mini1", sessionUntil: TASKS_NOW + 14 * DAY, runId: asker, at: TASKS_NOW, text: "Buy two batteries?", continueJob: { kind: "github", repo, flow: "triage", maxCostUsd: "1.00", provider: "anthropic", model: "m", trigger: { deliveryId: "d" } }, queue: "pi-jobs", request: { todo: { steps: ["Buy them", "Swap them"], neededBy: { date: "2026-10-20", why: "the UPS is down" }, report: { reference: "the order number", date: true, note: true } } }, ...over });
  const id = questionId(ask());
  const at = { url, id, generation: 1 };
  try {
    await store.publish(ask());
    // No answer of any kind settles it, whatever an older page or a chat sends.
    assert.equal((await planQuestionAnswer({ ...at, now, by: "ops", text: "They are in" })).refusal, TODO_NO_ANSWER);
    const tick = (await planTodoChange({ ...at, now, change: "tick", steps: [1] })).plan;
    assert.deepEqual([tick.kind, tick.steps, tick.words, tick.of, tick.target], ["todo-tick", [1], ["Buy them"], 2, `${repo}#16`]);
    // Its steps come back as an operator now reads them, so that the page draws them without being read again.
    const ticked = await changeTodo(tick, { url, by: "ops", now });
    assert.deepEqual([ticked.ok, ticked.changed, ticked.todo.steps], [true, [1], [{ text: "Buy them", done: true, at: TASKS_NOW, by: "ops" }, { text: "Swap them", done: false }]]);
    // Ticked already: the plan holds only what it would change, and a plan made before somebody else ticked says it changed nothing.
    const again = await planTodoChange({ ...at, now, change: "tick", steps: [1] });
    assert.deepEqual([again.unchanged, again.todo.steps.map((step) => step.by ?? null)], ["That step is ticked already; nothing was changed", ["ops", null]], "with the steps as they now stand");
    assert.deepEqual((await planTodoChange({ ...at, now, change: "tick", steps: [1, 2] })).plan.steps, [2]);
    assert.match((await planTodoChange({ ...at, now, change: "tick", steps: [2], done: false })).unchanged, /not ticked; nothing was changed/);
    assert.deepEqual((await changeTodo(tick, { url, by: "ada", now })).changed, []);
    assert.deepEqual((await store.read(id)).record.ticks, [{ step: 1, at: TASKS_NOW, by: "ops" }]);
    assert.match((await planTodoChange({ ...at, now, change: "tick", steps: [3] })).refusal, /no such step/);
    assert.match((await planTodoChange({ ...at, now, change: "release" })).refusal, /not held/);
    const hold = (day, over = {}) => planTodoChange({ ...at, now, change: "hold", holdKind: "ordered", day, ...over });
    assert.match((await hold("2026-10-08")).refusal, /not after today/);
    assert.match((await hold("2026-12-30")).refusal, /at most 60 days/);
    assert.match((await hold("2026-10-30")).refusal, /can be resumed until 2026-10-22 \(PI_SESSIONS_TTL_DAYS and PI_SESSION_MAX_AGE_DAYS\)/, "the conversation's own end, by its reason");
    assert.match((await hold("20 Oct")).refusal, /written YYYY-MM-DD/);
    assert.match((await hold("2026-10-20", { note: "two\u200b boxes" })).refusal, /^the note holds /);
    const until20 = (await hold("2026-10-20", { note: "Parcel 2 of 2" })).plan;
    assert.deepEqual(await changeTodo(until20, { url, by: "ops", now }), { ok: true });
    assert.deepEqual((await store.read(id)).record.hold, { kind: "ordered", until, at: TASKS_NOW, by: "ops", note: "Parcel 2 of 2" });
    // Another day keeps its note and who ordered it; a day after the one pi needs it by is said, and not refused.
    const moved = (await hold("2026-10-21")).plan;
    assert.deepEqual([moved.note, moved.first, moved.pastNeeded], ["Parcel 2 of 2", { by: "ops", at: TASKS_NOW }, "2026-10-20"]);
    assert.deepEqual([(await hold("2026-10-21", { note: "" })).plan.note, (await hold("2026-10-20")).plan.pastNeeded, (await hold("2026-10-21", { holdKind: "remind" })).plan.first], ["", undefined, undefined]);
    assert.deepEqual(await changeTodo(moved, { url, by: "sam", now }), { ok: true });
    assert.deepEqual((await store.read(id)).record.hold, { kind: "ordered", until: until + DAY, at: TASKS_NOW, by: "ops", note: "Parcel 2 of 2", moved: { at: TASKS_NOW, by: "sam" } });
    // A report while it is held goes on from there, and its preview knows the day the To do holds on to.
    assert.equal((await planTodoReport({ ...at, now, by: "ops", outcome: "done" })).plan.heldUntil, until + DAY);
    assert.deepEqual(await changeTodo((await planTodoChange({ ...at, now, change: "release" })).plan, { url, by: "ops", now }), { ok: true });
    // A report: on a pull request too, in resume mode too, with the asking run's own cap and what pi misses.
    assert.match((await planTodoReport({ ...at, now, by: "ops", outcome: "cannot" })).refusal, /say why it cannot be done/);
    assert.match((await planTodoReport({ ...at, now, by: "panel", outcome: "done" })).refusal, /other than the panel's/);
    assert.match((await planTodoReport({ ...at, now, by: "ops", outcome: "done", date: "tomorrow" })).refusal, /YYYY-MM-DD/);
    assert.match((await planTodoReport({ ...at, now, generation: 2, by: "ops", outcome: "done" })).refusal, /asked for this again/);
    assert.match((await planTodoReport({ ...at, now, by: "ops", outcome: "done", reference: "AB\u202e-1" })).refusal, /^the reference holds /);
    const { plan } = await planTodoReport({ ...at, now, by: "ops", outcome: "done", reference: "AB-1234", note: "Two boxes." });
    assert.deepEqual([plan.kind, plan.leftOut, plan.steps, plan.ticked, plan.reserve.dollarsMicros, plan.said], ["question-answer", ["a date"], 2, 1, 1_000_000, { decision: null, label: "Done", outcome: "done", words: null }]);
    assert.deepEqual([plan.job.questionAnswer, plan.job.todoReport, plan.job.console], [{ id, generation: 1 }, { outcome: "done", reference: "AB-1234", note: "Two boxes." }, { by: "ops" }]);
    // Issue #1606: a report goes on with the payer of the run that asked: the credit its plan includes, and nothing in the dollar windows.
    const asked = (await store.read(id)).record.askedRunId;
    await writeLoginPin(redis, { runId: asked, queuedAt: 1, logins: { anthropic: "claude-own" }, payers: { anthropic: "credit" } });
    assert.deepEqual((await planTodoReport({ ...at, now, by: "ops", outcome: "done" })).plan.reserve, { slots: 1, dollarsMicros: 0, capMicros: 1_000_000, zeroRated: false, onCredit: "claude-own" });
    await redis.del(loginPinKey(asked));
    // What is left out is called what pi called it. The reserve and the limit are the automation's as the file has it now, not the ones of the run that asked.
    assert.deepEqual((await planTodoReport({ ...at, now, by: "ops", outcome: "done" })).plan.leftOut, ["the order number", "a date", "a note"]);
    // One report at a time, by whoever sent the first: a second, another day, and a confirm whose preview was drawn before it.
    const waits = (data) => () => ({ on() {}, waitUntilReady: async () => {}, close: async () => {}, add: async () => assert.fail("nothing is added"), getJobs: async ([state]) => (state === "waiting" ? [{ id: "gh-console-2", data }] : []) });
    const theirs = { queueFn: waits({ ...plan.job, console: { by: "sam" } }), parseConnectionFn: () => ({}) };
    const taken = new RegExp(`sam reported this To do already: gh-console-2 is in line with the report on ${repo}#16\\. Nothing was changed\\. To send another one, withdraw that first`);
    assert.match((await planTodoReport({ ...at, now, by: "ops", outcome: "done", ...theirs })).refusal, taken);
    assert.match((await planTodoChange({ ...at, now, change: "hold", holdKind: "ordered", day: "2026-10-20", ...theirs })).refusal, taken);
    assert.match((await enqueueQuestionAnswer(plan, { url, ...theirs })).invalid, taken);
    assert.equal((await planTodoChange({ ...at, now, change: "tick", steps: [2], ...theirs })).plan.steps.length, 1, "a tick sends nothing, so no queue is read for it");
    // Another To do's report is not this one's, and a queue that cannot be read stops nobody: the preview says so.
    const other = { queueFn: waits({ ...plan.job, questionAnswer: { id: "f".repeat(64), generation: 1 } }), parseConnectionFn: () => ({}) };
    assert.equal((await planTodoReport({ ...at, now, by: "ops", outcome: "done", ...other })).plan.lineUnread, undefined);
    for (const queueFn of [() => { throw new Error("ECONNREFUSED"); }, () => ({ on() {}, close: async () => {}, getJobs: async () => { throw new Error("ETIMEDOUT"); } })]) assert.equal((await planTodoReport({ ...at, now, by: "ops", outcome: "done", queueFn, parseConnectionFn: () => ({}) })).plan.lineUnread, true);
    // What pi asks now has no report in line where the one that waits is of what it asked before: none of the three is refused by it.
    const asksNow = (steps) => ask({ at: TASKS_NOW, request: { todo: { steps, report: { note: true } } } });
    const beside = { store: makeQuestionStore({ redis, now }), id: questionId(ask({ key: "again" })) };
    const of = (generation) => ({ queueFn: waits({ ...plan.job, questionAnswer: { id: beside.id, generation }, console: { by: "sam" } }), parseConnectionFn: () => ({}) });
    const tries = async (generation, old) => {
      const it = { url, id: beside.id, generation };
      const reported = await planTodoReport({ ...it, now, by: "ops", outcome: "done", ...of(old) });
      const held = await planTodoChange({ ...it, now, change: "hold", holdKind: "ordered", day: "2026-10-20", ...of(old) });
      const free = (await planTodoReport({ ...it, now, by: "ops", outcome: "done", queueFn: () => { throw new Error("down"); }, parseConnectionFn: () => ({}) })).plan;
      const sent = await enqueueQuestionAnswer(free, { url, ...of(old), queueFn: () => ({ ...of(old).queueFn(), add: async (_name, _data, opts) => ({ id: opts.jobId }) }) });
      return [reported.refusal ?? null, held.refusal ?? null, sent.invalid ?? null];
    };
    await beside.store.publish({ ...asksNow(["Buy them"]), key: "again", runId: "gh-a1" });
    await beside.store.publish({ ...asksNow(["Buy three"]), key: "again", runId: "gh-a2" });
    assert.deepEqual(await tries(2, 1), [null, null, null], "the first ask's report is no answer to the second");
    // Issue #1490: previews opened at generation 2, before pi asks the same thing again (generation 3) and somebody reports on it.
    const reportBefore = (await planTodoReport({ url, id: beside.id, generation: 2, now, by: "ops", outcome: "done", queueFn: () => ({ getJobs: async () => [], on() {}, waitUntilReady: async () => {}, close: async () => {} }), parseConnectionFn: () => ({}) })).plan;
    const holdBefore = (await planTodoChange({ url, id: beside.id, generation: 2, now, change: "hold", holdKind: "ordered", day: "2026-10-20", queueFn: () => ({ getJobs: async () => [], on() {}, waitUntilReady: async () => {}, close: async () => {} }), parseConnectionFn: () => ({}) })).plan;
    await beside.store.publish({ ...asksNow(["Buy three"]), key: "again", runId: "gh-a3" });
    for (const refusal of await tries(3, 2)) assert.match(refusal, /^sam reported this To do already/, "a report of the same ask is");
    assert.match((await enqueueQuestionAnswer(reportBefore, { url, now, ...of(3) })).invalid, /^sam reported this To do already/, "confirm reads the request again and sees the report on the re-ask");
    assert.match((await changeTodo(holdBefore, { url, by: "ops", now, ...of(3) })).invalid, /^sam reported this To do already/, "Ordered, until a day confirm reads the request again too");
    const adds = [];
    const queued = await enqueueQuestionAnswer(plan, { url, queueFn: () => ({ getJobs: async () => [], on() {}, waitUntilReady: async () => {}, add: async (_name, data, opts) => (adds.push(data), { id: opts.jobId }), close: async () => {} }), parseConnectionFn: () => ({}) });
    assert.equal(queued.ok, true, JSON.stringify(queued));
    assert.deepEqual([adds[0].todoReport, adds[0].dataVersion], [plan.job.todoReport, 26], "a worker that cannot read a report leaves the job alone");
    // The worker took it meanwhile: a tick, a hold and a second report each say so, and a withdraw still may end it.
    await store.answer({ id, generation: 1, decisionId: "gh-console-1", actor: { kind: "operator", id: "h" }, continuation: "c", by: "ops", report: plan.job.todoReport });
    assert.deepEqual(await changeTodo(tick, { url, by: "ops", now }), { invalid: "this To do was reported already; nothing was changed" });
    assert.match((await planTodoReport({ ...at, now, by: "ops", outcome: "done" })).refusal, /reported already/);
    assert.equal((await planQuestionWithdraw({ ...at, now, logsDir: tempDir("pd-1470-logs-") })).plan.answered, true);
    const question = ask({ key: "q", cue: "input", options: "free-text", request: undefined });
    await store.publish(question);
    assert.match((await planTodoChange({ ...at, now, id: questionId(question), change: "tick", steps: [1] })).refusal, /no To do/);
  } finally {
    await redis.del(loginPinKey(asker));
    for (const key of ["ups", "q", "again"]) await store.withdraw({ id: questionId(ask({ key })), cause: "operator", by: "h" });
    await redis.quit();
  }
});

test("an answer is planned under its automation as the file has it now, and refused where that automation is gone", { skip }, async () => {
  const { makeRedisClient } = await import("@edgehero/pi-dispatch/connection");
  const redis = makeRedisClient(url);
  redis.on("error", () => {});
  const now = () => TASKS_NOW;
  const repo = `acme/live-${randomBytes(6).toString("hex")}`;
  const store = makeQuestionStore({ redis, now });
  const triggersPath = join(tempDir("pd-1470-live-"), "triggers.json");
  const other = { on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix" } };
  const asks = { on: { type: "label", any: ["pi:go"] }, run: { kind: "github", flow: "triage", awaitInput: true, provider: "anthropic", model: "m", maxCostUsd: "0.25" } };
  // As it was when the run asked.
  const asked = { ...asks, run: { ...asks.run, maxCostUsd: "9.00" } };
  const write = (triggers) => writeFileSync(triggersPath, JSON.stringify({ version: TRIGGERS_FILE_VERSION, triggers }));
  const job = (over = {}) => ({ kind: "github", repo, target: { type: "issue", number: 16 }, flow: "triage", awaitInput: true, maxCostUsd: "9.00", provider: "anthropic", model: "m", trigger: { deliveryId: "d", matched: { index: 0, type: "label", label: "pi:go" } }, ...over });
  const ask = (over = {}) => ({ kind: "github", repo, target: { type: "issue", number: 16 }, flow: "triage", key: "ups", cue: "action", options: "todo", mode: "fresh", triggerIndex: 0, configDigest: entryQuestionDigest(asks), asker: { flow: "triage", matched: { index: 0, type: "label", label: "pi:go" }, run: askerRunDigest(parseTriggers(JSON.stringify({ version: TRIGGERS_FILE_VERSION, triggers: [asked] }), "/t.json")[0]) }, runId: "gh-ups1", at: TASKS_NOW, text: "Buy them?", continueJob: job(), queue: "pi-jobs", request: { todo: { steps: ["Buy them"] } }, ...over });
  const plain = { key: "q", cue: "input", options: "free-text", request: undefined };
  const report = (over = {}) => planTodoReport({ url, id: questionId(ask()), generation: 1, now, by: "ops", outcome: "done", triggersPath, ...over });
  const answer = (over = {}) => planQuestionAnswer({ url, id: questionId(ask(plain)), generation: 1, now, by: "ops", text: "Yes", triggersPath, ...over });
  try {
    for (const over of [{}, plain]) assert.equal((await store.publish(ask(over))).ok, true);
    for (const plan of [report, answer]) {
      // A rule added above it moves it, and changes nothing of it (issue #1470); nor does switching it off or naming it (issue #1359).
      for (const triggers of [[asked], [other, asked], [other, { name: "Nightly triage", ...asked, off: true }]]) {
        write(triggers);
        const got = await plan();
        assert.equal(got.plan?.reserve.dollarsMicros, 9_000_000, JSON.stringify(got.refusal ?? got.plan?.reserve));
        assert.deepEqual([got.plan.runFields.model, got.plan.runFields.maxCostUsd, got.plan.runFields.maxTurns], ["anthropic/m", "9.00", undefined]);
      }
      // Edited where it stands, the limit is the one it has now, off as on.
      for (const triggers of [[asks], [{ ...asks, off: true }, other]]) {
        write(triggers);
        const got = (await plan()).plan;
        assert.deepEqual([got?.runFields.maxCostUsd, got?.reserve.dollarsMicros], ["0.25", 250_000]);
      }
      // Issue #1456: a limit the automation lifts since holds for the run an answer starts, and nothing is held for it in dollars.
      const free = { ...asks, run: { ...asks.run, maxTurns: "none", maxCostUsd: "none" } };
      write([free]);
      const lifted = (await plan()).plan;
      assert.deepEqual([lifted.runFields.maxCostUsd, lifted.runFields.maxTurns, lifted.reserve.dollarsMicros], ["none", "none", null]);
      // Issue #1359: its replacement above it is not it, and neither is one like it elsewhere once it is gone.
      write([free, { ...asked, off: true }]);
      assert.equal((await plan()).plan?.reserve.dollarsMicros, 9_000_000);
      for (const triggers of [[other, free], [other, asks], [{ ...asks, run: { ...asks.run, flow: "plan" } }], [other, { ...asked, run: { ...asked.run, flow: "plan" }, off: true }]]) {
        write(triggers);
        assert.match((await plan()).refusal, /the automation that asked this changed or is gone[^]*Nothing was queued/, JSON.stringify(triggers));
      }
      writeFileSync(triggersPath, "{");
      assert.match((await plan()).refusal, /could not be read[^]*Nothing was queued/);
      assert.equal((await plan({ triggersPath: null })).plan.reserve.dollarsMicros, 9_000_000, "a console with no triggers file says what the record does, and the worker judges it");
    }
    // Issue #1573: what a report does for the merge is said where a review asked, in its To do's own words, and never of a run's.
    write([{ ...asks, run: { ...asks.run, review: { flow: "review", maxCostUsd: "0.20" } } }]);
    const effects = { done: "The merge of this change stays yours.", cannot: "The merge of this change is yours." };
    const todo = { steps: ["Print one label"], report: { note: true }, effects };
    for (const review of [true, undefined]) {
      const one = ask({ key: review ? "review-test" : "own-test", runId: review ? "gh-r" : "gh-o", request: { ...ask().request, todo } });
      if (review) one.asker = { ...one.asker, review };
      assert.equal((await store.publish(one)).ok, true);
      const said = async (outcome) => { const got = await report({ id: questionId(one), outcome, note: "It printed." }); return got.refusal ?? got.plan.reviewSays; };
      assert.deepEqual([await said("done"), await said("cannot")], review ? [effects.done, effects.cannot] : [undefined, undefined]);
      await store.withdraw({ id: questionId(one), cause: "operator", by: "h" });
    }
    // Asked for the same again since the page was drawn, in whatever words, the page's own generation still names it; for another thing it does not.
    write([asks]);
    await store.publish(ask({ runId: "gh-ups2", at: TASKS_NOW + 1, text: "Can someone buy them?" }));
    assert.equal((await report()).plan.generation, 2);
    await store.publish(ask({ runId: "gh-ups3", at: TASKS_NOW + 2, request: { todo: { steps: ["Buy one"] } } }));
    assert.match((await report({ generation: 2 })).refusal, /asked for this again/);
  } finally {
    for (const over of [{}, plain]) await store.withdraw({ id: questionId(ask(over)), cause: "operator", by: "h" });
    await redis.quit();
  }
});

test("issue #1490: a To do report or Ordered confirm reads the request again so a re-ask and another person's report refuse it with their name", async () => {
  const now = () => TASKS_NOW;
  const askV1 = record({ generation: 1, continueJobJson: JSON.stringify({ kind: "github", repo: "acme/ops", flow: "triage", maxCostUsd: "1.00", provider: "anthropic", model: "m" }) });
  const askV2Same = { ...askV1, generation: 2, askCount: 2, askedRunId: "gh-ups2", same: { from: 1, to: 2 } };
  const askV2Different = { ...askV1, generation: 2, askCount: 2, askedRunId: "gh-ups2" };
  const redisOf = (rec, { evals = [] } = {}) => () => ({
    on() {},
    disconnect() {},
    async get() { return rec === null ? null : JSON.stringify(rec); },
    async eval(...args) { evals.push(args); return ["ok", JSON.stringify(rec)]; },
  });
  const emptyQueue = (adds = []) => ({
    queueFn: () => ({ on() {}, waitUntilReady: async () => {}, close: async () => {}, getJobs: async () => [], add: async (_name, data, opts) => (adds.push(data), { id: opts.jobId }) }),
    parseConnectionFn: () => ({}),
  });
  const waitingQueue = (jobData, adds = []) => ({
    queueFn: () => ({ on() {}, waitUntilReady: async () => {}, close: async () => {}, getJobs: async ([state]) => (state === "waiting" ? [{ id: "gh-console-2", data: jobData }] : []), add: async (_name, data, opts) => (adds.push(data), { id: opts.jobId }) }),
    parseConnectionFn: () => ({}),
  });
  const previewReport = (await planTodoReport({ url: "redis://unused", id: QID, generation: 1, outcome: "done", by: "ops", redisFn: redisOf(askV1), ...emptyQueue(), now })).plan;
  const previewOrdered = (await planTodoChange({ url: "redis://unused", id: QID, generation: 1, change: "hold", holdKind: "ordered", day: "2026-10-20", redisFn: redisOf(askV1), ...emptyQueue(), now })).plan;
  const previewRemind = (await planTodoChange({ url: "redis://unused", id: QID, generation: 1, change: "hold", holdKind: "remind", day: "2026-10-20", redisFn: redisOf(askV1), ...emptyQueue(), now })).plan;
  assert.equal(previewReport.same, undefined, "the preview saw generation 1 alone");

  // pi asks the same thing again (generation 2, same 1..2), and sam reports on generation 2.
  const samsReport = { ...previewReport.job, questionAnswer: { id: QID, generation: 2 }, console: { by: "sam" } };
  const taken = /^sam reported this To do already: gh-console-2 is in line with the report on acme\/ops#16\. Nothing was changed\. To send another one, withdraw that first$/;

  // Confirming the report preview refuses with sam's name and puts nothing in line.
  const reportAdds = [];
  const refusedReport = await enqueueQuestionAnswer(previewReport, { url: "redis://unused", redisFn: redisOf(askV2Same), ...waitingQueue(samsReport, reportAdds), now });
  assert.match(refusedReport.invalid, taken);
  assert.equal(reportAdds.length, 0);

  // Confirming "Ordered, until a day" (and "Remind me") refuses with sam's name and writes no hold.
  for (const holdPlan of [previewOrdered, previewRemind]) {
    const evals = [];
    const refusedHold = await changeTodo(holdPlan, { url: "redis://unused", by: "ops", redisFn: redisOf(askV2Same, { evals }), ...waitingQueue(samsReport), now });
    assert.match(refusedHold.invalid, taken);
    assert.equal(evals.length, 0);
  }

  // Same-generation report in line between preview and confirm of "Ordered, until a day" is refused too.
  const samsV1 = { ...previewReport.job, questionAnswer: { id: QID, generation: 1 }, console: { by: "sam" } };
  const v1Evals = [];
  assert.match((await changeTodo(previewOrdered, { url: "redis://unused", by: "ops", redisFn: redisOf(askV1, { evals: v1Evals }), ...waitingQueue(samsV1), now })).invalid, taken);
  assert.equal(v1Evals.length, 0);

  // When pi asked the same thing again and nobody else reported, both confirms go through.
  const okAdds = [];
  const okReport = await enqueueQuestionAnswer(previewReport, { url: "redis://unused", redisFn: redisOf(askV2Same), ...emptyQueue(okAdds), now });
  assert.equal(okReport.ok, true);
  assert.equal(okAdds.length, 1);
  const okEvals = [];
  const okHold = await changeTodo(previewOrdered, { url: "redis://unused", by: "ops", redisFn: redisOf(askV2Same, { evals: okEvals }), ...emptyQueue(), now });
  assert.equal(okHold.ok, true);
  assert.equal(okEvals.length, 1);

  // When pi asked something different (no same) or the To do was already answered, confirming the report refuses without queuing.
  const staleAdds = [];
  assert.match((await enqueueQuestionAnswer(previewReport, { url: "redis://unused", redisFn: redisOf(askV2Different), ...emptyQueue(staleAdds), now })).invalid, /asked for this again/);
  assert.match((await enqueueQuestionAnswer(previewReport, { url: "redis://unused", redisFn: redisOf({ ...askV1, state: "answered" }), ...emptyQueue(staleAdds), now })).invalid, /reported already/);
  assert.equal(staleAdds.length, 0);

  // A transient store read failure falls back to the preview's question rather than blocking or returning unconfirmed.
  const downRedis = () => ({ on() {}, disconnect() {}, async get() { throw new Error("ECONNREFUSED"); } });
  const fallbackAdds = [];
  assert.equal((await enqueueQuestionAnswer(previewReport, { url: "redis://unused", redisFn: downRedis, ...emptyQueue(fallbackAdds), now })).ok, true);
  assert.equal(fallbackAdds.length, 1);
  assert.match((await enqueueQuestionAnswer(previewReport, { url: "redis://unused", redisFn: downRedis, ...waitingQueue(samsV1, fallbackAdds), now })).invalid, taken);
  assert.equal(fallbackAdds.length, 1);
});

test("issue #1535: Ordered and Remind me check the line where the To do cannot be read again, against the question their preview showed, and so does a report", async () => {
  const now = () => TASKS_NOW;
  // Asked three times, the last two for the same thing: a report on generation 2 is one of this ask too, one on generation 1 is not.
  const asked = record({ generation: 3, same: { from: 2, to: 3 }, continueJobJson: JSON.stringify({ kind: "github", repo: "acme/ops", flow: "triage", maxCostUsd: "1.00", provider: "anthropic", model: "m" }) });
  const evals = [];
  // The preview's read answers; at the confirm the first read does not, and what comes after it does.
  const store = (read) => () => ({ on() {}, disconnect() {}, async get() { const answers = read; read = true; if (!answers) throw new Error("ECONNRESET"); return JSON.stringify(asked); }, async eval(...args) { evals.push(args); return ["ok", JSON.stringify(asked)]; } });
  const line = (generation, adds = []) => ({
    queueFn: () => ({ on() {}, waitUntilReady: async () => {}, close: async () => {}, getJobs: async ([state]) => (state === "waiting" && generation !== null ? [{ id: "gh-console-2", data: { ...report.job, questionAnswer: { id: QID, generation }, console: { by: "sam" } } }] : []), add: async (_name, data, opts) => (adds.push(data), { id: opts.jobId }) }),
    parseConnectionFn: () => ({}),
  });
  const at = { url: "redis://unused", id: QID, generation: 3 };
  const report = (await planTodoReport({ ...at, now, outcome: "done", by: "ops", redisFn: store(true), queueFn: () => ({ on() {}, waitUntilReady: async () => {}, close: async () => {}, getJobs: async () => [] }), parseConnectionFn: () => ({}) })).plan;
  const holds = [];
  for (const holdKind of ["ordered", "remind"]) holds.push((await planTodoChange({ ...at, now, change: "hold", holdKind, day: "2026-10-20", redisFn: store(true), ...line(null) })).plan);
  assert.deepEqual([report.same, ...holds.map((p) => p.same)], [asked.same, asked.same, asked.same], "each preview keeps which asks were for the same thing");
  const taken = /^sam reported this To do already: gh-console-2 is in line with the report on acme\/ops#16\. Nothing was changed/;
  for (const generation of [3, 2]) {
    for (const plan of holds) assert.match((await changeTodo(plan, { url: "redis://unused", by: "ops", redisFn: store(false), ...line(generation), now })).invalid ?? "", taken, `${plan.holdKind}, a report on ask ${generation}`);
    const adds = [];
    assert.match((await enqueueQuestionAnswer(report, { url: "redis://unused", redisFn: store(false), ...line(generation, adds), now })).invalid ?? "", taken, `a report, on ask ${generation}`);
    assert.deepEqual(adds, []);
  }
  assert.deepEqual(evals, [], "no day was written");
  // A report of the ask before those, or none, stops nobody, and neither does a line nobody could read.
  for (const queue of [line(1), line(null), { queueFn: () => { throw new Error("down"); }, parseConnectionFn: () => ({}) }]) for (const plan of holds) assert.deepEqual(await changeTodo(plan, { url: "redis://unused", by: "ops", redisFn: store(false), ...queue, now }), { ok: true });
  assert.equal(evals.length, 6);
  // A resident's To do has no line: none is asked for, read or not.
  let looked = 0;
  const never = { ...line(3), parseConnectionFn: () => { looked += 1; return {}; } };
  assert.deepEqual(await changeTodo({ ...holds[0], target: null, resident: "desk" }, { url: "redis://unused", by: "ops", redisFn: store(false), ...never, now }), { ok: true });
  assert.equal(looked, 0);
});
