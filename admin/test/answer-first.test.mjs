import assert from "node:assert/strict";
import { test } from "node:test";
import { answerFirstText, approvalFirstOf } from "@edgehero/pi-dispatch/approval-first";
import { approvalChangeJobId } from "@edgehero/pi-dispatch/approval-state";
import { makeQuestionPauseStore } from "@edgehero/pi-dispatch/question-pause";
import { makeQuestionStore } from "@edgehero/pi-dispatch/question-record";
import { WORKFLOW } from "../../worker/test/helpers/protected-site.mjs";
import { protectedWorld } from "../../worker/test/helpers/protected-world.mjs";
import { needGroupOf, requestKindOf } from "../src/console/needs-you.mjs";
import { answerTargetForChat } from "../src/chat-reads.mjs";
import { planQuestionAnswer, planTodoReport } from "../src/job-actions.mjs";
import { createFleetReader } from "../src/read-model.mjs";
import { quietQueue } from "./helpers/fleet-reader-fakes.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

/**
 * Issue #1571: a question beside an approval on one item, whose answer starts a run. The console says what comes first before anybody
 * types: both planners refuse, and the reader hands every page the same standing. Driven against the suite's Valkey, with the
 * worker's own store, ledger and git behind the change, in database 6, which no test empties: these questions are on the list every reader reads.
 */
const url = process.env.VALKEY_TEST_URL ? (() => { const u = new URL(process.env.VALKEY_TEST_URL); u.pathname = "/6"; return u.toString(); })() : null;
const skip = url ? false : "VALKEY_TEST_URL not set; the standing is read off the real records";
const YML = ".github/workflows/test.yml";
const RUN = { kind: "github", resume: true, awaitInput: true, gates: ["protected-change"] };
let redis;
test.before(async () => {
  if (skip) return;
  const { makeRedisClient } = await import("@edgehero/pi-dispatch/connection");
  redis = makeRedisClient(url);
  redis.on("error", () => {});
});
test.after(async () => { await redis?.quit(); });

const withWorld = (use) => async () => {
  const p = await protectedWorld(redis);
  const questions = makeQuestionStore({ redis });
  const opened = [];
  const ask = async (over) => {
    const got = await questions.publish({ kind: "github", repo: p.repo, target: { type: "issue", number: 7 }, flow: "review", mode: "fresh", runId: `gh-asks-${p.repo.slice(6)}`, at: p.clock.at - 60_000, continueJob: RUN, key: "way", cue: "decision", options: "free-text", text: "Left or right?", ...over });
    assert.ok(got.record, JSON.stringify(got));
    opened.push(got.record.id);
    return got.record;
  };
  const now = () => p.clock.at;
  const fleet = createFleetReader({ valkeyUrl: url, logsDir: tempDir("pd-1571-first-"), triggersPath: null }, { makeQueueFn: quietQueue(), parseConnectionFn: () => ({}), redisFn: () => redis, discoverHostQueuesFn: async () => ({ names: [] }), nowFn: now });
  const answer = (r, over = {}) => planQuestionAnswer({ url, id: r.id, generation: r.generation, text: "go left", by: "ops", now, ...over });
  const report = (r) => planTodoReport({ url, id: r.id, generation: r.generation, outcome: "done", by: "ops", now });
  try {
    await use({ p, ask, fleet, answer, report, park: async () => (await p.park(p.site.patchOf({ [YML]: WORKFLOW.replace("npm test", "npm run all") }))).requestId });
  } finally {
    for (const id of opened) await questions.withdraw({ id, cause: "operator" });
    await p.close();
  }
};

test("an answer is refused before its preview in every state of the change, in words of that state, and a report the same", { skip }, withWorld(async ({ p, ask, fleet, answer, report, park }) => {
  const q = await ask();
  const todo = await ask({ key: "ups", cue: "action", options: "todo", text: "Buy two batteries?", todo: { steps: ["Buy them"] } });
  assert.equal((await answer(q)).refusal, undefined, "nothing else waits");
  assert.equal((await report(todo)).refusal, undefined);
  assert.equal(await fleet.answerFirst(q.id), null);
  /** What every place says of `q` and `todo` while the change stands at `state`. */
  const says = async (state) => {
    const first = { change: true, state };
    const text = answerFirstText(first);
    assert.deepEqual(await answer(q), { refusal: text }, state);
    assert.deepEqual(await report(todo), { refusal: answerFirstText(first, { report: true }) }, state);
    assert.deepEqual(await fleet.answerFirst(q.id), { refusal: text, first }, state);
    assert.deepEqual(await fleet.todoCheck(todo.id), { refusal: answerFirstText(first, { report: true }), first }, state);
    return text;
  };
  const said = [];
  const requestId = await park();
  said.push(await says("waits"));
  const job = approvalChangeJobId(await p.request(requestId));
  await p.approvals.approveChange({ requestId, actor: { kind: "operator", id: "a".repeat(64) }, judge: (_, is) => ({ ...is, step: "applying", by: "ops", approvedAt: p.clock.at }) });
  said.push(await says("approved"));
  await p.changes.carry(await p.request(requestId));
  said.push(await says("checks"));
  p.checks = { state: "passed", names: ["test"] };
  await p.runtime.sweep();
  await p.runtime.sweep();
  said.push(await says("queued"));
  await p.approvals.claim({ requestId, jobId: job });
  // On the host's own queue: other files delete every key of the shared one.
  const standing = `bull:pi-jobs@host-${p.repo.slice(6)}:${job}`;
  await redis.hset(standing, "name", "x");
  said.push(await says("working"));
  await redis.del(standing);
  said.push(await says("lost"));
  assert.equal(new Set(said).size, said.length, "each its own");
  await p.approvals.finish({ requestId, jobId: job });
  assert.equal((await answer(q)).refusal, undefined, "once that run has ended the same answer goes");
  assert.equal((await report(todo)).refusal, undefined);
}));

test("a change that was taken back holds an answer in its own words until pi went on without it", { skip }, withWorld(async ({ p, ask, answer, park }) => {
  const q = await ask();
  const requestId = await park();
  const { commit } = await p.approve(requestId);
  await p.changes.takeBack({ ...p.at, requestId, commit, by: "ops" });
  assert.deepEqual(await answer(q), { refusal: answerFirstText({ change: true, state: "taken-back" }) });
}));

test("a sandbox that waits paused takes its answer beside the change, and so does a run that asks no approval", { skip }, withWorld(async ({ p, ask, fleet, answer, park }) => {
  const q = await ask();
  const plain = await ask({ key: "plain", continueJob: { kind: "github" } });
  await park();
  assert.equal((await answer(plain)).refusal, undefined);
  assert.equal(await fleet.answerFirst(plain.id), null);
  const pauses = makeQuestionPauseStore({ redis, now: () => p.clock.at });
  await pauses.put(q.id, { generation: q.generation, state: "paused", runId: "gh-asks", since: p.clock.at, until: p.clock.at + 3_600_000 });
  assert.equal((await answer(q)).refusal, undefined);
  assert.equal(await fleet.answerFirst(q.id), null);
}));

test("an answer whose item could not be looked at is refused as unread", async () => {
  const id = "c".repeat(64);
  const raw = JSON.stringify({ version: 1, id, state: "open", mode: "fresh", kind: "github", repo: "acme/web", target: { type: "issue", number: 7 }, flow: "review", key: "way", cue: "decision", options: "free-text", generation: 1, askCount: 1, askedRunId: "gh-a", askedAt: 1, stateAt: 1, text: "Left?", continueJob: RUN, history: [], expiresAt: 9e12 });
  const down = () => ({ on() {}, disconnect() {}, async get(key) { if (key.endsWith(id)) return raw; throw new Error("ECONNREFUSED"); }, async eval() { throw new Error("ECONNREFUSED"); } });
  assert.match((await planQuestionAnswer({ url: "redis://unused", id, generation: 1, text: "left", by: "ops", redisFn: down, now: () => 2 })).refusal, /could not be read; try again\. Nothing was queued$/);
});

test("a request whose run is on no list says that a review asked it, by its skill, and another run's does not (#1884)", { skip }, withWorld(async ({ p, ask, fleet }) => {
  const [look, fix] = [await ask(), await ask({ key: "fix", flow: "fix", runId: `gh-fixes-${p.repo.slice(6)}` })];
  const rows = (await fleet.snapshot()).parked;
  assert.deepEqual([look, fix].map((q) => rows.find((r) => r.question?.id === q.id)?.review), [true, undefined]);
}));

test("the snapshot's rows carry what comes first for the question it holds and for no other, and the fleet's chat drafts none", { skip }, withWorld(async ({ p, ask, fleet, park }) => {
  const q = await ask();
  const plain = await ask({ key: "plain", continueJob: { kind: "github" } });
  const todo = await ask({ key: "ups", cue: "action", options: "todo", text: "Buy two batteries?", todo: { steps: ["Buy them"] } });
  const requestId = await park();
  const first = approvalFirstOf(await p.request(requestId));
  const read = async () => (await fleet.snapshot()).parked.filter((r) => r.target === `${p.repo}#7`);
  const rows = await read();
  const of = (id) => rows.find((r) => r.question?.id === id);
  assert.deepEqual([of(q.id)?.first, of(plain.id)?.first], [first, undefined], JSON.stringify(rows));
  assert.deepEqual(of(todo.id)?.first, first, "a report starts a run as an answer does");
  const kinds = (list) => list.map((r) => needGroupOf({ kind: requestKindOf(r), request: r })).sort();
  assert.deepEqual(kinds(rows), ["change", "decide", "decide", "do"], "the change is of its own kind (issue #1573), and a question it holds is still a person's to decide");
  const d = { pages: { loadPageData: async () => ({ snapshot: { parked: rows } }) }, pageDeps: {}, readOnly: () => false };
  const got = await answerTargetForChat({ questionId: q.id }, d, { role: "operator", person: "alice" });
  assert.equal(got.refusal, `this question cannot be answered yet, so no answer was drafted. ${answerFirstText(first)}`);
  const report = await answerTargetForChat({ questionId: todo.id }, d, { role: "operator", person: "alice" });
  assert.equal(report.refusal, `this To do cannot be reported yet, so nothing was drafted. ${answerFirstText(first, { report: true })}`);
  // Taken back: the list says it as the task's page does.
  const { commit } = await p.approve(requestId);
  await p.changes.takeBack({ ...p.at, requestId, commit, by: "ops" });
  p.clock.at += 60_000;
  assert.deepEqual((await read()).filter((r) => r.first !== undefined).map((r) => r.first.state), ["taken-back", "taken-back"]);
}));
