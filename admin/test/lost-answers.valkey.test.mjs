// Issue #1614 against a LIVE Valkey (VALKEY_TEST_URL, required in CI) that stops answering, as `kill -STOP` leaves it: the console's
// writes that go through a store which answers `{ error }`, or false, for whatever its client did. Each runs as its confirm does, over the
// console's own reader. Stopped at the write, which Valkey makes once it wakes, it says that it may or may not have been made; stopped at
// the read before it, it says that nothing was changed.
import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { makeRedisClient } from "@edgehero/pi-dispatch/connection";
import { finishDigest } from "@edgehero/pi-dispatch/finish-line";
import { pauseCommandKey } from "@edgehero/pi-dispatch/question-pause";
import { decisionDigest, settledOfDecision } from "@edgehero/pi-dispatch/roadmap-decisions";
import { makeRoadmapStore, roadmapKeys } from "@edgehero/pi-dispatch/roadmap-store";
import { TASK_DRAFTS_KEY, makeTaskDrafts } from "@edgehero/pi-dispatch/task-draft";
import { emptyWorkRecord, makeWorkStore, projectSettledKey, workDueKey, workDueMember, workFinishKey, workRecordKey, workSettledKey } from "@edgehero/pi-dispatch/work-record";
import { DECISION_ACTIONS } from "../src/console/decision-actions.mjs";
import { FINISH_ACTIONS } from "../src/console/finish-actions.mjs";
import { FOLLOW_UP_ASK_ACTIONS } from "../src/console/follow-up-ask-actions.mjs";
import { PAUSE_ACTIONS } from "../src/console/pause-actions.mjs";
import { SETTLED_ACTIONS } from "../src/console/settled-actions.mjs";
import { FAULT_ACTIONS } from "../src/console/fault-actions.mjs";
import { NOTIFY_ACTIONS } from "../src/console/notify-actions.mjs";
import { NOTIFY_OFF_KEY } from "@edgehero/pi-dispatch/notify-switch";
import { TASK_DRAFT_ACTIONS } from "../src/console/task-draft-actions.mjs";
import { FAULTS_KEY, makeFaultStore } from "@edgehero/pi-dispatch/fault-store";
import { createFleetReader } from "../src/read-model.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { commandOn, trippingProxy } from "./helpers/tripping-proxy.mjs";

const VALKEY = process.env.VALKEY_TEST_URL;
if (!VALKEY && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS) throw new Error("lost-answers.valkey.test REQUIRES VALKEY_TEST_URL when PI_DISPATCH_REQUIRE_WORKER_TESTS is set");
const live = { skip: VALKEY ? false : "needs VALKEY_TEST_URL (CI sets it)", timeout: 60_000 };

const BOUND = 400;
const NOW = Date.now();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const stoppedAt = (frozen) => Promise.race([frozen.then(() => "stopped"), sleep(1500).then(() => "never sent")]);
const NOTHING = { unreachable: true };
const ACTIONS = new Map([...DECISION_ACTIONS, ...FAULT_ACTIONS, ...FINISH_ACTIONS, ...FOLLOW_UP_ASK_ACTIONS, ...NOTIFY_ACTIONS, ...PAUSE_ACTIONS, ...SETTLED_ACTIONS, ...TASK_DRAFT_ACTIONS].map((action) => [action.name, action]));
const maybe = (what, done, asked, next) => `${what} may or may not have been ${done}: ${asked} was asked for and Valkey did not answer. ${next}`;

/** A command whose key holds `part`, and a store's script over it: the write as it leaves. */
const evalOn = (part) => new RegExp(`\\r\\neval\\r\\n[\\s\\S]*${part.replace(/[^A-Za-z0-9]/g, "\\$&")}`, "i");

const finishSaid = maybe("Done means", "set", "the change", "Read the task again before you set it once more.");
const settledSaid = maybe("The answer", "taken off", "taking it off", "Read the list again before you try once more.");
const DECISION_SAID = "Valkey did not answer the change of the project's settled answers, so the decision was not kept and its runs may or may not get another answer: read both lists again before you try again";

const itemOf = (s) => `github:acme/${s.tag}#7`;
const pausedAs = (s) => ({ live: true, state: "paused", generation: 2, since: NOW, until: NOW + 3_600_000, most: NOW + 86_400_000, keep: true });
const pauseCase = (name, what, done) => ({
  name, noRead: true, said: maybe("The sandbox", done, "it", "Read the task again before you ask once more."),
  async make(s) {
    const id = s.hex;
    // Whether the sandbox still waits is a read of its own (`standing`), answered here: the press itself is what stops.
    return { payload: { questionId: id, generation: 2 }, over: { questionPause: { read: async () => ({ pause: pausedAs(s) }) } }, key: pauseCommandKey(id), write: commandOn("set", pauseCommandKey(id)), stands: async () => (await s.redis.get(pauseCommandKey(id)))?.startsWith(`${what}:`) === true };
  },
});
/** One fault, on a key every scene of this file's database takes in turn; its read is the press's own first one. */
const faultCase = (name, what, done, stands) => ({
  name, noRead: true, said: maybe(what, done, "it", "Read the page again before you ask once more."),
  async make(s) {
    const store = makeFaultStore({ redis: s.redis, settings: () => ({ runs: 3, firstMs: 3_600_000, everyMs: 3_600_000 }), newId: () => s.hex.slice(0, 16) });
    for (const n of [1, 2, 3]) await store.ended({ at: NOW - 60_000 * (4 - n), startedAt: NOW, run: `gh-${n}-1`, job: `gh-${n}`, queue: "pi-jobs", task: `github:acme/web#${n}`, fault: { cause: "network", group: "network" }, reason: "egress-unavailable", good: false, facts: { machine: "mini1" }, began: false, cost: 0, goes: true, born: NOW, attempts: 1, said: null });
    const id = s.hex.slice(0, 16), read = async () => (await store.read()).faults.find((fault) => fault.id === id);
    assert.equal((await read())?.closedAt, null, "the fault is open");
    return { target: id, payload: { fault: id }, key: FAULTS_KEY, write: evalOn(FAULTS_KEY), stands: async () => stands(await read()) };
  },
});
const QUESTION = { id: "D1", question: "Charge for exports?", why: "No price page yet.", choices: [{ label: "Yes" }, { label: "No" }], unblocks: [] };
/** A project that waits for one decision, with its keys kept for the end. */
async function decisionOf(s) {
  const p = s.tag;
  s.keys.push(...Object.values(roadmapKeys(p)), projectSettledKey(p));
  const store = makeRoadmapStore({ redis: s.redis, audit: { append() {} } });
  assert.deepEqual(await store.askDecisions(p, [QUESTION], { jobId: "r1", now: NOW }), { outcome: "applied" });
  const settled = async () => ((await makeWorkStore({ redis: s.redis }).settledForProject(p)).settled ?? []).map((e) => e.answer);
  return { p, store, digest: decisionDigest((await store.decisions(p)).list[0]), settled, key: projectSettledKey(p), write: evalOn(projectSettledKey(p)) };
}

const CASES = [
  {
    name: "finish-set", said: finishSaid,
    async make(s) {
      const key = workFinishKey(itemOf(s));
      return { payload: { item: itemOf(s), lines: ["It works"], was: finishDigest(null) }, key, write: evalOn(key), read: commandOn("get", key), stands: async () => (await s.redis.get(key)) !== null };
    },
  },
  {
    name: "task-end", said: `${finishSaid} The last round was not asked for.`,
    async make(s) {
      const key = workFinishKey(itemOf(s));
      const record = { item: itemOf(s), pr: { state: "open", ours: true, number: 8, head: "a".repeat(40) }, followUps: { v: 1, off: null, again: null, sent: [], state: { word: "stopped", why: "follow-up-cap", at: NOW } } };
      const ends = [];
      s.onEnd = () => assert.deepEqual(ends, [], "the last round was never asked for");
      return { payload: { item: itemOf(s), choice: "own", pullRequest: 8, head: record.pr.head, lines: ["It works"], was: finishDigest(null) }, over: { followUpAsks: { read: async () => ({ record }), end: async (ask) => (ends.push(ask), { ok: true }) } }, key, write: evalOn(key), read: commandOn("get", key), stands: async () => (await s.redis.get(key)) !== null };
    },
  },
  {
    // It asks for a look at the item before it asks for the round: that look is a write too.
    name: "task-end, one more round", action: "task-end", said: "Valkey did not answer for all of this, so it may or may not stand. Look at the task again before you press once more.",
    async make(s) {
      const item = itemOf(s), key = workRecordKey(item), due = workDueKey("github"), member = workDueMember(item, null);
      const pr = { state: "open", ours: true, number: 8, head: "a".repeat(40) };
      await s.redis.set(key, JSON.stringify({ ...emptyWorkRecord(item, NOW), gen: 1, type: "issue", itemState: "open", pr, followUps: { v: 1, off: null, again: null, sent: [], state: { word: "stopped", why: "follow-up-cap", cause: "review", try: 3, at: NOW } } }));
      s.onDone(async () => { await s.redis.zrem(due, member); });
      return { payload: { item, choice: "last", pullRequest: 8, head: pr.head }, key, write: evalOn(due), read: commandOn("get", key), stands: async () => (await s.redis.zscore(due, member)) !== null };
    },
  },
  {
    name: "settled-drop", said: settledSaid,
    async make(s) {
      const key = workSettledKey(itemOf(s));
      await s.redis.set(key, JSON.stringify({ v: 1, answers: [{ id: `${"b".repeat(16)}-1`, flow: "fix", question: "Which?", answer: "That", at: NOW, by: "operator" }] }));
      return { payload: { item: itemOf(s), id: `${"b".repeat(16)}-1` }, key, write: evalOn(key), read: commandOn("get", key), stands: async () => (await s.redis.get(key)) === null };
    },
  },
  {
    name: "settled-project-drop", said: settledSaid,
    async make(s) {
      const key = projectSettledKey(s.tag);
      const kept = await makeWorkStore({ redis: s.redis }).keepForProject(s.tag, [settledOfDecision({ ...QUESTION, answer: "Yes", at: NOW })], { source: "goal" });
      assert.equal(kept.settled?.length, 1, JSON.stringify(kept));
      return { payload: { project: s.tag, id: kept.settled[0].id }, key, write: evalOn(key), read: commandOn("get", key), stands: async () => (await s.redis.get(key)) === null };
    },
  },
  {
    name: "notify-off", noRead: true, said: maybe("The switch", "turned off", "it", "Read the page again before you press it once more."),
    make: async (s) => ({ payload: { kind: "failure" }, key: NOTIFY_OFF_KEY, write: commandOn("hset", NOTIFY_OFF_KEY), stands: async () => (await s.redis.hexists(NOTIFY_OFF_KEY, "failure")) === 1 }),
  },
  pauseCase("question-keep", "keep", "asked to wait longer"),
  pauseCase("question-free", "free", "asked to close"),
  faultCase("fault-try", "The next try", "asked for now", (fault) => fault.nextTryAt <= Date.now() && fault.closedAt === null),
  faultCase("fault-go-on", "The fault", "ended", (fault) => fault.closedAt !== null && fault.closedBy.why === "person" && fault.closedBy.by === "ops"),
  {
    name: "task-draft-stop", said: maybe("The draft", "stopped", "the stop", "Reload the page to see where it stands."),
    async make(s) {
      // The drafts share one hash: this one's row alone is taken off again.
      const drafts = makeTaskDrafts({ redis: s.redis });
      const added = await drafts.add({ project: s.tag, member: `github:acme/${s.tag}`, words: `Draft ${s.tag}`, provider: "anthropic", model: "claude-haiku-4-5", capMicros: 100_000, by: "ops" });
      assert.equal(added.outcome, "added", JSON.stringify(added));
      const { id } = added.draft;
      s.onDone(async () => { await s.redis.hdel(TASK_DRAFTS_KEY, id); });
      return { payload: { id, draft: id }, target: id, write: evalOn(id), read: commandOn("hget", TASK_DRAFTS_KEY), stands: async () => (await drafts.read(id)).state === "stopped" };
    },
  },
  {
    name: "decision-answer", said: DECISION_SAID,
    async make(s) {
      const { p, digest, settled, key, write } = await decisionOf(s);
      return { payload: { project: p, decision: "D1", digest, answer: "Yes", way: "choice", took: [], replaces: [] }, key, write, read: commandOn("get", key), stands: async () => (await settled()).includes("Yes") };
    },
  },
  {
    name: "decision-undo", said: DECISION_SAID,
    async make(s) {
      const { p, store, digest, settled, key, write } = await decisionOf(s);
      const work = makeWorkStore({ redis: s.redis });
      const got = await store.decide(p, { id: "D1", digest, answer: "Yes", way: "choice", by: "ops", now: NOW, settle: ({ add }) => work.keepForProject(p, [add], { source: "goal" }) });
      assert.equal(got.outcome, "applied");
      return { payload: { project: p, decision: "D1", at: got.entry.at, replaces: [] }, key, write, read: commandOn("get", key), stands: async () => (await settled()).length === 0 };
    },
  },
];

async function scene(t, one) {
  const url = Object.assign(new URL(VALKEY), { pathname: "/3" }).href;
  const redis = makeRedisClient(url, {});
  const proxy = await trippingProxy(url);
  const closers = [];
  const s = { redis, proxy, tag: `t1614${randomBytes(5).toString("hex")}`, hex: randomBytes(32).toString("hex"), keys: [], onDone: (fn) => closers.push(fn) };
  let reader = null;
  t.after(async () => {
    proxy.thaw();
    await Promise.resolve().then(() => reader?.dispose()).catch(() => {});
    proxy.close();
    for (const close of closers) await close();
    if (s.keys.length > 0) await redis.del(...s.keys);
    redis.disconnect();
  });
  const made = await one.make(s);
  if (made.key) s.keys.push(made.key);
  // The console's own reader, on a client whose bound is shorter than its 5 seconds.
  reader = createFleetReader({ valkeyUrl: proxy.url, logsDir: tempDir("pd-1614-") }, { redisFn: (at, options = {}) => makeRedisClient(at, { ...options, ...(options.commandTimeoutMs ? { commandTimeoutMs: BOUND } : {}) }) });
  const fleet = { ...reader };
  for (const [name, over] of Object.entries(made.over ?? {})) fleet[name] = { ...reader[name], ...over };
  const ctx = {
    now: () => NOW, session: { name: "ops" }, fs: { readFileSync: () => { throw new Error("no file"); } },
    a: { fleet, roadmap: reader.roadmap, taskDrafts: reader.taskDrafts, paths: { valkeyUrl: proxy.url }, rm: { readProjects: () => ({ projects: [{ id: s.tag, roadmap: { mode: "apply" } }] }) } },
  };
  // Its connection is up before anything is stopped, as a console's is.
  await fleet.settledAnswers.project(s.tag);
  const press = () => ACTIONS.get(one.action ?? one.name).apply({ target: made.target ?? s.tag, payload: made.payload }, ctx);
  return { s, made, press, fleet };
}

test("an answer kept for a whole project that Valkey took and did not answer may stand; one stopped at its read does not (#1614)", live, async (t) => {
  for (const at of ["write", "read"]) {
    const { s, fleet } = await scene(t, { name: "keep", make: (s) => ({ key: projectSettledKey(s.tag) }) });
    const key = projectSettledKey(s.tag);
    const frozen = s.proxy.freezeAt(at === "write" ? evalOn(key) : commandOn("get", key));
    const got = fleet.settledAnswers.keepForProject(s.tag, [{ id: `${"b".repeat(16)}-1`, flow: "fix", question: "Which?", answer: "That", at: NOW, by: "operator" }], itemOf(s), []);
    assert.equal(await stoppedAt(frozen), "stopped", at);
    const { error, mayStand } = await got;
    assert.deepEqual([typeof error, mayStand === true], ["string", at === "write"], at);
  }
});

for (const one of CASES) {
  test(`${one.name}: a write Valkey took and did not answer may or may not have been made, and it was (#1614)`, live, async (t) => {
    const { s, made, press } = await scene(t, one);
    const frozen = s.proxy.freezeAt(made.write);
    const got = press();
    assert.equal(await stoppedAt(frozen), "stopped", "Valkey stopped answering at the write");
    assert.deepEqual(await got, { invalid: one.said, partial: true });
    s.proxy.thaw();
    await sleep(300);
    assert.equal(await made.stands(), true, "it was made, once Valkey woke");
    s.onEnd?.();
  });

  // The two presses on a sandbox that waits read through `standing` alone, which has its own answer for a read that failed.
  if (one.noRead) continue;
  test(`${one.name}: one stopped at the read before it changed nothing and says so (#1614)`, live, async (t) => {
    const { s, made, press } = await scene(t, one);
    // What a decision says of a list that was not written has words of its own.
    const nothing = one.name.startsWith("decision-") ? { invalid: "The project's settled answers could not be written, so nothing was changed. Try again." } : NOTHING;
    const frozen = s.proxy.freezeAt(made.read);
    const got = press();
    assert.equal(await stoppedAt(frozen), "stopped", "Valkey stopped answering at the read");
    assert.deepEqual(await got, nothing);
    s.proxy.thaw();
    await sleep(300);
    assert.equal(await made.stands(), false, "and nothing was, once it woke");
    s.onEnd?.();
  });
}
