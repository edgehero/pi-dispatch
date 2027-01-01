import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { makeRedisClient } from "@edgehero/pi-dispatch/connection";
import { bytesGit } from "../../worker/src/protected-patch.mjs";
import { makeNeedsPerson, NEEDS_TOLD_PREFIX } from "../../worker/src/needs-person.mjs";
import { askedEventOf, openedNeedOf } from "../../worker/src/needs-person-events.mjs";
import { runJob } from "../../worker/src/processor.mjs";
import { makeQuestionStore, questionId, residentQuestionId } from "@edgehero/pi-dispatch/question-record";
import { makeQuestionRuntime, questionContinuationJobId } from "../../worker/src/question-runtime.mjs";
import { askDigestOf, questionFileText } from "../../worker/src/question-contract.mjs";
import { tempDir } from "../../worker/test/helpers/temp-dir.mjs";
import { WORKFLOW } from "../../worker/test/helpers/protected-site.mjs";
import { protectedWorld } from "../../worker/test/helpers/protected-world.mjs";
import { needsCountOf, needsOf } from "../src/console/panels/overview.mjs";
import { needsYouOrder, requestPriority } from "../src/console/needs-you.mjs";
import { readApprovalStandings, readOpenQuestions, readParkedRuns } from "../src/read-model.mjs";
import { waitingSinceOf } from "../src/work-view.mjs";

/**
 * Issue #1728: when does a request come back to Needs you? Made-up histories of one decision, or of two that look like one, replayed on
 * the real stores in a real Valkey and read back by the console's own rules: which rows stand, since when each waits, the number on the
 * badge, whose turn it is, and how often the operator's script ran (`PI_ON_NEEDS_PERSON`).
 *
 * WHAT IS SHIPPED CODE HERE: a job's whole run through the processor (`runJob`, with a stand-in for its container), so also whether it
 * tells anybody; the question and approval stores, the once-a-request claim, the steps of a protected change on a real git server, and the
 * console's reads and order. WHAT IS WRITTEN HERE: that an automation's question is told when it opens (`start.mjs` does it in a line of its
 * own), that a run's proposed change is told once, and whose turn it is where no row stands (`next`): the console has no such rule, so this
 * reads it off the records and off whether the run an answer started has ended. The worker gives the later steps of a change nothing to tell anybody with.
 *
 * Each step has one event and says what is true: `open`, the decisions a person still has to take, and `news`, whether one began here. So
 * three things are counted apart, and never netted: a message for no new decision (`again`), a new decision without a message (`unsaid`),
 * and an open decision without a row while the page claims to know (`hidden`).
 *
 * BESIDE IT, A TIMELINE that tells apart asked, answered, waiting for evidence and a new decision (`timeline`, below), as if each new phase
 * were one message. Once with what the console can prove by itself, and once with two facts only the asker can give: which request this one
 * is about, and that it waits for evidence. Those two facts are written by hand here, so that count shows what they would be worth where an
 * asker gives them, and one history shows what they cost where it is wrong. What it found is DES-REQUEST-HISTORIES. It joins nothing by words.
 *
 * Database 3 of VALKEY_TEST_URL, which nothing flushes and no suite needs empty: every key and repository has this run's name.
 */
const BASE = process.env.VALKEY_TEST_URL;
if (!BASE && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("the request histories REQUIRE VALKEY_TEST_URL");
const live = { skip: BASE ? false : "needs VALKEY_TEST_URL", timeout: 60_000 };
const YML = ".github/workflows/test.yml";
const T0 = Date.UTC(2026, 11, 31, 9, 0, 0), MIN = 60_000;
const tail = randomBytes(5).toString("hex"), PREFIX = `run:question-histories-${tail}:`;
const sha = (text) => createHash("sha256").update(text).digest("hex");
const WORDS = "Which limit should the export have?";
let redis;
before(() => { if (BASE) { redis = makeRedisClient(String(Object.assign(new URL(BASE), { pathname: "/3" }))); redis.on("error", () => {}); } });
after(async () => {
  if (!redis) return;
  for (const match of [`${PREFIX}*`, `lease-${tail}*`]) for (let cursor = "0", first = true; first || cursor !== "0"; first = false) {
    const [next, found] = await redis.scan(cursor, "MATCH", match, "COUNT", 500);
    if (found.length > 0) await redis.del(...found);
    cursor = next;
  }
  await redis.quit();
});

/** The processor's own counters, which nothing here is about. */
const COUNTERS = { async incr() { return 1; }, async decr() { return 0; }, async incrby() { return 1; }, async decrby() { return 0; }, async expire() {}, async get() { return null; }, async set() { return "OK"; }, async eval() { return [0, 0]; } };
/** A Valkey that answers nothing, for the console's read. */
const SILENT = new Proxy({}, { get: (_, name) => (name === "then" ? undefined : () => Promise.reject(Object.assign(new Error("no answer"), { code: "ECONNREFUSED" }))) });

/** One deployment: its stores, its run history and its operator's script, `at` minutes after nine. */
function world(name) {
  let at = T0, under = null, answers = null;
  const now = () => at, prefix = `${PREFIX}${sha(name).slice(0, 8)}:`, repo = `acme/${sha(name).slice(0, 8)}-${tail}`;
  const store = makeQuestionStore({ redis, now, prefix });
  // `means` is which decision a text is about, for what a row shows. The console has no such thing: only this test knows.
  const runs = [], told = [], claims = [], requests = [], means = new Map();
  const w = { store, repo, requests, means, down: false, told, minute: (m) => { at = T0 + m * MIN; } };
  // The real "once a request", on a client that remembers what it claimed, so that this test can take it away again.
  const needs = makeNeedsPerson({ redis: { set: (...args) => (claims.push(args[0]), redis.set(...args)) }, fire: (f) => told.push(f.jobId), now });
  const asides = [];
  const runtime = makeQuestionRuntime({ store, now, onOpened: (record) => asides.push(needs.say(openedNeedOf(record))), host: "mini1", checkPolicy: () => ({ ok: true }), enqueueContinuation: async (record) => ({ jobId: questionContinuationJobId(record) }) });
  const jobOf = (n, over = {}) => ({ kind: "github", repo, target: { type: "issue", number: n, title: "t", body: "b" }, flow: "fix", provider: "anthropic", model: "m", maxTurns: 20, awaitInput: true, trigger: { deliveryId: `d-${n}`, sender: { id: 7 }, matched: { index: 0, type: "label", label: "pi:new" } }, ...over });
  const ran = (id, n, over = {}) => runs.splice(0, runs.length, { v: 1, jobId: id, kind: "github", target: `${repo}#${n}`, project: "web", outcome: "completed", reason: null, startedAt: new Date(at - 5 * MIN).toISOString(), endedAt: new Date(at).toISOString(), ...over }, ...runs.filter((r) => r.jobId !== id));
  /** One run of a job, start to end, by the processor. Its container leaves what pi asked or took back, and its last line is signed. */
  w.job = async (id, n, { ask = null, withdraw = [], resume = false, startedAt = at - 5 * MIN } = {}) => {
    const saying = [];
    const prepare = async () => {
      const jobDir = tempDir("request-histories-"), hostDir = join(jobDir, "session");
      mkdirSync(hostDir, { recursive: true });
      return { workspaceDir: join(jobDir, "workspace"), workspace: join(jobDir, "workspace"), jobDir, live: { hostDir }, ...(resume ? { session: { key: sha(repo).slice(0, 32), resume: true, hostDir } } : {}) };
    };
    const out = await runJob(jobOf(n, { resume }), {
      redis: COUNTERS, questionRuntime: runtime, queueJobId: id, queueName: "pi-jobs", queuedAt: startedAt, now: new Date(startedAt), caps: { day: 10, week: null, month: null }, softHoldPct: null, sessionsDir: "/sessions",
      imagePreflight: async () => ({ ok: true, piVersion: "1.12.0", capabilities: ["exitAuth", "awaitInput", "questions"] }), mintToken: async () => "token", isDefaultBranchProtected: async () => true, prepareWorkspace: prepare,
      runContainer: async ({ prepared }) => {
        const text = questionFileText({ ...(ask ? { ask } : {}), withdraw });
        writeFileSync(join(prepared.live.hostDir, "question.json"), text);
        return { code: 0, aborted: false, exitAuth: "verified", exitReason: ask ? "awaiting-input" : null, askDigest: askDigestOf(text) };
      },
      promoteSession: () => ({ promoted: true }), collectChain: async () => ({ enqueued: 0, refused: 0 }), cleanup: async () => {}, parkedLabel: async () => {}, releaseParkedWindow: async () => {}, takeHeldReplies: async () => null, comment: async () => {}, recordTouch: async () => {},
      needsPerson: (asked) => saying.push(needs.say(asked)),
    });
    await Promise.all(saying);
    assert.equal(out.outcome, "completed", out.reason);
    ran(id, n, { reason: out.reason ?? null, ...(out.question ? { question: out.question } : {}) });
    // The run that took an answer is over, which the worker says as its queue has it finished (`over`).
    if (answers !== null) await runtime.over(answers, under);
    await Promise.all(asides.splice(0));
    under = answers = null;
    return out;
  };
  /** A run that ends on a question about the decision `is`. */
  w.asks = (id, n, { is = "a", key = "limit", text = WORDS, ...over } = {}) => {
    means.set(text, is);
    return w.job(id, n, { ...over, ask: { key, cue: "decision", options: "free-text", question: text } });
  };
  /** A person's comment on the issue, `queuedAt` when the forge sent it. */
  w.replies = (n, body, { queuedAt = at } = {}) => runtime.before({ ...jobOf(n), id: `gh-c-${randomBytes(4).toString("hex")}`, trigger: { deliveryId: "c", sender: { id: 42 }, matched: { type: "comment", phrase: "@pi" }, comment: { body } } }, { queuedAt });
  const idOf = (n, key = "limit") => questionId({ kind: "github", repo, target: { type: "issue", number: n }, flow: "fix", key });
  /** The run the answer started takes it, and is under way until a run ends (`w.job`). */
  w.goesOn = async (n, { key = "limit" } = {}) => {
    const { record } = await store.read(idOf(n, key));
    under = questionContinuationJobId(record);
    assert.equal((await store.claim({ id: record.id, generation: record.generation, jobId: under })).ok, true);
    assert.equal((await runtime.started({ record, jobId: under })).ok, true);
    answers = { questionContinuation: { id: record.id, generation: record.generation } };
  };
  w.forgets = async (n, key = "limit") => {
    const keys = (await redis.keys(`${prefix}*`)).filter((k) => k.endsWith(idOf(n, key)));
    assert.equal(await redis.del(...keys), 1, "one record");
  };
  /** An always-on automation asks on its page about `n`, as its worker reads it each minute, and is told of as `start.mjs` tells it. */
  const lease = { key: `lease-${tail}-${sha(name).slice(0, 8)}`, value: "1:mini1:u" };
  w.residentAsks = async (n, { is = "a", key = "export", text = "Exports grow without end. Shall I cap them?" } = {}) => {
    means.set(text, is);
    await redis.set(lease.key, lease.value);
    const got = await store.publish({ resident: "triage", key, cue: "decision", options: "free-text", text, item: `github:${repo}#${n}`, mode: "page", runId: sha(text), at, worker: "mini1" }, { fence: lease });
    assert.equal(got.ok, true, JSON.stringify(got));
    if (["opened", "reopened"].includes(got.role)) await needs.say({ ...askedEventOf({ cue: "decision", options: "free-text", resident: true }), jobId: "triage", id: got.record.id, generation: got.record.generation });
    return got;
  };
  w.residentLeaves = ({ key = "export" } = {}) => store.withdraw({ id: residentQuestionId("triage", key), cause: "page", fence: lease });
  /**
   * A run proposes a change to a workflow file, by the worker's own steps on a real git server (`protectedWorld`): published, recorded, and
   * told as the processor tells it, once. What follows is `makeProtectedChanges`, which tells of one that came back as `start.mjs` does.
   */
  w.asksChange = async (id) => {
    w.change = await protectedWorld(redis);
    w.change.tell = ({ runId, requestId, n }) => needs.say({ event: "approval", cue: "change", jobId: runId, id: requestId, generation: n });
    w.change.clock.at = at;
    const { requestId } = await w.change.park(w.change.site.patchOf({ [YML]: WORKFLOW.replace("npm test", "npm run all") }));
    requests.push(requestId);
    w.heads = [(await w.change.change(requestId)).head];
    ran(id, 7, { target: `${w.change.repo}#7`, reason: "awaiting-approval", approval: { requestId, action: "protected-change" } });
    await needs.say({ event: "approval", cue: "change", jobId: id, id: requestId, generation: 0 });
  };
  w.approves = async () => { w.change.clock.at = at; return w.change.approve(requests[0]); };
  w.ends = async () => {
    await w.change?.close();
    const mine = claims.filter((key) => key.startsWith(NEEDS_TOLD_PREFIX));
    if (mine.length > 0) await redis.del(...mine);
  };

  /** What a person sees now, by the console's own reads: the rows in Needs you's order, the badge, whose turn it is, and the script's runs so far. */
  w.sees = async () => {
    const ids = [...new Set(runs.map((r) => r.question?.id).filter(Boolean))];
    const questions = await readOpenQuestions({ redis: w.down ? SILENT : redis, ids, prefix });
    const standings = await readApprovalStandings({ redis, ids: requests });
    const parked = readParkedRuns({ runs, now: at, questions, approvals: { ...standings, open: (standings.open ?? []).filter((r) => requests.includes(r.requestId)) }, unansweredOnly: true });
    const need = needsOf({ parked, parkedUnreachable: questions.unreachable }, { now: at }), count = needsCountOf(need);
    const rows = needsYouOrder(need.questions.map((p) => ({ p, prio: requestPriority(p, at), at: waitingSinceOf(p) }))).map(({ p }) => p);
    const change = requests.length > 0 ? await w.change.change(requests[0]) : null;
    const about = async (p) => (p.question?.id ? means.get((await store.read(p.question.id)).record.text) : `change@${w.heads.indexOf(change.head) + 1}`);
    // Pi's turn while an answer waits for its run or the worker carries an approved change on, which the records say, or while that run is under way, which this test says.
    const waits = await Promise.all(ids.map(async (id) => (await store.read(id)).record?.state === "answered"));
    const next = count === null ? "not known" : rows.length > 0 ? "person" : under !== null || waits.includes(true) || change?.step === "applying" ? "pi" : "nobody";
    return { rows: await Promise.all(rows.map(async (p) => `${p.resident ?? p.jobId} on ${await about(p)} since ${Math.round((waitingSinceOf(p) - T0) / MIN)}`)), badge: count === null ? null : count.count, next, told: told.length };
  };
  return w;
}

/**
 * The other way to keep it: one line per decision, by proof alone. The console can prove an id, an answer to it, and which commit an
 * approval was about. `workflow` adds what the asker says: `about`, the request this one is a part of, and `evidence`, that it waits for
 * a check and for nobody. A fact it does not have leaves two requests two, and a request a request. `is` is no fact: which decision the line
 * shows last, for the count alone.
 */
function timeline(facts, { workflow = false } = {}) {
  const lines = new Map();
  let prompts = 0;
  for (const f of facts.filter(Boolean)) {
    const id = workflow && f.about ? f.about : f.id, line = lines.get(id) ?? { phase: null, is: null };
    lines.set(id, line);
    if (f.did !== "asks") { line.phase = f.did === "answered" ? "answered" : "gone"; continue; }
    if (workflow && f.evidence) { if (line.phase !== "asked") line.phase = "evidence"; continue; }
    // Joined to a line that is answered, it is the same decision told in other words, and nothing new: its asker reads the answer there.
    if (workflow && f.about && line.phase === "answered") continue;
    if (line.phase !== "asked") prompts += 1;
    Object.assign(line, { phase: "asked", is: f.is });
  }
  const of = (phase) => [...lines.values()].filter((l) => l.phase === phase);
  return { open: of("asked").map((l) => l.is), evidence: of("evidence").length, prompts };
}

/**
 * The histories. A step: its name, what happens, the fact in it, what a person sees (`sees`: each row, the decision its words are about and
 * since when it waits, the badge, whose turn, the script's runs), and what is true: `open`, the decisions still to take, and `news`, 1 where
 * one began here. "none" is a row about no decision.
 */
const asksA = ["a run asks", (w) => w.asks("gh-1", 1), { did: "asks", id: "q", is: "a" }, { rows: ["gh-1 on a since 0"], badge: 1, next: "person", told: 1 }, { open: ["a"], news: 1 }];
const answersA = ["a person replies, and pi goes on", async (w) => { w.minute(10); assert.ok((await w.replies(1, "@pi a thousand rows")).answered); await w.goesOn(1); }, { did: "answered", id: "q" }, { rows: [], badge: 0, next: "pi", told: 1 }, { open: [], news: 0 }];
const repliesA = ["a person replies, and its run waits for a slot", async (w) => { w.minute(10); assert.ok((await w.replies(1, "@pi a thousand rows")).answered); }, { did: "answered", id: "q" }, { rows: [], badge: 0, next: "pi", told: 1 }, { open: [], news: 0 }];
const NIGHTLY = "A thousand rows it is. The nightly export has not run yet, so nothing shows that it holds.";
const HISTORIES = {
  "one decision, asked and answered on the issue": [
    asksA,
    repliesA,
    ["pi goes on", async (w) => { w.minute(20); await w.goesOn(1); }, null, { rows: [], badge: 0, next: "pi", told: 1 }, { open: [], news: 0 }],
    ["and is done", async (w) => { w.minute(40); await w.job("gh-2", 1); }, null, { rows: [], badge: 0, next: "nobody", told: 1 }, { open: [], news: 0 }],
  ],
  "a report is edited while it waits": [
    asksA,
    ["a later run asks it in other words", async (w) => { w.minute(60); await w.asks("gh-2", 1, { text: "The export has no limit. A thousand rows, or ten thousand?" }); }, { did: "asks", id: "q", is: "a" }, { rows: ["gh-2 on a since 0"], badge: 1, next: "person", told: 1 }, { open: ["a"], news: 0 }],
  ],
  "a report is edited while it waits, by a run that keeps its conversation": [
    ["a run asks", (w) => w.asks("gh-1", 1, { resume: true }), ...asksA.slice(2)],
    // The processor says each park of a conversation (`processor-question.test.mjs` pins it), so an edit is said again.
    ["a later run asks it in other words", async (w) => { w.minute(60); await w.asks("gh-2", 1, { resume: true, text: "The export has no limit. A thousand rows, or ten thousand?" }); }, { did: "asks", id: "q", is: "a" }, { rows: ["gh-2 on a since 0"], badge: 1, next: "person", told: 2 }, { open: ["a"], news: 0 }],
  ],
  "an always-on automation edits its report": [
    ["the automation asks", (w) => w.residentAsks(1), { did: "asks", id: "r", is: "a" }, { rows: ["triage on a since 0"], badge: 1, next: "person", told: 1 }, { open: ["a"], news: 1 }],
    ["it writes it anew", async (w) => { w.minute(20); await w.residentAsks(1, { text: "Exports are 4 GB now. Shall I cap them at 1 GB?" }); }, { did: "asks", id: "r", is: "a" }, { rows: ["triage on a since 0"], badge: 1, next: "person", told: 1 }, { open: ["a"], news: 0 }],
  ],
  "after the answer, a report that still waits for evidence": [
    asksA,
    answersA,
    ["pi asks under the same key: the nightly export has not run yet", async (w) => { w.minute(20); await w.asks("gh-2", 1, { is: "none", text: NIGHTLY }); }, { did: "asks", id: "q", is: "none", evidence: true }, { rows: ["gh-2 on none since 20"], badge: 1, next: "person", told: 2 }, { open: [], news: 0, evidence: 1 }],
  ],
  "the same, by a flow that says it in its report and asks nothing": [
    asksA,
    answersA,
    ["pi is done, and its report says what is still to be seen", async (w) => { w.minute(20); assert.equal((await w.job("gh-2", 1)).question ?? null, null); }, null, { rows: [], badge: 0, next: "nobody", told: 1 }, { open: [], news: 0 }],
  ],
  "after the answer, a new decision under the same key": [
    asksA,
    answersA,
    ["pi asks what follows from it", async (w) => { w.minute(20); await w.asks("gh-2", 1, { is: "b", text: "A thousand rows cuts two customers off. Tell them first?" }); }, { did: "asks", id: "q", is: "b" }, { rows: ["gh-2 on b since 20"], badge: 1, next: "person", told: 2 }, { open: ["b"], news: 1 }],
  ],
  "another decision under a key that is still open": [
    asksA,
    // One key is one request: the new words take the place of the old, with the old one's waiting time, and nobody is told.
    ["a later run asks something else under it", async (w) => { w.minute(20); await w.asks("gh-2", 1, { is: "b", text: "The old exports take 40 GB. Delete them?" }); }, { did: "asks", id: "q", is: "b" }, { rows: ["gh-2 on b since 0"], badge: 1, next: "person", told: 1 }, { open: ["a", "b"], news: 1 }],
  ],
  "the same, by runs that keep their conversation": [
    ["a run asks", (w) => w.asks("gh-1", 1, { resume: true }), ...asksA.slice(2)],
    // Said, since each park of a conversation is. The first decision still loses its row.
    ["a later run asks something else under it", async (w) => { w.minute(20); await w.asks("gh-2", 1, { resume: true, is: "b", text: "The old exports take 40 GB. Delete them?" }); }, { did: "asks", id: "q", is: "b" }, { rows: ["gh-2 on b since 0"], badge: 1, next: "person", told: 2 }, { open: ["a", "b"], news: 1 }],
  ],
  "another decision while the answer waits for its run": [
    asksA,
    repliesA,
    ["a run that began after the answer asks something else under the key", async (w) => { w.minute(12); await w.asks("gh-2", 1, { startedAt: T0 + 11 * MIN, is: "b", text: "The old exports take 40 GB. Delete them?" }); }, { did: "asks", id: "q", is: "b" }, { rows: [], badge: 0, next: "pi", told: 1 }, { open: ["b"], news: 1, later: true }],
    ["pi goes on from the answer and is done", async (w) => { w.minute(20); await w.goesOn(1); await w.job("gh-3", 1); }, null, { rows: ["gh-2 on b since 20"], badge: 1, next: "person", told: 2 }, { open: ["b"], news: 0, now: true }],
  ],
  "the same decision again while the answer waits for its run": [
    asksA,
    repliesA,
    // It began before the answer, so it could not know of it. This is why the store keeps the answer.
    ["a run that began before the answer asks it too, in other words", async (w) => { w.minute(11); await w.asks("gh-2", 1, { startedAt: T0 + 5 * MIN, text: "What is the limit of the export?" }); }, { did: "asks", id: "q", is: "a" }, { rows: [], badge: 0, next: "pi", told: 1 }, { open: [], news: 0 }],
  ],
  "one problem, from a run and from an always-on automation in other words": [
    asksA,
    ["the automation asks about the same issue", async (w) => { w.minute(5); await w.residentAsks(1); }, { did: "asks", id: "r", is: "a", about: "q" }, { rows: ["gh-1 on a since 0", "triage on a since 5"], badge: 2, next: "person", told: 2 }, { open: ["a"], news: 0 }],
    ["a person replies on the issue", async (w) => { w.minute(10); await w.replies(1, "@pi a thousand rows"); }, { did: "answered", id: "q" }, { rows: ["triage on a since 5"], badge: 1, next: "person", told: 2 }, { open: [], news: 0 }],
    ["the automation reads the reply and takes its question off its page", async (w) => { w.minute(15); assert.equal((await w.residentLeaves()).ok, true); }, { did: "gone", id: "r", about: "q" }, { rows: [], badge: 0, next: "pi", told: 2 }, { open: [], news: 0 }],
  ],
  "an automation asks something new, and names the answered request": [
    asksA,
    answersA,
    // The asker's own fact is wrong or too wide here, and the timeline that believes it hides a decision.
    ["the automation asks what comes next", async (w) => { w.minute(20); await w.residentAsks(1, { is: "b", text: "Two customers now miss rows. Raise their limit?" }); }, { did: "asks", id: "r", is: "b", about: "q" }, { rows: ["triage on b since 20"], badge: 1, next: "person", told: 2 }, { open: ["b"], news: 1 }],
  ],
  "two problems in the same words": [
    asksA,
    ["another run asks the same words on another issue", async (w) => { w.minute(5); await w.asks("gh-2", 2); }, { did: "asks", id: "q2", is: "a2" }, { rows: ["gh-1 on a since 0", "gh-2 on a since 5"], badge: 2, next: "person", told: 2 }, { open: ["a", "a2"], news: 1 }],
    ["an answer to the first settles the first alone", async (w) => { w.minute(9); await w.replies(1, "@pi a thousand rows"); }, { did: "answered", id: "q" }, { rows: ["gh-2 on a since 5"], badge: 1, next: "person", told: 2 }, { open: ["a2"], news: 0 }],
  ],
  "a read that fails": [
    asksA,
    ["Valkey does not answer the console", (w) => { w.minute(5); w.down = true; }, null, { rows: [], badge: null, next: "not known", told: 1 }, { open: ["a"], news: 0 }],
    ["it does again", (w) => { w.minute(6); w.down = false; }, null, { rows: ["gh-1 on a since 0"], badge: 1, next: "person", told: 1 }, { open: ["a"], news: 0 }],
  ],
  "a record that is gone": [
    asksA,
    // Its run still names it. Without the record nobody can say whether it was answered, so no answer is made up, and no row stands.
    ["the question's record is lost", async (w) => { w.minute(5); await w.forgets(1); }, null, { rows: [], badge: 0, next: "nobody", told: 1 }, { open: ["a"], news: 0 }],
  ],
  "events in another order": [
    ["a run asks", async (w) => { w.minute(10); await w.asks("gh-2", 1, { startedAt: T0 + 5 * MIN }); }, { did: "asks", id: "q", is: "a" }, { rows: ["gh-2 on a since 10"], badge: 1, next: "person", told: 1 }, { open: ["a"], news: 1 }],
    ["a comment from before it arrives", async (w) => { w.minute(11); assert.deepEqual(await w.replies(1, "@pi yes, do that", { queuedAt: T0 + 2 * MIN }), { pass: true }); }, null, { rows: ["gh-2 on a since 10"], badge: 1, next: "person", told: 1 }, { open: ["a"], news: 0 }],
    ["an older run ends later and says that it needs no answer any more", async (w) => { w.minute(12); await w.job("gh-1", 1, { startedAt: T0 + MIN, withdraw: ["limit"] }); }, null, { rows: ["gh-2 on a since 10"], badge: 1, next: "person", told: 1 }, { open: ["a"], news: 0 }],
    ["the asking run is handled twice", async (w) => { w.minute(13); await w.asks("gh-2", 1, { startedAt: T0 + 5 * MIN }); }, { did: "asks", id: "q", is: "a" }, { rows: ["gh-2 on a since 10"], badge: 1, next: "person", told: 1 }, { open: ["a"], news: 0 }],
  ],
  "an approved change whose branch moved": [
    ["a run asks for a yes to a workflow file", (w) => w.asksChange("gh-1"), { did: "asks", id: "change@1", is: "change@1" }, { rows: ["gh-1 on change@1 since 0"], badge: 1, next: "person", told: 1 }, { open: ["change@1"], news: 1 }],
    ["a person approves, and the forge does not take the push", async (w) => {
      w.minute(5);
      w.change.git = async (cwd, args, options) => { if (args.includes("push")) throw new Error("the forge did not answer"); return bytesGit(cwd, args, options); };
      await assert.rejects(w.approves());
      w.change.git = undefined;
    }, { did: "answered", id: "change@1" }, { rows: [], badge: 0, next: "pi", told: 1 }, { open: [], news: 0 }],
    ["somebody pushes, and the worker's next try finds another commit", async (w) => {
      w.minute(7);
      w.change.clock.at = T0 + 7 * MIN;
      const id = w.requests[0], was = (await w.change.change(id)).head, tip = w.change.site.commit({ "README.md": "somebody else\n" });
      assert.deepEqual(await w.change.changes.carry(await w.change.request(id)), { step: "ask", last: "moved" });
      assert.deepEqual([(await w.change.change(id)).head, was === tip, w.change.site.tip()], [tip, false, tip], "a new commit to approve, and nothing was pushed on the old yes");
      w.heads.push(tip);
    }, { did: "asks", id: "change@2", is: "change@2" }, { rows: ["gh-1 on change@2 since 7"], badge: 1, next: "person", told: 2 }, { open: ["change@2"], news: 1 }],
  ],
};

const WAYS = ["today", "proof", "workflow"], COUNTS = ["again", "unsaid", "hidden"];
const sums = {};
for (const [title, steps] of Object.entries(HISTORIES)) {
  test(`replayed: ${title}`, live, async () => {
    const w = world(title), facts = [], was = { today: 0, proof: 0, workflow: 0 };
    const sum = Object.fromEntries(WAYS.map((way) => [way, { again: 0, unsaid: 0, hidden: new Set() }]));
    try {
      for (const [name, does, said, sees, truth] of steps) {
        await does(w);
        facts.push(said);
        const seen = await w.sees();
        assert.deepEqual(seen, sees, name);
        const proof = timeline(facts), workflow = timeline(facts, { workflow: true });
        if (truth.evidence) assert.equal(workflow.evidence, truth.evidence, `${name}: what waits for evidence can still be found`);
        // Two issues with the same words: which of the two a row is about is its issue's, and here each is the only one of its number.
        const shown = seen.rows.map((row) => row.split(" ")).map(([who, , is]) => (title === "two problems in the same words" && who === "gh-2" ? "a2" : is));
        for (const [way, prompts, open] of [["today", seen.told, seen.badge === null ? null : shown], ["proof", proof.prompts, proof.open], ["workflow", workflow.prompts, workflow.open]]) {
          const more = prompts - was[way];
          was[way] = prompts;
          // One event in a step, so one message at most: a message for nothing new never hides a decision nobody was told of.
          assert.ok(more >= 0 && more <= 1 && truth.news <= 1, `${name}: ${way}, one event`);
          // Issue #1857: a decision the worker keeps until the answer before it is used is told of, and has its row, a step later.
          const news = way !== "today" ? truth.news : truth.later ? 0 : truth.now ? 1 : truth.news;
          if (more > news) sum[way].again += 1;
          if (more < news) sum[way].unsaid += 1;
          if (open !== null && !(way === "today" && truth.later)) for (const is of truth.open) if (!open.includes(is)) sum[way].hidden.add(is);
        }
      }
      sums[title] = sum;
    } finally { await w.ends(); }
  });
}

test("today against the two timelines: a message for nothing new, a new decision nobody was told of, and one that no row shows", live, () => {
  assert.deepEqual(Object.keys(sums), Object.keys(HISTORIES), "each history was replayed to its end");
  const where = (way, what) => Object.keys(sums).filter((title) => (what === "hidden" ? sums[title][way].hidden.size : sums[title][way][what]) > 0);
  const EVIDENCE = "after the answer, a report that still waits for evidence", TWICE = "one problem, from a run and from an always-on automation in other words", SHARED = "another decision under a key that is still open", KEEPS = "the same, by runs that keep their conversation";
  assert.deepEqual(Object.fromEntries(WAYS.map((way) => [way, Object.fromEntries(COUNTS.map((what) => [what, where(way, what)]))])), {
    today: { again: ["a report is edited while it waits, by a run that keeps its conversation", EVIDENCE, TWICE], unsaid: [SHARED], hidden: [SHARED, KEEPS, "a record that is gone"] },
    // What the console can prove by itself ends no second prompt but a conversation's, and makes one where a run could not know of the answer.
    proof: { again: [EVIDENCE, "the same decision again while the answer waits for its run", TWICE], unsaid: [SHARED, KEEPS], hidden: [SHARED, KEEPS] },
    // With the asker's two facts both prompts end, and a new decision that names an answered request is lost.
    workflow: { again: ["the same decision again while the answer waits for its run"], unsaid: [SHARED, KEEPS, "an automation asks something new, and names the answered request"], hidden: [SHARED, KEEPS, "an automation asks something new, and names the answered request"] },
  });
  for (const sum of Object.values(sums)) for (const way of WAYS) assert.ok(sum[way].again <= 1 && sum[way].unsaid <= 1 && sum[way].hidden.size <= 1, "at most once in each, so the lists above are the counts");
});

test("a second message about one request needs a number of its own: a digest as its generation is said to nobody", live, async () => {
  const claims = [], told = [];
  const needs = makeNeedsPerson({ redis: { set: (...args) => (claims.push(args[0]), redis.set(...args)) }, fire: (f) => told.push(f.jobId) });
  const say = (generation) => needs.say({ event: "approval", cue: "change", jobId: "gh-1", id: `again-${tail}`, generation });
  try { assert.deepEqual([await say(0), await say(sha("another commit")), await say(1), told.length], [true, false, true, 2]); } finally { await redis.del(...claims); }
});
