import assert from "node:assert/strict";
import { test } from "node:test";
import { actionAgentPolicy } from "../src/action-policy.mjs";
import { PAGES, countNeeds } from "../src/console/pages.mjs";
import { homeYou } from "../src/console/panels/home.mjs";
import { QUESTION_STATE_WORDS, runQuestion } from "../src/console/panels/run.mjs";
import { collect, TIMELINE_WORDS } from "../src/console/timeline.mjs";
import { DOLLAR_RECORDS_TTL_MS, OPEN_RESIDENT_QUESTIONS_MAX, QUESTION_READ_AFTER_WRITE_MS, createFleetReader, questionViewOf, readOpenQuestions, readParkedRuns } from "../src/read-model.mjs";
import { QUESTION_RECORD_VERSION } from "@edgehero/pi-dispatch/question-record";
import { RESIDENT_PAGE_QUESTIONS_MAX } from "../../worker/src/resident-page.mjs";
import { loadPageData } from "../src/console/pages.mjs";
import { needsList } from "../src/console/panels/needs.mjs";
import { chatFactsOf } from "../src/console/run-api.mjs";
import { residentAsks } from "../src/residents-view.mjs";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { keyedRedis } from "./helpers/fleet-reader-fakes.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

/**
 * Issue #917 on the console: the question RECORD is the only truth (DES-QUESTION-RECORD-IS-THE-TRUTH). A run that names
 * a question is answered exactly when its record says so, never by a later run; a store that cannot be read is said,
 * never replaced by the later-run rule; an open fresh question is a row of its own; and every surface shows the cue's
 * fixed words, never model text. Canned at a fixed instant: nothing here reads a Valkey or the wall clock.
 */

const T0 = Date.UTC(2026, 10, 29, 12, 0, 0);
const MIN = 60_000;
const QID = "e".repeat(64);
const iso = (ms) => new Date(ms).toISOString();
const run = (jobId, over = {}) => ({ v: 1, jobId, kind: "github", target: "acme/web#1360", project: "web", outcome: "completed", reason: null, startedAt: iso(T0 - 30 * MIN), endedAt: iso(T0 - 20 * MIN), ...over });
const record = (over = {}) => ({ id: QID, state: "open", mode: "fresh", kind: "github", repo: "acme/web", target: { type: "pull_request", number: 1360 }, flow: "review", cue: "owner-decision", options: "approve-decline", generation: 2, askCount: 2, askedRunId: "gh-ask", askedAt: T0 - 20 * MIN, firstAskedAt: T0 - 40 * MIN, expiresAt: T0 + 30 * 86_400_000, runs: ["gh-ask"], ...over });
const store = (records) => ({ unreachable: null, records: new Map(records.map((r) => [r.id, r])), open: records.filter((r) => r.state === "open"), more: 0 });

test("a resume-mode park that names a question is answered by its record alone: an unrelated later run does not clear it", () => {
  const parked = run("gh-park", { reason: "awaiting-input", question: { id: QID, generation: 1, role: "ask", mode: "resume", cue: "input" } });
  const unrelated = run("gh-label", { startedAt: iso(T0 - 10 * MIN), endedAt: iso(T0 - 5 * MIN) });
  const open = readParkedRuns({ runs: [unrelated, parked], now: T0, questions: store([record({ mode: "resume", cue: "input", options: "free-text", askedRunId: "gh-park", generation: 1, askCount: 1 })]) });
  assert.equal(open.length, 1);
  assert.equal(open[0].answered, false, "a later run on the item does not answer a question that has a record");
  assert.equal(open[0].question.cueWords, "Awaiting input");
  const done = readParkedRuns({ runs: [parked], now: T0, unansweredOnly: true, questions: store([record({ mode: "resume", state: "claimed", askedRunId: "gh-park" })]) });
  assert.deepEqual(done, [], "its record answered: gone from the waiting list");
  // A legacy park (no question id) keeps the later-run rule.
  const legacy = readParkedRuns({ runs: [unrelated, run("gh-old", { reason: "awaiting-input" })], now: T0, questions: store([]) });
  assert.equal(legacy[0].answered, true);
});

test("a question store that cannot be read is said on every row that names one, never replaced by the later-run rule", () => {
  const parked = run("gh-park", { reason: "awaiting-input", question: { id: QID, generation: 1, role: "ask", mode: "resume", cue: "decision" } });
  const later = run("gh-later", { startedAt: iso(T0 - 5 * MIN), endedAt: iso(T0 - MIN) });
  for (const questions of [null, { unreachable: "the question store could not be read", records: new Map(), open: [] }]) {
    const rows = readParkedRuns({ runs: [later, parked], now: T0, unansweredOnly: true, questions });
    assert.equal(rows.length, 1, "kept, since nobody knows it was answered");
    assert.equal(rows[0].answered, null);
    assert.deepEqual([rows[0].question.state, rows[0].question.cueWords], ["unreachable", "Awaiting decision"]);
  }
  // A record gone: unknown while the run is young enough to have one, answered after.
  const gone = readParkedRuns({ runs: [parked], now: T0, questions: store([]) });
  assert.deepEqual([gone[0].answered, gone[0].question.state], [null, "unknown"]);
  const old = readParkedRuns({ runs: [parked], now: T0 + 40 * 86_400_000, questions: store([]) });
  assert.equal(old[0].answered, true);
  assert.equal(questionViewOf({ newer: true, id: QID }).state, "newer");
});

test("an open fresh question is a row of its own, from its ask, with the asking run's project, and the asking run stays a plain completed run", () => {
  const asking = run("gh-ask");
  const rows = readParkedRuns({ runs: [asking], now: T0, unansweredOnly: true, questions: store([record()]) });
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].jobId, rows[0].target, rows[0].kind, rows[0].project, rows[0].parkedAt, rows[0].answered], ["gh-ask", "acme/web#1360", "github", "web", T0 - 20 * MIN, false]);
  assert.deepEqual([rows[0].question.mode, rows[0].question.cueWords, rows[0].question.askCount], ["fresh", "Awaiting owner decision", 2]);
  assert.equal(JSON.stringify(rows).includes("text"), false, "no question text in a row");
  // Answered, withdrawn or closed: no row.
  for (const state of ["answered", "claimed", "withdrawn", "closed", "expired", "superseded"]) assert.deepEqual(readParkedRuns({ runs: [asking], now: T0, questions: store([record({ state })]) }), [], state);
});

test("Runs by project: the asking run keeps its green completed pill, and the question is the purple parked item under its cue's words", () => {
  const asking = { jobId: "gh-ask", target: "acme/web#1360", project: "web", host: "build3", outcome: "completed", reason: null, startedAt: T0 - 30 * MIN, endedAt: T0 - 20 * MIN };
  const parked = readParkedRuns({ runs: [run("gh-ask")], now: T0, unansweredOnly: true, questions: store([record()]) });
  const items = collect({ now: T0, start: T0 - 120 * MIN, recorded: false, runs: [asking], active: [], hostJobs: [], waiting: null, parked });
  const kinds = items.map((i) => [i.kind, i.word]);
  assert.deepEqual(kinds, [["ok", TIMELINE_WORDS.completed], ["parked", "awaiting owner decision"]]);
  // An archive page draws the completed run alone.
  const archive = collect({ now: T0, start: T0 - 120 * MIN, recorded: true, runs: [asking], active: [], hostJobs: [], waiting: null, parked: [] });
  assert.deepEqual(archive.map((i) => i.kind), ["ok"]);
});

test("Needs you: a purple row with the cue's words, the item and Answer to its task for an operator, and the headline counts it", () => {
  const parked = readParkedRuns({ runs: [run("gh-ask")], now: T0, unansweredOnly: true, questions: store([record()]) }).map((p) => ({ ...p, answering: false }));
  const snapshot = { parked, parkedUnreachable: null, failed: { rows: [], more: 0 }, doctor: { rows: [] }, hostBudgets: [], queue: {}, failures24h: 0, refusals24h: { count: 0 } };
  const draw = (role) => String(homeYou({ page: "overview", role, readOnly: false, query: {}, env: {}, now: T0, pages: PAGES, data: { now: T0, snapshot } }));
  const operator = draw("operator");
  assert.match(operator, /Awaiting owner decision/);
  assert.match(operator, /<a class="ny__ref" title="acme\/web#1360" href="\/tasks\/github%3Aacme%2Fweb%231360">/, "the item, which leads to its task");
  assert.match(operator, /<div class="ny__acts"><a class="btn btn--sm" href="\/tasks\/github%3Aacme%2Fweb%231360"><svg[^]*?<\/svg>Answer<\/a><\/div>/, "Answer goes where the question is answered");
  assert.ok(!operator.includes("owner-only"), "no model text");
  const viewer = draw("viewer");
  assert.ok(!viewer.includes("Awaiting owner decision") && !viewer.includes('href="/run?id=gh-ask"'), "a viewer reads its kind, no words and no control");
});

test("the run page's Question card: the outcome stays the run's own, the card says the record's state, and only an operator sees the private copy, escaped", () => {
  const view = (role, question, asked = { id: QID, generation: 2, role: "ask", mode: "fresh", cue: "owner-decision" }) => ({ page: "run", role, readOnly: false, query: { id: "gh-ask" }, env: {}, now: T0, pages: PAGES, data: { now: T0, run: { record: run("gh-ask", { question: asked }) }, question } });
  const open = { question: { ...questionViewOf(record()), target: "acme/web#1360", kind: "github", flow: "review", text: "Merge <b>it</b>?" } };
  const operator = String(runQuestion(view("operator", open)));
  assert.match(operator, /Awaiting owner decision: open, waiting for an answer/);
  // Issue #1239: while it is open the whole request stands here, answered on its own record.
  assert.match(operator, /2 times in all/);
  assert.match(operator, /pi asked in <span class="code">gh-ask<\/span>/);
  assert.match(operator, /data-action="question-answer"[^]*name="generation" value="2"[^]*value="approve" data-key="decision"/);
  assert.match(operator, /data-action="question-withdraw"/);
  assert.ok(operator.includes("Merge &lt;b&gt;it&lt;/b&gt;?"), "the private copy, escaped");
  const watcher = String(runQuestion(view("viewer", open)));
  assert.ok(!watcher.includes("Merge") && !watcher.includes("data-action") && watcher.includes("Awaiting owner decision"), "never for a viewer, who reads its cue's fixed words");
  const continued = { question: { ...questionViewOf(record({ state: "claimed", answer: { at: T0, actorKind: "forge", decision: "approved", continuation: "gh-question-eeeeeeeeeeee-2" } })), target: "acme/web#1360", kind: "github" } };
  assert.match(String(runQuestion(view("viewer", continued))), /answered, and its flow continued with the answer, as <a[^>]*href="\/run\?id=gh-question-eeeeeeeeeeee-2"/);
  const merged = { question: { ...questionViewOf(record({ state: "closed", closed: { cause: "merged", at: T0 } })), target: "acme/web#1360", kind: "github" } };
  assert.match(String(runQuestion(view("viewer", merged))), /<dt>State<\/dt><dd><span>closed because its item was merged<\/span>/);
  // Issue #1566: which set of the task's this run asked, by the generations of its question; a question asked alone counts none.
  const third = { question: { ...questionViewOf(record({ generation: 3, state: "closed", closed: { cause: "merged", at: T0 } })), target: "acme/web#1360", kind: "github" } };
  const ofSet = (questions) => { const v = view("viewer", third); v.data.run.record.request = { priority: "normal", questions }; return String(runQuestion(v)); };
  assert.match(ofSet(4), /4 questions at once: set 2 of 3 this task has asked so far\./);
  assert.match(ofSet(1), /1 question at once: set 2 of 3/);
  assert.doesNotMatch(String(runQuestion(view("viewer", third))), /this task has asked/);
  // A record made anew since counts from one again, so it says nothing of an earlier run's set.
  const anew = view("viewer", { question: { ...questionViewOf(record({ generation: 1, state: "closed", closed: { cause: "merged", at: T0 } })), target: "acme/web#1360", kind: "github" } });
  anew.data.run.record.request = { priority: "normal", questions: 4 };
  assert.doesNotMatch(String(runQuestion(anew)), /this task has asked/);
  assert.match(String(runQuestion(view("viewer", { unreachable: true }))), new RegExp(QUESTION_STATE_WORDS.unreachable.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.equal(String(runQuestion({ ...view("viewer", open), data: { run: { record: run("gh-plain") } } })), "", "a run that touched no question draws no card");
});

test("only a person answers or withdraws a question: withdraw is person-only; an answer is chat-card, which the Assistant only drafts and no tool applies", async () => {
  assert.equal(actionAgentPolicy("question-withdraw").mode, "person");
  assert.deepEqual([...actionAgentPolicy("question-withdraw").tools], [], "question-withdraw: no tool entry point");
  // Issue #1292 (the owner's decision, 2026-12-07): the fleet chat drafts an answer as a card the person confirms in their
  // own session; its tool names the action, and every tool surface refuses it (agent-policy.test.mjs proves each).
  assert.equal(actionAgentPolicy("question-answer").mode, "chat-card");
  assert.deepEqual([...actionAgentPolicy("question-answer").tools], ["dispatch_answer"]);
  const { authorizeTransition } = await import("../src/action-policy.mjs");
  for (const actor of [{ role: "agent" }, { role: "operator" }]) assert.equal(authorizeTransition({ actor, action: "question-answer", surface: "tool", granted: true, interactive: true }).ok, false, actor.role);
});

test("readOpenQuestions reads the index and the named records, publicly, and says when the store did not answer", async () => {
  const raw = (over) => JSON.stringify({ version: 1, id: QID, state: "open", mode: "fresh", kind: "github", repo: "acme/web", target: { type: "pull_request", number: 1360 }, flow: "review", key: "owner-decision", cue: "owner-decision", options: "approve-decline", generation: 1, askCount: 1, askedRunId: "gh-ask", askedAt: T0, expiresAt: T0 + 1, runs: ["gh-ask"], text: "PRIVATE", continueJobJson: "{}", ...over });
  const redis = { async get() { return null; }, async zrevrange(k) { return k.endsWith("open:resident") ? [] : [QID]; }, async zcard(k) { return k.endsWith("open:resident") ? 0 : 1; }, async mget(...keys) { return keys.map(() => raw()); } };
  const got = await readOpenQuestions({ redis });
  assert.equal(got.unreachable, null);
  assert.equal(got.open.length, 1);
  assert.equal(JSON.stringify([...got.records.values()]).includes("PRIVATE"), false, "no text leaves the store read");
  const down = await readOpenQuestions({ redis: { async get() { return null; }, async zrevrange() { throw new Error("ECONNREFUSED"); } } });
  assert.equal(down.unreachable, "the question store could not be read");
  assert.deepEqual(down.open, []);
});

// ---- one question, one waiting run: a resume chain that asked again (issue #917) ----

test("a resume chain that asked again under the same key leaves ONE waiting row, the newest asker's, on Home and in Tasks' Needs you", () => {
  const ask = (jobId, at, generation) => run(jobId, { reason: "awaiting-input", startedAt: iso(at - MIN), endedAt: iso(at), question: { id: QID, generation, role: "ask", mode: "resume", cue: "input" } });
  const runs = [ask("gh-B", T0 - 5 * MIN, 2), ask("gh-A", T0 - 60 * MIN, 1)];
  const reopened = record({ mode: "resume", cue: "input", options: "free-text", generation: 2, askCount: 1, askedRunId: "gh-B", askedAt: T0 - 5 * MIN, runs: ["gh-B", "gh-A"] });
  const rows = readParkedRuns({ runs, now: T0, unansweredOnly: true, questions: store([reopened]) });
  assert.deepEqual(rows.map((r) => r.jobId), ["gh-B"], "A was continued by B, which asked again");
  const all = readParkedRuns({ runs, now: T0, questions: store([reopened]) });
  assert.deepEqual(all.map((r) => [r.jobId, r.answered, r.question.state]), [["gh-B", false, "open"], ["gh-A", true, "asked-again"]]);
  const snapshot = { parked: rows.map((p) => ({ ...p, answering: false })), parkedUnreachable: null, failed: { rows: [], more: 0 }, doctor: { rows: [] }, hostBudgets: [], queue: {}, failures24h: 0, refusals24h: { count: 0 } };
  const needs = String(homeYou({ page: "overview", role: "operator", readOnly: false, query: {}, env: {}, now: T0, pages: PAGES, data: { now: T0, snapshot } }));
  assert.equal((needs.match(/Awaiting input/g) ?? []).length, 1, "one question, one row");
});

test("the run API and the run page read the chain's older run as continued, not waiting; the CLI's reply view is not offered for it", async () => {
  const askedA = { id: QID, generation: 1, role: "ask", mode: "resume", cue: "input" };
  const reopened = questionViewOf(record({ mode: "resume", cue: "input", options: "free-text", generation: 2, askCount: 1, askedRunId: "gh-B", runs: ["gh-B", "gh-A"] }));
  const recordA = run("gh-A", { reason: "awaiting-input", question: askedA });
  const fleet = {
    question: async () => ({ question: { ...reopened, target: "acme/web#1360", kind: "github" } }),
    jobStatus: async () => ({ found: false, state: null }),
  };
  // No newer-run search: the record alone answers, naming the run that continued A and asked again.
  const facts = await chatFactsOf(fleet, "gh-A", recordA, { searchNewer: "none", now: () => T0 });
  assert.deepEqual(facts.newer, { known: true, jobId: "gh-B" }, JSON.stringify(facts));
  const factsB = await chatFactsOf(fleet, "gh-B", run("gh-B", { reason: "awaiting-input", question: { ...askedA, generation: 2 } }), { searchNewer: "none", now: () => T0 });
  assert.deepEqual(factsB.newer, { known: true, jobId: null }, "B is the one waiting");
  const card = String(runQuestion({ page: "run", role: "viewer", readOnly: false, query: { id: "gh-A" }, env: {}, now: T0, pages: PAGES, data: { now: T0, run: { record: recordA }, question: { question: { ...reopened, target: "acme/web#1360", kind: "github" } } } }));
  assert.ok(card.includes(QUESTION_STATE_WORDS["asked-again"]), card);
  assert.ok(!card.includes(QUESTION_STATE_WORDS.open), "not waiting");
  const cardB = String(runQuestion({ page: "run", role: "viewer", readOnly: false, query: { id: "gh-B" }, env: {}, now: T0, pages: PAGES, data: { now: T0, run: { record: run("gh-B", { reason: "awaiting-input", question: { ...askedA, generation: 2 } }) }, question: { question: { ...reopened, target: "acme/web#1360", kind: "github" } } } }));
  assert.ok(cardB.includes(QUESTION_STATE_WORDS.open), "the newest asker waits");
});

test("the run page asks the store for the question's private copy on an operator's load alone", async () => {
  const asked = [];
  const asking = run("gh-ask", { question: { id: QID, generation: 2, role: "ask", mode: "fresh", cue: "owner-decision" } });
  const deps = { now: () => T0, fleet: { runById: async () => ({ record: asking, source: "local" }), question: async (_id, opts) => (asked.push(opts?.withText === true), { question: { ...questionViewOf(record()), target: "acme/web#1360", kind: "github" } }) } };
  for (const who of [{ role: "operator" }, { live: true }, { role: "viewer" }, { role: "agent" }, {}, { live: true, role: "viewer" }]) await loadPageData("run", { id: "gh-ask" }, deps, who);
  assert.deepEqual(asked, [true, true, false, false, false, false]);
});

// ---- past the read's bound, and the fleet reader's fold ----

test("open questions past the console's read bound are counted and said on Home and in Tasks' Needs you, never cut silently", async () => {
  const raw = (id, over = {}) => JSON.stringify({ version: 1, id, state: "open", mode: "fresh", kind: "github", repo: "acme/web", target: { type: "pull_request", number: 1360 }, flow: "review", key: "owner-decision", cue: "owner-decision", options: "approve-decline", generation: 1, askCount: 1, askedRunId: "gh-ask", askedAt: T0, expiresAt: T0 + 1, runs: ["gh-ask"], ...over });
  const ids = ["a", "b", "c", "d"].map((c) => c.repeat(64));
  // The skills' index holds the four; the residents' own index (issue #1166) none.
  const skillsOnly = (k) => !k.endsWith("open:resident");
  const redis = { async get() { return null; }, async zrevrange(k, start, stop) { return skillsOnly(k) ? ids.slice(start, stop + 1) : []; }, async zcard(k) { return skillsOnly(k) ? ids.length : 0; }, async mget(...keys) { return keys.map((k) => raw(k.slice(-64))); } };
  const got = await readOpenQuestions({ redis, limit: 2 });
  assert.equal(got.open.length, 2);
  assert.equal(got.more, 2, "the two the bound left out");
  const named = await readOpenQuestions({ redis, limit: 2, ids: [ids[3]] });
  assert.equal(named.more, 1, "one a run named was read, so only one is not shown");
  const snapshot = { parked: [], parkedUnreachable: null, parkedQuestionsMore: 3, failed: { rows: [], more: 0 }, doctor: { rows: [] }, hostBudgets: [], queue: {}, failures24h: 0, refusals24h: { count: 0 } };
  const view = { page: "parked", role: "operator", readOnly: false, query: {}, env: {}, now: T0, pages: PAGES, data: { now: T0, snapshot } };
  const parked = String(needsList(view));
  assert.match(parked, /3 more open questions are not shown: the console reads the newest 200 open questions skills asked and the newest 100 residents asked\. Answer some, or withdraw a skill&#39;s, and the rest appear; a resident&#39;s question goes when the resident takes it off its page\./);
  assert.ok(!parked.includes("Nothing needs you") && parked.includes('<span class="wf-card__sub">at least 3 requests</span>'), "not the empty state, and a count that is a floor");
  const needs = String(homeYou({ ...view, page: "overview" }));
  assert.match(needs, /3 more open questions are not shown/);
  assert.ok(!needs.includes("All clear"));
});

test("the fleet reader: a fresh row is never marked answering by an unrelated job, an unreadable store is said and leaves the count unknown, and the rows past the bound count", async () => {
  const logsDir = tempDir("pd-917-fold-");
  writeFileSync(join(logsDir, "gh-ask.json"), JSON.stringify({ v: 1, ...run("gh-ask") }));
  const rawRecord = JSON.stringify({ version: 1, ...record(), key: "owner-decision", text: "PRIVATE", continueJobJson: "{}" });
  const filler = Array.from({ length: 200 }, (_, i) => [i.toString(16).padStart(64, "0"), T0 - 90 * MIN - i]);
  const keys = { "run:question:open": { zset: [[QID, T0 - 20 * MIN], ...filler] }, [`run:question:q:${QID}`]: rawRecord };
  const unrelated = { id: "gh-label-1", name: "github", data: { kind: "github", repo: "acme/web", target: { type: "pull_request", number: 1360 }, flow: "fix" } };
  const queue = { name: "pi-jobs", async isPaused() { return false; }, async getJobCounts() { return { waiting: 1, active: 0, paused: 0, delayed: 0, failed: 0 }; }, async getWorkers() { return []; }, async getJobSchedulers() { return []; }, async getActive() { return []; }, async getFailed() { return []; }, async getJobs(states) { return states.includes("waiting") ? [unrelated] : []; }, async close() {} };
  const reader = (redis) => createFleetReader({ valkeyUrl: "redis://unused", logsDir }, { countNeedsFn: countNeeds, makeQueueFn: () => queue, parseConnectionFn: () => ({}), redisFn: () => redis, readLiveHostsFn: async () => ({ hosts: [] }), discoverHostQueuesFn: async () => ({ names: [], incomplete: null }), nowFn: () => T0, readOnly: true });
  const fleet = reader(keyedRedis(keys));
  try {
    const snap = await fleet.snapshot();
    assert.equal(snap.parkedUnreachable, null);
    const row = snap.parked.find((p) => p.question?.id === QID);
    assert.ok(row, JSON.stringify(snap.parked));
    assert.equal(row.answering, false, "a job queued on the item answers nothing: only a bound reply does");
    assert.equal(snap.parkedQuestionsMore, 1, "the 201st open question");
    assert.equal((await fleet.parkedCount()).count, 2, "the row read, and the one past the bound");
    const needs = String(homeYou({ page: "overview", role: "operator", readOnly: false, query: {}, env: {}, now: T0, pages: PAGES, data: { now: T0, snapshot: snap } }));
    assert.match(needs, /Awaiting owner decision/);
    assert.ok(!needs.includes("being answered now"));
  } finally {
    await fleet.dispose();
  }
  const down = keyedRedis(keys);
  down.zrevrange = async () => { throw new Error("ECONNREFUSED"); };
  const blind = reader(down);
  try {
    const snap = await blind.snapshot();
    assert.match(String(snap.parkedUnreachable), /question store could not be read/, "said, never an empty list");
    assert.equal((await blind.parkedCount()).count, null, "a count the store did not answer is not known");
  } finally {
    await blind.dispose();
  }
});

test("the console's day counts for a question come from the record store's constants, never written out", async () => {
  const { readFileSync } = await import("node:fs");
  const { QUESTION_EXPIRY_MS } = await import("@edgehero/pi-dispatch/question-record");
  const { FORGE_JOB_RETENTION_DAYS } = await import("@edgehero/pi-dispatch/retention");
  const { NEED_STATES } = await import("../src/console/panels/needs.mjs");
  const days = QUESTION_EXPIRY_MS / 86_400_000;
  assert.ok(NEED_STATES.some(([, title, text]) => title === "Expired" && text.includes(`A question closes after ${days} days`)));
  assert.ok(QUESTION_STATE_WORDS.expired.includes(`${days} days`));
  assert.ok(QUESTION_STATE_WORDS.unknown.includes(`${FORGE_JOB_RETENTION_DAYS} days`));
  for (const file of ["../src/console/panels/parked.mjs", "../src/console/panels/needs.mjs", "../src/console/panels/run-actions.mjs"]) {
    const source = readFileSync(new URL(file, import.meta.url), "utf8");
    assert.doesNotMatch(source, /(?:after|unanswered after|within|job's) (?:30|31) days/, `${file}: a question's days are derived`);
  }
});

test("issue #1436: the run page says a cancel of the run that carried its answer ended a question, and an agent's apart", () => {
  const card = (closed) => String(runQuestion({ page: "run", role: "viewer", readOnly: false, query: { id: "gh-ask" }, env: {}, now: T0, pages: PAGES, data: { now: T0, run: { record: run("gh-ask", { question: { id: QID, generation: 2, role: "ask", mode: "fresh", cue: "owner-decision" } }) }, question: { question: questionViewOf(record({ state: "withdrawn", closed: { at: T0, ...closed } })) } } }));
  assert.match(card({ cause: "cancel" }), /<span>withdrawn by an operator, who cancelled the run that carried its answer<\/span>/);
  assert.match(card({ cause: "cancel", agent: true }), /<span>withdrawn by an agent, which cancelled the run that carried its answer<\/span>/);
  assert.match(card({ cause: "operator" }), /<span>withdrawn by an operator<\/span>/);
});

test("the run page offers an operator Withdraw on an answered question, beside what a cancel of its queued run does", async () => {
  const { QUESTION_ANSWERED_STOP, QUESTION_LOST_STOP } = await import("../src/console/panels/run.mjs");
  const view = (role, state, readOnly = false) => ({ page: "run", role, readOnly, query: { id: "gh-ask" }, env: {}, now: T0, pages: PAGES, data: { now: T0, run: { record: run("gh-ask", { question: { id: QID, generation: 2, role: "ask", mode: "fresh", cue: "owner-decision" } }) }, question: { question: { ...questionViewOf(record({ state, answer: { at: T0, actorKind: "forge", decision: "approved", continuation: "gh-question-eeeeeeeeeeee-2" } })), target: "acme/web#1360", kind: "github" } } } });
  const operator = String(runQuestion(view("operator", "answered")));
  assert.match(operator, /<form class="act qform" data-action="question-withdraw"[^]*name="questionId" value="e{64}"[^]*name="generation" value="2"/);
  assert.ok(operator.includes(QUESTION_ANSWERED_STOP.replace(/'/g, "&#39;")));
  assert.ok(!String(runQuestion(view("viewer", "answered"))).includes('data-action="question-withdraw"'), "never for a viewer");
  assert.ok(!String(runQuestion(view("operator", "answered", true))).includes('data-action="question-withdraw"'), "nor on a read-only console");
  assert.ok(!String(runQuestion(view("operator", "claimed"))).includes('data-action="question-withdraw"'), "a claimed question ran");
  // Issue #1357: unless the run that took its answer is gone, which the reader says (`lost`).
  const gone = (role, over) => { const v = view(role, "claimed"); return String(runQuestion({ ...v, data: { ...v.data, question: { question: { ...v.data.question.question, lost: true } } }, ...over })); };
  assert.match(gone("operator"), /data-action="question-withdraw"[^]*name="questionId" value="e{64}"[^]*name="generation" value="2"/);
  assert.ok(gone("operator").includes(QUESTION_LOST_STOP) && !gone("operator").includes("its flow continued"), gone("operator"));
  assert.ok(gone("operator").includes("answered, but the run that took the answer is gone"));
  for (const [role, over] of [["viewer", {}], ["operator", { readOnly: true }]]) assert.ok(!gone(role, over).includes('data-action="question-withdraw"'), role);
});

// ---- issue #1165: a choice question on the console ----

const CHOICES = [{ key: "fix", label: "Fix <it> now" }, { key: "review", label: "Ask for a review" }];
const choiceRaw = (over = {}) => JSON.stringify({ version: 2, ...record({ cue: "decision", options: "choice", ...over }), key: "triage", choices: CHOICES, text: "PRIVATE", continueJobJson: "{}" });

test("issue #1165: the run page's Question card lists a choice question's choices, labels escaped, the one taken marked, for an operator alone", () => {
  const view = (role, question) => ({ page: "run", role, readOnly: false, query: { id: "gh-ask" }, env: {}, now: T0, pages: PAGES, data: { now: T0, run: { record: run("gh-ask", { question: { id: QID, generation: 2, role: "ask", mode: "fresh", cue: "decision" } }) }, question } });
  const answered = { ...questionViewOf(record({ cue: "decision", options: "choice", choiceKeys: ["fix", "review"], state: "answered", answer: { at: T0, actorKind: "forge", choice: "review", continuation: "gh-question-eeeeeeeeeeee-2" } })), target: "acme/web#1360", kind: "github" };
  const operator = String(runQuestion(view("operator", { question: { ...answered, choices: CHOICES } })));
  assert.match(operator, /The choices it offered/);
  assert.ok(operator.includes('<li><span class="code">fix</span> Fix &lt;it&gt; now</li>'), operator);
  assert.ok(operator.includes('<li><span class="code">review</span> Ask for a review, <b>chosen</b></li>'), operator);
  // A viewer's card says nothing of the choices, even from a load that holds the labels (one load can serve both roles).
  for (const question of [answered, { ...answered, choices: CHOICES }]) {
    const viewer = String(runQuestion(view("viewer", { question })));
    assert.doesNotMatch(viewer, /Awaiting decision/, "it was answered, so it awaits nothing (issue #1360)");
    for (const word of ["Fix &lt;it&gt; now", "Ask for a review", "choices it offered", ">fix<", ">review<"]) assert.ok(!viewer.includes(word), word);
  }
});

test("issue #1165: the fleet reader hands a choice question's keys to every view and its labels to an operator's reads alone", async () => {
  const logsDir = tempDir("pd-1165-fold-");
  const keys = { "run:question:open": { zset: [[QID, T0 - 20 * MIN]] }, [`run:question:q:${QID}`]: choiceRaw() };
  const fleet = createFleetReader({ valkeyUrl: "redis://unused", logsDir }, { countNeedsFn: countNeeds, makeQueueFn: () => ({ name: "pi-jobs", async isPaused() { return false; }, async getJobCounts() { return {}; }, async getWorkers() { return []; }, async getJobSchedulers() { return []; }, async getActive() { return []; }, async getFailed() { return []; }, async getJobs() { return []; }, async close() {} }), parseConnectionFn: () => ({}), redisFn: () => keyedRedis(keys), readLiveHostsFn: async () => ({ hosts: [] }), discoverHostQueuesFn: async () => ({ names: [], incomplete: null }), nowFn: () => T0, readOnly: true });
  try {
    const row = (await fleet.snapshot()).parked.find((p) => p.question?.id === QID);
    assert.deepEqual([row.question.options, row.question.choiceKeys], ["choice", ["fix", "review"]]);
    assert.equal(JSON.stringify(row).includes("Ask for a review"), false, "the snapshot holds no label");
    const plain = await fleet.question(QID);
    assert.deepEqual([plain.question.choiceKeys, plain.question.choices], [["fix", "review"], undefined]);
    assert.deepEqual((await fleet.question(QID, { withText: true })).question.choices, CHOICES, "an operator's load reads the labels");
    assert.deepEqual(await fleet.questionChoices([QID, "0".repeat(64), "not-an-id"]), { choices: { [QID]: CHOICES }, words: {} }, "a skill's question has no resident's words");
    assert.deepEqual(await fleet.questionChoices([]), { choices: {}, words: {} });
  } finally {
    await fleet.dispose();
  }
  const down = keyedRedis(keys);
  down.mget = async () => { throw new Error("ECONNREFUSED"); };
  const blind = createFleetReader({ valkeyUrl: "redis://unused", logsDir }, { countNeedsFn: countNeeds, makeQueueFn: () => ({ name: "pi-jobs", async close() {} }), parseConnectionFn: () => ({}), redisFn: () => down, readLiveHostsFn: async () => ({ hosts: [] }), discoverHostQueuesFn: async () => ({ names: [], incomplete: null }), nowFn: () => T0, readOnly: true });
  try {
    assert.deepEqual(await blind.questionChoices([QID]), { unreachable: true });
  } finally {
    await blind.dispose();
  }
});

test("issue #1165: an older console's read of a version 2 record skips it as newer, never failing the whole read", async () => {
  // A console of this release reads it; a record of a version above what it reads is skipped, and the rest still read.
  const other = "1".repeat(64);
  const redis = { async get() { return null; }, async zrevrange(k) { return k.endsWith("open:resident") ? [] : [QID, other]; }, async zcard(k) { return k.endsWith("open:resident") ? 0 : 2; }, async mget(...names) { return names.map((key) => (key.endsWith(QID) ? choiceRaw({ id: QID }) : JSON.stringify({ version: QUESTION_RECORD_VERSION + 1, id: other }))); } };
  const got = await readOpenQuestions({ redis });
  assert.equal(got.unreachable, null);
  assert.deepEqual(got.open.map((q) => [q.id, q.choiceKeys]), [[QID, ["fix", "review"]]]);
  assert.deepEqual(got.records.get(other), { newer: true, id: other });
});

// ---- issue #1166: a resident's question in the store's reads and the snapshot's rows ----

const RQID = "a".repeat(64);
const residentRaw = (over = {}) => ({ version: 2, id: RQID, state: "open", mode: "page", resident: "triage", key: "route", cue: "decision", options: "free-text", generation: 1, askCount: 1, askedRunId: "d".repeat(64), askedAt: T0 - 12 * MIN, expiresAt: T0 + 30 * 86_400_000, runs: [], text: "PRIVATE resident words", item: "github:acme/api#140", worker: "mini2", ...over });

test("issue #1166: a resident's open question is a row of its own on Home and in Tasks' Needs you, its resident named, with no target, run or project, and no words", async () => {
  // The resident's question in both indexes (issue #1166), the skill's in the shared one alone.
  const redis = { async get() { return null; }, async zrevrange(k) { return k.endsWith("open:resident") ? [RQID] : [RQID, QID]; }, async zcard(k) { return k.endsWith("open:resident") ? 1 : 2; }, async zmscore(_k, ...ids) { return ids.map(() => "1"); }, async mget(...keys) { return keys.map((k) => JSON.stringify(k.endsWith(RQID) ? residentRaw() : { version: 1, ...record(), key: "owner-decision", continueJobJson: "{}" })); } };
  const questions = await readOpenQuestions({ redis });
  assert.equal(questions.unreachable, null);
  assert.equal(JSON.stringify([...questions.records.values()]).includes("PRIVATE"), false, "no words leave the store read");
  const rows = readParkedRuns({ runs: [], now: T0, unansweredOnly: true, questions });
  const mine = rows.find((r) => r.resident === "triage");
  assert.deepEqual([mine.target, mine.kind, mine.jobId, mine.project, mine.answered, mine.parkedAt, mine.ageMs], [null, null, null, null, false, T0 - 12 * MIN, 12 * MIN]);
  assert.deepEqual([mine.question.id, mine.question.resident, mine.question.mode, mine.question.cueWords, mine.question.runs], [RQID, "triage", "page", "Awaiting decision", []]);
  assert.equal(rows.length, 2, "beside the skill's question");
  assert.equal(JSON.stringify(rows).includes("acme/api#140"), false, "its item is the resident's words too");
  assert.equal(questionViewOf({ ...residentRaw(), choiceKeys: undefined }).resident, "triage");
  const needs = String(homeYou({ role: "viewer", now: T0, pages: PAGES, data: { snapshot: { parked: rows, failed: { rows: [], more: 0 }, doctor: { hosts: [] }, hostBudgets: [], queue: {}, residents: { state: "none", rows: [] } } } }));
  assert.match(needs, /<a class="ny__ref" title="triage" href="\/automation\/residents\/triage">triage<\/a><span class="ny__kind">Always on asks<\/span>/, "its reference leads to its page");
  assert.ok(!needs.includes("ny__acts"), "a viewer's request item has no control (the card's viewer row)");
  assert.ok(!needs.includes("Awaiting decision"), "a viewer reads its kind, never its cue's words");
});

test("issue #1166: the fleet reader reads a resident's question by id with no item, and its words for an operator's Parked card alone", async () => {
  const logsDir = tempDir("pd-1166-fold-");
  const keys = { "run:question:open": { zset: [[RQID, T0 - 12 * MIN]] }, [`run:question:q:${RQID}`]: JSON.stringify(residentRaw()) };
  const fleet = createFleetReader({ valkeyUrl: "redis://unused", logsDir }, { countNeedsFn: countNeeds, makeQueueFn: () => ({ name: "pi-jobs", async isPaused() { return false; }, async getJobCounts() { return {}; }, async getWorkers() { return []; }, async getJobSchedulers() { return []; }, async getActive() { return []; }, async getFailed() { return []; }, async getJobs() { return []; }, async close() {} }), parseConnectionFn: () => ({}), redisFn: () => keyedRedis(keys), readLiveHostsFn: async () => ({ hosts: [] }), discoverHostQueuesFn: async () => ({ names: [], incomplete: null }), nowFn: () => T0, readOnly: true });
  try {
    const row = (await fleet.snapshot()).parked.find((p) => p.question?.id === RQID);
    assert.equal(row.resident, "triage");
    assert.equal(JSON.stringify(row).includes("PRIVATE"), false);
    const read = await fleet.question(RQID);
    assert.deepEqual([read.question.kind, read.question.target, read.question.flow, read.question.resident], [null, null, null, "triage"]);
    assert.deepEqual(await fleet.questionChoices([RQID]), { choices: {}, words: { [RQID]: { text: "PRIVATE resident words", item: "github:acme/api#140" } } });
  } finally {
    await fleet.dispose();
  }
});

// Issue #1175: the fleet reader keeps its read of the question store for DOLLAR_RECORDS_TTL_MS. An answer this console
// wrote drops it (`forgetQuestions`, called by the confirm), so the next snapshot counts the question as its record now
// stands; and a read begun before the answer, handed back after it, is never kept for the next one.
test("issue #1175: forgetQuestions drops the fleet reader's question read, and a read begun before it is never kept", async () => {
  const logsDir = tempDir("pd-1175-fold-");
  const keys = { "run:question:open": { zset: [[RQID, T0 - 12 * MIN]] }, [`run:question:q:${RQID}`]: JSON.stringify(residentRaw()) };
  const base = keyedRedis(keys);
  // Holds the question records' read, once armed, until released: `reached` says it has read them.
  let held = null;
  const redis = { ...base, async mget(...names) { const got = await base.mget(...names); if (held && names.includes(`run:question:q:${RQID}`)) { held.reached(); await held.released; } return got; } };
  const fleet = createFleetReader({ valkeyUrl: "redis://unused", logsDir }, { countNeedsFn: countNeeds, makeQueueFn: () => ({ name: "pi-jobs", async isPaused() { return false; }, async getJobCounts() { return {}; }, async getWorkers() { return []; }, async getJobSchedulers() { return []; }, async getActive() { return []; }, async getFailed() { return []; }, async getJobs() { return []; }, async close() {} }), parseConnectionFn: () => ({}), redisFn: () => redis, readLiveHostsFn: async () => ({ hosts: [] }), discoverHostQueuesFn: async () => ({ names: [], incomplete: null }), nowFn: () => T0, readOnly: true });
  const asks = async () => residentAsks(await fleet.snapshot()).counts.get("triage") ?? 0;
  const answer = () => { keys[`run:question:q:${RQID}`] = JSON.stringify(residentRaw({ state: "answered", answeredAt: T0, answer: { text: "yes" } })); keys["run:question:open"] = { zset: [] }; };
  try {
    assert.equal(await asks(), 1, "the question is asked");
    answer();
    assert.equal(await asks(), 1, "the read is kept: the same instant reads it again");
    fleet.forgetQuestions();
    assert.equal(await asks(), 0, "once dropped, the next snapshot reads the record as it now stands");
    // A read in flight across the drop: it read the open question, the answer lands and drops the reads, then it returns.
    keys["run:question:open"] = { zset: [[RQID, T0 - 12 * MIN]] };
    keys[`run:question:q:${RQID}`] = JSON.stringify(residentRaw());
    fleet.forgetQuestions();
    let release;
    let reached;
    const readIt = new Promise((r) => { reached = r; });
    held = { reached, released: new Promise((r) => { release = r; }) };
    const inFlight = fleet.snapshot();
    await readIt;
    held = null;
    answer();
    fleet.forgetQuestions();
    release();
    assert.equal(residentAsks(await inFlight).counts.get("triage"), 1, "the read in flight answers what it read");
    assert.equal(await asks(), 0, "and is not kept: the next snapshot reads the answer");
  } finally {
    await fleet.dispose();
  }
});

// Issue #1175: a skill's question asked without a saved conversation stays open until the worker takes the queued
// answer, seconds after the confirm. For DOLLAR_RECORDS_TTL_MS after an answer this console wrote, a read of the store is
// kept QUESTION_READ_AFTER_WRITE_MS, so the record moving shows within about a second; after that window, 15 s again.
test("issue #1175: after forgetQuestions a question read is kept a second for 15 s, so an answer the worker takes later shows within about a second", async () => {
  const logsDir = tempDir("pd-1175-quick-");
  const keys = { "run:question:open": { zset: [[RQID, T0 - 12 * MIN]] }, [`run:question:q:${RQID}`]: JSON.stringify(residentRaw()) };
  let at = T0;
  const fleet = createFleetReader({ valkeyUrl: "redis://unused", logsDir }, { countNeedsFn: countNeeds, makeQueueFn: () => ({ name: "pi-jobs", async isPaused() { return false; }, async getJobCounts() { return {}; }, async getWorkers() { return []; }, async getJobSchedulers() { return []; }, async getActive() { return []; }, async getFailed() { return []; }, async getJobs() { return []; }, async close() {} }), parseConnectionFn: () => ({}), redisFn: () => keyedRedis(keys), readLiveHostsFn: async () => ({ hosts: [] }), discoverHostQueuesFn: async () => ({ names: [], incomplete: null }), nowFn: () => at, readOnly: true });
  const asks = async () => residentAsks(await fleet.snapshot()).counts.get("triage") ?? 0;
  const taken = () => { keys[`run:question:q:${RQID}`] = JSON.stringify(residentRaw({ state: "answered", answeredAt: at, answer: { text: "yes" } })); keys["run:question:open"] = { zset: [] }; };
  const reopen = () => { keys["run:question:open"] = { zset: [[RQID, T0 - 12 * MIN]] }; keys[`run:question:q:${RQID}`] = JSON.stringify(residentRaw()); };
  try {
    assert.equal(await asks(), 1);
    fleet.forgetQuestions();
    assert.equal(await asks(), 1, "the confirm's redraw: still open, the worker has not taken it yet");
    taken();
    at += QUESTION_READ_AFTER_WRITE_MS - 1;
    assert.equal(await asks(), 1, "kept for a second");
    at += 1;
    assert.equal(await asks(), 0, "a second later it is read again and shows taken");
    // Past the window, a read is kept DOLLAR_RECORDS_TTL_MS again.
    reopen();
    at = T0 + DOLLAR_RECORDS_TTL_MS + 1;
    assert.equal(await asks(), 1);
    taken();
    at += QUESTION_READ_AFTER_WRITE_MS;
    assert.equal(await asks(), 1, "outside the window the read is kept its whole TTL");
  } finally {
    await fleet.dispose();
  }
});

test("issue #1166: the console reads the skills' open questions and the residents' each to their own bound, so a full page of a resident's never hides a skill's, nor the other way, and the rest are counted", async () => {
  const raw = (id, over = {}) => JSON.stringify({ version: 1, id, state: "open", mode: "fresh", kind: "github", repo: "acme/web", target: { type: "pull_request", number: 1360 }, flow: "review", key: "owner-decision", cue: "owner-decision", options: "approve-decline", generation: 1, askCount: 1, askedRunId: "gh-ask", askedAt: T0, expiresAt: T0 + 1, runs: ["gh-ask"], ...over });
  const page = (id) => JSON.stringify({ version: 2, id, state: "open", mode: "page", resident: "planner", key: "k", cue: "input", options: "free-text", generation: 1, askCount: 1, askedRunId: "d".repeat(64), askedAt: T0 + 1, expiresAt: T0 + 2, runs: [], text: "?" });
  const id = (c, i) => `${c}${i.toString(16).padStart(63, "0")}`;
  // 60 residents' questions, newer than the 3 skills': in one shared read of 50 they would hide every skill's.
  const residents = Array.from({ length: 60 }, (_, i) => id("e", i));
  const skills = Array.from({ length: 3 }, (_, i) => id("a", i));
  const all = [...residents, ...skills];
  const redis = { async get() { return null; }, async zrevrange(k, start, stop) { return (k.endsWith("open:resident") ? residents : all).slice(start, stop + 1); }, async zcard(k) { return (k.endsWith("open:resident") ? residents : all).length; }, async zmscore(_k, ...wanted) { return wanted.map((id) => (all.includes(id) ? "1" : null)); }, async mget(...keys) { return keys.map((k) => (residents.includes(k.slice(-64)) ? page(k.slice(-64)) : raw(k.slice(-64)))); } };
  const got = await readOpenQuestions({ redis, limit: 50, residentLimit: 50 });
  assert.equal(got.open.filter((q) => q.mode !== "page").length, 3, "every skill's question is read");
  assert.equal(got.open.filter((q) => q.mode === "page").length, 50, "the residents' to their own bound");
  assert.equal(got.more, 10, "the residents' the bound left out, counted");
  assert.ok(RESIDENT_PAGE_QUESTIONS_MAX <= OPEN_RESIDENT_QUESTIONS_MAX, "one resident at its cap always fits the residents' bound");
});
