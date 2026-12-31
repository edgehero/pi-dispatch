import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { answerResidentQuestion, enqueueQuestionAnswer, planQuestionAnswer, planQuestionWithdraw, QUESTION_UNREAD, withdrawQuestion } from "../src/job-actions.mjs";
import { createFleetReader } from "../src/read-model.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

/**
 * Issue #917: the console's plans for a question a skill asked. An answer names the record and the generation the page
 * drew; every refusal is said before anything is queued; the job it plans is the answer job the worker binds before
 * any spend, queued on the shared queue, with the asking trigger's cap as its reserve. A withdraw is the operator's,
 * kept on the record as a digest of the token's name.
 */

const T0 = Date.UTC(2026, 10, 29, 12, 0, 0);
const QID = "c".repeat(64);
const record = (over = {}) => ({ version: 1, id: QID, state: "open", mode: "fresh", kind: "github", repo: "acme/web", target: { type: "pull_request", number: 1360 }, flow: "review", key: "owner-decision", cue: "owner-decision", options: "approve-decline", generation: 2, askCount: 2, askedRunId: "gh-ask", askedAt: T0, expiresAt: T0 + 1, runs: ["gh-ask"], text: "PRIVATE question", continueJobJson: JSON.stringify({ kind: "github", provider: "openai", model: "gpt-test", maxCostUsd: "1.50" }), ...over });
/** The record, on a task no approval holds (issue #1571). */
const reading = (raw) => () => ({ on() {}, disconnect() {}, async get(key) { return String(key).startsWith("run:approval:") ? null : raw; }, async eval() { throw new Error("no write"); } });
const plan = (raw, over = {}) => planQuestionAnswer({ url: "redis://unused", id: QID, generation: 2, by: "ops", redisFn: reading(raw), random: () => Buffer.alloc(8, 1), now: () => T0, ...over });

test("an approve-decline question plans the answer job from its record: the decision as the comment, the record named, the shared queue, no text of the question", async () => {
  const got = await plan(JSON.stringify(record()), { decision: "decline", text: "  split the change  " });
  assert.equal(got.refusal, undefined, got.refusal);
  const p = got.plan;
  assert.deepEqual([p.kind, p.id, p.generation, p.forge, p.queue, p.target, p.askedRunId, p.cue, p.options], ["question-answer", QID, 2, "github", "pi-jobs", "acme/web#1360", "gh-ask", "owner-decision", "approve-decline"]);
  assert.deepEqual(p.job.questionAnswer, { id: QID, generation: 2 });
  assert.equal(p.job.trigger.comment.body, "/decline split the change");
  assert.deepEqual(p.job.console, { by: "ops" });
  assert.match(p.job.trigger.deliveryId, /^console-[a-f0-9]{16}$/);
  assert.equal(JSON.stringify(p).includes("PRIVATE"), false, "the question's text is never in a plan");
  assert.equal((await plan(JSON.stringify(record()), { decision: "approve" })).plan.job.trigger.comment.body, "/approve");
});

test("issue #1568: beside the plan, never in it, stands what the answer settles, for a project to keep: a choice, words or a set's answers, nothing for a question back, and null for a decision", async () => {
  const over = { target: { type: "issue", number: 1360 }, key: "limit", text: "Per key or per account?" };
  const of = async (more, answer) => { const got = await plan(JSON.stringify(record({ ...over, ...more })), answer); assert.equal(JSON.stringify(got.plan).includes("settles"), false); return got.settles; };
  const words = await of({ options: "free-text" }, { text: "Per key" });
  assert.deepEqual(words, { kind: "github", repo: "acme/web", item: "github:acme/web#1360", run: "gh-ask", entries: [{ id: `${QID.slice(0, 16)}-2`, flow: "review", key: "limit", question: "Per key or per account?", answer: "Per key", at: T0, by: "operator" }] });
  const choices = { version: 2, options: "choice", choices: [{ key: "per-key", label: "Per API key" }, { key: "both", label: "Both" }] };
  assert.equal((await of(choices, { decision: "choice", choice: "per-key" })).entries[0].answer, "Per API key (per-key)");
  assert.equal((await of(choices, { text: "Neither of them" })).entries[0].answer, "Neither of them");
  assert.deepEqual((await of({ options: "free-text" }, { text: "What is a key here?" })).entries, []);
  assert.equal(await of({}, { decision: "approve" }), null);
});

test("every refusal is said before anything is queued: a stale generation, a closed question, the wrong kind of answer, an unreadable store", async () => {
  const says = async (raw, over) => (await plan(raw, over)).refusal;
  assert.match(await says(JSON.stringify(record()), { generation: 1, decision: "approve" }), /asked again since the page was drawn/);
  assert.match(await says(JSON.stringify(record({ state: "answered" })), { decision: "approve" }), /no longer open \(answered\)/);
  assert.match(await says(JSON.stringify(record({ mode: "resume" })), { decision: "approve" }), /answer its parked run instead/);
  assert.match(await says(JSON.stringify(record()), { text: "yes" }), /takes a decision/);
  assert.match(await says(JSON.stringify(record({ options: "free-text" })), { decision: "approve" }), /takes a written answer/);
  assert.match(await says(JSON.stringify(record({ options: "free-text" })), { text: "" }), /./, "an empty answer");
  assert.match(await says(null, { decision: "approve" }), /record is gone/);
  assert.equal(await says(JSON.stringify({ version: 3, id: QID }), { decision: "approve" }), QUESTION_UNREAD, "a newer release's record");
  assert.equal(await says(JSON.stringify(record()), { decision: "maybe" }), "a decision is approve, decline or choice; nothing was queued");
  assert.match(await says(JSON.stringify(record()), { by: "panel", decision: "approve" }), /other than the panel's/);
  assert.match(await says(JSON.stringify(record()), { id: "x", decision: "approve" }), /record's id and the generation/);
  const down = await planQuestionAnswer({ url: "redis://unused", id: QID, generation: 2, by: "ops", decision: "approve", redisFn: () => ({ on() {}, disconnect() {}, async get() { throw new Error("ECONNREFUSED"); } }), now: () => T0 });
  assert.equal(down.refusal, QUESTION_UNREAD);
});

test("a withdraw plan names an open question of the generation the page drew, and refuses anything else", async () => {
  const withdraw = (raw, generation = 2) => planQuestionWithdraw({ url: "redis://unused", id: QID, generation, redisFn: reading(raw), now: () => T0 });
  assert.deepEqual((await withdraw(JSON.stringify(record()))).plan, { kind: "question-withdraw", id: QID, generation: 2, forge: "github", target: "acme/web#1360", askedRunId: "gh-ask", cue: "owner-decision", open: true });
  assert.match((await withdraw(JSON.stringify(record()), 1)).refusal, /asked again since the page was drawn/);
  assert.match((await withdraw(JSON.stringify(record({ state: "withdrawn" })))).refusal, /no longer open \(withdrawn\)/);
  // Answered and not yet claimed: withdrawing it is how an operator stops its new run (a cancel is queued again).
  const answered = record({ state: "answered", answer: { decisionId: "gh-c-1", actor: { kind: "forge", id: "h" }, text: "/approve", at: T0, continuation: "gh-question-cccccccccccc-2" } });
  assert.deepEqual((await withdraw(JSON.stringify(answered))).plan, { kind: "question-withdraw", id: QID, generation: 2, forge: "github", target: "acme/web#1360", askedRunId: "gh-ask", cue: "owner-decision", answered: true });
  assert.match((await withdraw(JSON.stringify({ ...answered, state: "claimed" }))).refusal, /already started its new run/, "a claimed one ran");
  assert.match((await withdraw(null)).refusal, /record is gone/);
  assert.deepEqual(await withdrawQuestion({ kind: "other" }, { url: "redis://unused", by: "ops" }), { refusal: "not a question-withdraw plan" });
});

const url = process.env.VALKEY_TEST_URL;
const skip = url ? false : "VALKEY_TEST_URL not set; the withdraw is a script on the record";
test("the operator's withdraw ends an open question on the store, keeping the token name as a digest, and a moved record refuses", { skip }, async () => {
  const { makeRedisClient } = await import("@edgehero/pi-dispatch/connection");
  const { makeQuestionStore, questionId, questionKeys } = await import("@edgehero/pi-dispatch/question-record");
  const redis = makeRedisClient(url);
  redis.on("error", () => {});
  const repo = `acme/withdraw-${randomBytes(6).toString("hex")}`;
  const store = makeQuestionStore({ redis, now: () => T0 });
  try {
    const opened = await store.publish({ kind: "github", repo, target: { type: "issue", number: 7 }, flow: "review", key: "owner-decision", cue: "owner-decision", options: "approve-decline", mode: "fresh", runId: "gh-ask", at: T0, text: "Q?", continueJob: { kind: "github" } });
    assert.ok(opened.ok, JSON.stringify(opened));
    const id = opened.record.id;
    const done = await withdrawQuestion({ kind: "question-withdraw", id, generation: 1 }, { url, by: "ops", now: () => T0 + 1 });
    assert.deepEqual(done, { ok: true });
    const after = (await store.read(id)).record;
    assert.equal(after.state, "withdrawn");
    assert.equal(after.closed.cause, "operator");
    assert.match(after.closed.by, /^[a-f0-9]{64}$/, "a digest of the token's name, never the name");
    assert.equal(JSON.stringify(after).includes("\"ops\""), false);
    assert.deepEqual(await withdrawQuestion({ kind: "question-withdraw", id, generation: 1 }, { url, by: "ops", now: () => T0 + 2 }), { ok: true }, "the same operator's withdraw again is the same withdraw");
    assert.match((await withdrawQuestion({ kind: "question-withdraw", id, generation: 1 }, { url, by: "ada", now: () => T0 + 3 })).invalid, /changed since the preview/);

    // Issue #1357: answered, taken, and its run gone without a record (a cancel whose end Valkey did not answer).
    const run = `gh-lost-${randomBytes(6).toString("hex")}`;
    const asked = async () => { const r = await store.publish({ kind: "github", repo, target: { type: "issue", number: 7 }, flow: "review", key: "owner-decision", cue: "owner-decision", options: "approve-decline", mode: "fresh", runId: "gh-ask-2", at: T0, text: "Q?", continueJob: { kind: "github" } }); assert.ok(r.ok, JSON.stringify(r)); return r.record.generation; };
    const generation = await asked();
    // Issue #1736: a reply that came in after the preview stands. What was planned on an open question withdraws only an open one.
    const seenOpen = (await planQuestionWithdraw({ url, id, generation, now: () => T0 + 9 })).plan;
    assert.equal((await store.answer({ id, generation, decisionId: "gh-c-2", actor: { kind: "operator", id: "h" }, decision: "approved", text: "/approve", continuation: run })).ok, true);
    assert.match((await withdrawQuestion(seenOpen, { url, by: "ops", now: () => T0 + 10 })).invalid, /changed since the preview \(answered/);
    assert.equal((await store.read(id)).record.state, "answered");
    assert.equal((await store.claim({ id, generation, jobId: run })).ok, true);
    const logsDir = tempDir("pd-1357-lost-");
    const planned = (over = {}) => planQuestionWithdraw({ url, id, generation, logsDir, now: () => T0 + 10, ...over });
    await redis.hset(`bull:pi-jobs:${run}`, "name", "github");
    assert.match((await planned()).refusal, /already started its new run/, "its job exists");
    const stale = await withdrawQuestion({ kind: "question-withdraw", id, generation, lost: run }, { url, by: "ops", now: () => T0 + 11 });
    assert.match(stale.invalid, /./, "judged again where it is ended");
    assert.equal((await store.read(id)).record.state, "claimed");
    await redis.del(`bull:pi-jobs:${run}`);
    // A run whose record is kept went on, and one whose record cannot be read is not called lost.
    writeFileSync(join(logsDir, `${run}.json`), JSON.stringify({ jobId: run, kind: "github", target: `${repo}#7`, outcome: "completed", startedAt: new Date(T0).toISOString(), endedAt: new Date(T0 + 5).toISOString() }));
    assert.match((await planned()).refusal, /already started its new run/, "it ran");
    rmSync(join(logsDir, `${run}.json`));
    mkdirSync(join(logsDir, `${run}.json`));
    assert.notEqual((await planned()).plan?.lost, run, "a record there that cannot be read");
    rmSync(join(logsDir, `${run}.json`), { recursive: true });
    assert.match((await planned({ now: () => T0 + 32 * 86_400_000 })).refusal, /already started its new run/, "past the days a job is kept, a job that is gone says nothing");
    // The run page's Question card, which offers it: an operator's read says so, and a page anyone polls does not ask.
    const fleet = createFleetReader({ valkeyUrl: url, logsDir, triggersPath: join(logsDir, "none.json") }, { nowFn: () => T0 + 10, readOnly: true });
    try {
      assert.deepEqual([(await fleet.question(id, { withText: true })).question.lost, (await fleet.question(id)).question.lost], [true, undefined]);
    } finally {
      await fleet.dispose();
    }
    const got = await planned();
    assert.deepEqual([got.plan?.lost, got.plan?.kind, got.plan?.generation], [run, "question-withdraw", generation], JSON.stringify(got));
    assert.deepEqual(await withdrawQuestion(got.plan, { url, by: "ops", now: () => T0 + 12 }), { ok: true });
    assert.deepEqual([(await store.read(id)).record.state, (await store.read(id)).record.closed.cause], ["withdrawn", "operator"]);
    assert.equal(await asked(), generation + 1, "and its flow can ask again");
  } finally {
    // By name, never by matching the stored JSON (its codec writes `/` as `\/`): this record's key, its item set and
    // its entries in the deployment prefix's indexes.
    const keys = questionKeys();
    const id = questionId({ kind: "github", repo, target: { type: "issue", number: 7 }, flow: "review", key: "owner-decision" });
    await redis.del(keys.record(id), keys.item({ kind: "github", repo, target: { type: "issue", number: 7 } }));
    for (const index of [keys.open, keys.due, keys.check]) await redis.zrem(index, id);
    await redis.quit();
  }
});

test("a parked run is answered by its record first: answered, or its chain asked again, refuses before any later-run rule or queue read", async () => {
  const { planParkedAnswer } = await import("../src/job-actions.mjs");
  const { writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tempDir } = await import("./helpers/temp-dir.mjs");
  const logsDir = tempDir("pd-917-parked-");
  const triggersPath = join(logsDir, "triggers.json");
  writeFileSync(triggersPath, JSON.stringify({ triggers: [] }));
  const iso = (ms) => new Date(ms).toISOString();
  writeFileSync(join(logsDir, "gh-A.json"), JSON.stringify({ v: 1, jobId: "gh-A", kind: "github", target: "acme/web#1360", flow: "review", outcome: "completed", reason: "awaiting-input", startedAt: iso(T0 - 120_000), endedAt: iso(T0 - 60_000), question: { id: QID, generation: 1, role: "ask", mode: "resume", cue: "input" } }));
  const resume = (over) => JSON.stringify(record({ mode: "resume", cue: "input", options: "free-text", generation: 1, askCount: 1, askedRunId: "gh-A", sessionKey: "s", host: "h", continueJobJson: undefined, ...over }));
  const plan = (raw) => planParkedAnswer({ url: "redis://unused", logsDir, jobId: "gh-A", text: "use the staging bucket", by: "ops", triggersPath, runsFn: async () => [], redisFn: () => ({ on() {}, disconnect() {}, async get(key) { return key.endsWith(`q:${QID}`) ? raw : null; }, async hgetall() { return {}; }, async smembers() { return []; } }), queueFn: () => { throw new Error("no queue is read for an answered park"); }, now: () => T0 });
  assert.match((await plan(resume({ state: "claimed", answer: { decisionId: "gh-B", actor: { kind: "resume", id: "resume" }, text: "", at: T0, continuation: "gh-B" } }))).refusal, /already answered or its question closed \(claimed\)/, "no later run is known, the record says");
  assert.match((await plan(resume({ generation: 2, askedRunId: "gh-B", runs: ["gh-B", "gh-A"] }))).refusal, /gh-B continued it and asked again/);
  // Issue #1470: nor is an open To do, whatever a page, the panel or a chat sends as its answer.
  assert.match((await plan(resume({ version: 3, cue: "action", options: "todo", todo: { steps: ["Buy them"] }, continueJobJson: "{}" }))).refusal, /^this is a To do, which a person reports rather than answers/);
});

// ---- issue #1166: a resident's question, answered on its record, queuing nothing ----

const RID = "e".repeat(64);
const residentRecord = (over = {}) => ({ version: 2, id: RID, state: "open", mode: "page", resident: "triage", key: "route", cue: "owner-decision", options: "approve-decline", generation: 3, askCount: 1, askedRunId: "d".repeat(64), askedAt: T0, expiresAt: T0 + 1, runs: [], text: "PRIVATE question", item: "github:acme/api#140", worker: "mini2", ...over });
const residentPlan = (raw, over = {}) => planQuestionAnswer({ url: "redis://unused", id: RID, generation: 3, by: "ops", redisFn: reading(raw), random: () => Buffer.alloc(8, 2), now: () => T0, ...over });

test("a resident's question plans an answer that queues no job and holds no reserve: free, named by its record and generation, its answer by its options", async () => {
  const text = `${"One long request. ".repeat(25)}Do you approve this revision?`;
  const got = await residentPlan(JSON.stringify(residentRecord({ text })), { decision: "approve" });
  assert.deepEqual([got.ask, got.item], [text, "github:acme/api#140"]);
  assert.equal(JSON.stringify(got.plan).includes("One long request"), false);
  assert.deepEqual(Object.keys(await residentPlan(JSON.stringify(residentRecord({ text })), { decision: "approve", generation: 1 })), ["refusal"]);
  const declined = (await residentPlan(JSON.stringify(residentRecord()), { decision: "decline", text: "  not before the release  " })).plan;
  assert.deepEqual(declined, { kind: "question-answer", resident: "triage", id: RID, generation: 3, decisionId: `console-${"02".repeat(8)}`, cue: "owner-decision", options: "approve-decline", decision: "declined", text: "not before the release", by: "ops", target: null, free: true });
  assert.equal(declined.job, undefined, "no job");
  assert.equal(declined.reserve, undefined, "nothing reserved");
  assert.equal(JSON.stringify(declined).includes("PRIVATE"), false, "the question's words are never in a plan");
  assert.equal((await residentPlan(JSON.stringify(residentRecord()), { decision: "approve", text: "ignored" })).plan.text, "");
  const chosen = (await residentPlan(JSON.stringify(residentRecord({ options: "choice", choices: [{ key: "fix", label: "Queue a fix" }, { key: "skip", label: "Leave it" }] })), { decision: "choice", choice: "skip" })).plan;
  assert.deepEqual([chosen.choice, chosen.decision, chosen.text], [{ key: "skip", label: "Leave it" }, null, ""]);
  assert.equal((await residentPlan(JSON.stringify(residentRecord({ options: "free-text" })), { text: "  Because.\r\n" })).plan.text, "  Because.\n");
  const says = async (raw, over) => (await residentPlan(raw, over)).refusal;
  assert.match(await says(JSON.stringify(residentRecord()), { generation: 2, decision: "approve" }), /asked again since the page was drawn/);
  assert.match(await says(JSON.stringify(residentRecord({ state: "answered" })), { decision: "approve" }), /answered already; nothing was sent/);
  assert.match(await says(JSON.stringify(residentRecord({ state: "withdrawn" })), { decision: "approve" }), /no longer open \(withdrawn\); nothing was sent/);
  assert.match(await says(JSON.stringify(residentRecord()), { text: "yes" }), /takes a decision/);
  assert.match(await says(JSON.stringify(residentRecord({ options: "free-text" })), { text: " " }), /empty.*nothing was sent/);
  assert.match(await says(JSON.stringify(residentRecord({ options: "free-text" })), { decision: "approve" }), /takes a written answer/);
  assert.match((await planQuestionAnswer({ url: "redis://unused", id: RID, generation: 3, by: "panel", redisFn: reading(JSON.stringify(residentRecord())), decision: "approve" })).refusal, /other than the panel's/, "only a console token's name answers it");
});

test("a resident's answer is written to its record by the console token's name, as an operator, and queues nothing; one answered elsewhere since, or a store that did not answer, says so", async () => {
  const p = (await residentPlan(JSON.stringify(residentRecord({ options: "choice", choices: [{ key: "fix", label: "Queue a fix" }, { key: "skip", label: "Leave it" }] })), { decision: "choice", choice: "fix" })).plan;
  const sent = [];
  const answered = residentRecord({ options: "choice", choices: [{ key: "fix", label: "Queue a fix" }, { key: "skip", label: "Leave it" }], state: "answered", answer: { decisionId: p.decisionId, actor: { kind: "operator", id: "h" }, by: "ops", choice: "fix", at: T0, claimBy: T0 + 1, text: "" } });
  const client = (reply) => () => ({ on() {}, disconnect() {}, async get() { return JSON.stringify(residentRecord({ options: "choice", choices: answered.choices })); }, async eval(...args) { sent.push(args); return reply; } });
  const queued = [];
  const got = await enqueueQuestionAnswer(p, { url: "redis://unused", redisFn: client(["ok", JSON.stringify(answered)]), queueFn: () => { queued.push("queue"); throw new Error("no queue for a resident's answer"); }, now: () => T0 });
  assert.deepEqual(got, { ok: true, jobIds: [] });
  assert.deepEqual(queued, [], "no queue is even opened");
  // The store's script call: the script, a resident's eight keys (issue #1166: its record, its subject set, the open, due
  // and check indexes, its own key where no lease is handed, its resident's hash and the residents' open index), then
  // the operation, the time and the payload.
  assert.equal(sent[0][1], 8);
  const payload = JSON.parse(sent[0][12]);
  assert.equal(sent[0][10], "answer");
  assert.deepEqual([payload.generation, payload.decisionId, payload.actor.kind, payload.by, payload.choice, payload.decision, payload.continuation], [3, p.decisionId, "operator", "ops", "fix", "", undefined]);
  assert.match(payload.actor.id, /^[a-f0-9]{64}$/, "the actor is the name's digest, the name itself kept for an operator's read");
  assert.match((await answerResidentQuestion(p, { url: "redis://unused", redisFn: client(["refused", "question-already-answered"]), now: () => T0 })).invalid, /answered already/);
  assert.match((await answerResidentQuestion(p, { url: "redis://unused", redisFn: client(["refused", "question-stale"]), now: () => T0 })).invalid, /changed since the preview/);
  assert.match((await answerResidentQuestion(p, { url: "redis://unused", redisFn: () => ({ on() {}, disconnect() {}, async get() { throw Object.assign(new Error("down"), { code: "ECONNREFUSED" }); } }), now: () => T0 })).unreachable, /did not answer/);
});

test("a resident's question is never withdrawn by an operator: it goes when it leaves its page", async () => {
  const got = await planQuestionWithdraw({ url: "redis://unused", id: RID, generation: 3, redisFn: reading(JSON.stringify(residentRecord())), now: () => T0 });
  assert.equal(got.refusal, "a resident's question goes when the resident takes it off its page, or when its entry stops asking or goes; pausing the resident leaves it open, so answer it instead. Nothing was changed");
});

test("a write Valkey refused, or one that never reached a socket, changed nothing; one that did and was not answered may have (#1608)", async () => {
  const p = (await residentPlan(JSON.stringify(residentRecord()), { decision: "approve" })).plan;
  const failing = (error) => () => ({ on() {}, disconnect() {}, async get() { return JSON.stringify(residentRecord()); }, async eval() { throw error; } });
  const answer = (error) => answerResidentQuestion(p, { url: "redis://unused", redisFn: failing(error), now: () => T0 });
  const nothing = { unreachable: "Valkey did not answer; nothing was changed" };
  assert.deepEqual(await answer(Object.assign(new Error("READONLY You can't write against a read only replica."), { name: "ReplyError" })), nothing);
  assert.deepEqual(await answer(new Error("Stream isn't writeable and enableOfflineQueue options is false")), nothing);
  const lost = await answer(Object.assign(new Error("Command timed out"), { code: "ETIMEDOUT", valkeyMayStillRun: true }));
  assert.deepEqual([lost.partial, /may or may not have been taken/.test(lost.invalid)], [true, true]);
});
