import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { dayKey } from "@edgehero/pi-dispatch/budget";
import { DOLLAR_KEY_PREFIX } from "@edgehero/pi-dispatch/dollar-budget";
import { makeRedisClient, parseConnection } from "@edgehero/pi-dispatch/connection";
import { createForkStore } from "@edgehero/pi-dispatch/fork-store";
import { enqueueForgeJob, makeQueue } from "@edgehero/pi-dispatch/queue";
import { checkpointPointerKey } from "@edgehero/pi-dispatch/run-checkpoint";
import { entryQuestionDigest } from "@edgehero/pi-dispatch/pickup-file-gates";
import { makeQuestionStore, QUESTION_RECORD_PREFIX } from "@edgehero/pi-dispatch/question-record";
import { givenAwayKey, makeRecoveryEnqueuer, wasGivenAway } from "@edgehero/pi-dispatch/recovery-queue";
import { makeRecordWriter } from "@edgehero/pi-dispatch/run-history";
import { closeInbox, listInboxPublic, markState, pushSteer, registerLive, STEER_MAX_MESSAGES } from "@edgehero/pi-dispatch/steer-inbox";
import { runFailed } from "../../worker/src/failed-cli.mjs";
import { startElsewhere } from "../src/job-actions.mjs";
import { deploymentOn, servedConsole } from "./helpers/console-serve.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

/**
 * Issue #1360, what a person can do to a run, over the real console and real HTTP: for each state a run can be in, its page
 * offers a form exactly where the action's own preview takes the run, and a form pressed twice, late or by somebody who may not
 * starts nothing it should not.
 *
 * The Valkey is VALKEY_TEST_URL's database 4, which no other file takes: BullMQ's queue names are fixed, so a database of its
 * own is the isolation. No worker of pi-dispatch runs, so nothing that is queued here ever starts a run.
 */
const BASE = process.env.VALKEY_TEST_URL;
const STORE = BASE ? String(Object.assign(new URL(BASE), { pathname: "/4" })) : null;
const live = { skip: BASE ? false : "needs VALKEY_TEST_URL", timeout: 240_000 };
const MIN = 60_000, DAY = 24 * 60 * MIN;
const iso = (ms) => new Date(ms).toISOString();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let v = null;
before(async () => {
  if (STORE === null) return;
  const redis = makeRedisClient(STORE);
  await redis.flushdb();
  const queue = makeQueue(parseConnection(STORE, { failFast: true }), { name: "pi-jobs" });
  await queue.waitUntilReady();
  v = { redis, queue, held: [] };
});
after(async () => {
  if (v === null) return;
  for (const stop of v.held) await stop();
  await v.queue.close();
  await v.redis.flushdb();
  v.redis.disconnect();
});

/** A job `id` with `data`, taken by a bare Worker: done, or (`hold`) at work until the test ends. */
async function job(id, data, { hold = false } = {}) {
  const { Worker } = await import("bullmq");
  await v.queue.add(data.kind ?? "x", data, { jobId: id, attempts: 1 });
  let release;
  const held = new Promise((resolve) => (release = resolve));
  const worker = new Worker("pi-jobs", () => (hold ? held : "done"), { connection: parseConnection(STORE) });
  const stop = async () => { release(); await worker.close(); };
  // Known before the wait: a job that is never taken fails its test, and its worker is still closed at the end.
  v.held.push(stop);
  const want = hold ? "active" : "completed";
  for (let i = 0; (await (await v.queue.getJob(id)).getState()) !== want; i += 1) { assert.ok(i < 400, `${id} is not ${want}`); await sleep(25); }
  if (!hold) await stop();
  return stop;
}

const run = (over = {}) => ({ kind: "github", flow: "fix", maxCostUsd: "1.5", ...over });
const on = (label) => ({ type: "label", any: [label] });
/** The automations, each run of the matrix by its row. */
const TRIGGERS = [
  { on: on("pi"), run: run() },
  { on: on("pi:off"), run: run(), off: true },
  { on: on("pi:race"), run: run({ replicas: 2 }) },
  { on: on("pi:ask"), run: run({ awaitInput: true, resume: true }) },
  { on: on("pi:steer"), run: run({ steer: true }) },
];
const LABELS = ["pi", "pi:off", "pi:race", "pi:ask", "pi:steer"];
const data = (index = 0, over = {}) => ({ kind: "github", repo: "acme/web", target: { type: "issue", number: 516, title: "Sort exports" }, flow: "fix", trigger: { deliveryId: "d-1", sender: { login: "octo", id: 5 }, matched: { index, type: "label", label: LABELS[index] } }, ...over });

/** A deployment with `write` for a run's record and `source` for its saved session, both as a worker leaves them. */
function world({ env = [], triggers = TRIGGERS } = {}) {
  const sessions = tempDir("run-actions-sessions-");
  const dep = deploymentOn(STORE, { env: [`PI_SESSIONS_DIR=${sessions}`, ...env], triggers, prefix: "run-actions-" });
  const record = makeRecordWriter({ logsDir: dep.logsDir });
  const write = (jobId, over = {}) => record({ jobId, kind: "github", target: "acme/web#516", host: "mini1", backend: "local", flow: "fix", provider: "anthropic", model: "claude-sonnet-5-5", outcome: "completed", reason: null, exitCode: 0, attempt: 1, turns: 4, triggerIndex: 0, triggerType: "label", startedAt: iso(Date.now() - 10 * MIN), endedAt: iso(Date.now() - MIN), ...over });
  const source = async (runId, { at = Date.now() - MIN, venue = "local", base = true } = {}) => {
    const path = join(tempDir("run-actions-transcript-"), "s.jsonl");
    const entries = [{ type: "session", version: 3, id: "session", timestamp: iso(at), cwd: "/workspace" }, { type: "message", id: "u1", parentId: null, message: { role: "user", content: "task" } }, { type: "message", id: "a1", parentId: "u1", message: { role: "assistant", content: [{ type: "text", text: "TRANSCRIPT-WORDS" }] } }];
    writeFileSync(path, `${entries.map((e) => JSON.stringify(e)).join("\n")}\n`);
    // A worker gives a snapshot 5 seconds; a busy machine gets a minute here, where the time it takes is not what is asked.
    const store = createForkStore({ dir: join(sessions, ".fork-sources"), now: () => at, hostName: "mini1", checkpointLimits: { snapshotTimeoutMs: 60_000 } });
    const primed = base ? await store.primeBase({ runId, workspace: START, baseSha: START_SHA }) : { ok: true };
    assert.equal(primed.ok, true, JSON.stringify(primed));
    const got = store.publish({ runId, sessionKey: "1".repeat(32), baseSha: START_SHA, venue, piVersion: "1.2.0", transcriptPath: path });
    assert.equal(got.ok, true, JSON.stringify(got));
  };
  return { ...dep, write, source };
}

function folder({ dirty = false } = {}) {
  const dir = tempDir("run-actions-folder-");
  const git = (...args) => execFileSync("git", ["-C", dir, "-c", "user.email=t@t", "-c", "user.name=t", ...args]);
  git("init", "-q");
  writeFileSync(join(dir, "README"), "x\n");
  git("add", "README");
  git("commit", "-q", "-m", "init");
  if (dirty) writeFileSync(join(dir, "README"), "changed\n");
  return dir;
}

/** The files every saved run started from. */
const START = BASE ? folder() : null;
const START_SHA = BASE ? execFileSync("git", ["-C", START, "rev-parse", "HEAD"], { encoding: "utf8" }).trim() : null;

const has = (page, action) => page.includes(`data-action="${action}"`);
const FORK = { point: "u1:before" };

test("a finished run's page offers Run again and Fork exactly where their previews take it, in every state a run can be left in", live, async () => {
  // A day's limit, of which $24.00 is used: a run of $1.50 does not fit now, and one with no limit of its own holds none (issue #1603).
  const dep = world({ env: ["PI_DAILY_COST_USD=25"] });
  await v.redis.set(dayKey(new Date(), DOLLAR_KEY_PREFIX), "24000000");
  const local = (folderPath) => ({ kind: "local", folder: folderPath, flow: "tidy", task: "sort the exports" });
  const gone = join(tempDir("run-actions-gone-"), "nothing");
  // What the queue kept, what the record says, whether its session was saved; then what each action is expected to say.
  const states = {
    "r-ok": { data: data(), source: {}, rerun: true, fork: true },
    "r-no-session": { data: data(), rerun: true, fork: false, says: "No saved session of this run is on this host." },
    "r-no-files": { data: data(), source: { base: false }, rerun: true, fork: false, says: "the files it started from no longer are" },
    "r-expired": { data: data(), source: { at: Date.now() - 8 * DAY }, rerun: true, fork: false, says: "Session expired" },
    "r-openshell": { data: data(), source: { venue: "openshell" }, record: { backend: "openshell" }, rerun: true, fork: false, says: "A run on openshell cannot be forked." },
    "r-pull-request": { data: data(0, { target: { type: "pull_request", number: 516 } }), source: {}, rerun: true, fork: false, says: "Only a run on an issue can be forked" },
    "r-changed": { data: data(0, { flow: "other" }), source: {}, rerun: false, fork: false, says: "runs &quot;fix&quot; now" },
    "r-trigger-gone": { data: data(0, { trigger: { matched: { index: 40, type: "label", label: "pi" } } }), source: {}, rerun: false, fork: false, says: "no trigger row 41 any more" },
    "r-off": { data: data(1), source: {}, rerun: false, fork: false, says: "off" },
    "r-race": { data: data(2), source: {}, rerun: true, fork: false, says: "races several attempts at once" },
    "r-waits": { data: data(3), source: {}, rerun: true, fork: false, says: "may wait for an answer while it runs" },
    "r-command": { data: data(0, { command: "triage" }), source: {}, rerun: false, fork: false, says: "a /command run is not re-run from the console" },
    "r-reply": { data: data(0, { parkedReply: true }), source: {}, rerun: false, fork: false, says: "answered a parked run" },
    "r-data-gone": { data: null, source: {}, rerun: false, fork: false, says: "no longer holds r-data-gone" },
    "r-newer-data": { data: data(0, { dataVersion: 999 }), source: {}, rerun: false, fork: false, says: "newer pi-dispatch" },
    "r-council": { data: data(0, { purpose: "council" }), record: { purpose: "council" }, source: {}, rerun: false, fork: false, says: "is a project&#39;s council", both: true },
    "r-failed": { data: data(), record: { outcome: "failed", reason: "container-exit", exitCode: 1 }, source: {}, rerun: true, fork: true },
    "r-never-started": { data: data(), record: { outcome: "failed", reason: "container-never-started", exitCode: 125 }, source: {}, rerun: true, fork: false, says: "ended before its container started" },
    "r-refused": { data: data(), record: { outcome: "policy", reason: "over-budget", exitCode: null }, rerun: true, fork: false, says: "ended before its container started" },
    "l-clean": { data: local(folder()), record: { kind: "local", target: "exports", triggerIndex: null, triggerType: null }, rerun: true, fork: false },
    "l-dirty": { data: local(folder({ dirty: true })), record: { kind: "local", target: "exports", triggerIndex: null, triggerType: null }, rerun: false, fork: false, says: "Uncommitted changes in the folder" },
    "l-gone": { data: local(gone), record: { kind: "local", target: "exports", triggerIndex: null, triggerType: null }, rerun: false, fork: false },
  };
  // A run whose worker was lost goes on as another job, at work or in line; one put back in line is the same run again.
  for (const [id, state] of [["r-goes-on", "at work"], ["r-goes-on-later", "in line"]]) {
    states[id] = { data: data(), record: { outcome: "failed", reason: "recovery-enqueued", exitCode: null }, source: {}, rerun: false, fork: false, says: `${id} goes on as ${id}.r1, which is ${state}, so nothing new starts from it now`, both: true };
    if (state === "at work") await job(`${id}.r1`, data(0, { recoveryOf: id }), { hold: true });
  }
  states["r-in-line"] = { data: data(), source: {}, rerun: false, fork: false, says: "r-in-line is in line again, so nothing new starts from it now", both: true };
  for (const [id, s] of Object.entries(states)) {
    if (s.data !== null) await job(id, s.data);
    dep.write(id, s.record);
    if (s.source) await dep.source(id, s.source);
  }
  await v.queue.add("github", data(0, { recoveryOf: "r-goes-on-later" }), { jobId: "r-goes-on-later.r1", delay: DAY });
  await v.queue.pause();
  await (await v.queue.getJob("r-in-line")).retry("completed");
  const c = await servedConsole(dep);
  try {
    const judge = async ([id, s]) => {
      // A page whose reads were cut short says that the preview says what a run holds, and is loaded again: a busy machine is not what is asked here.
      let page = await c.page(id);
      for (let i = 0; i < 5 && page.includes("The preview says what it holds."); i += 1) page = await c.page(id);
      const rerun = await c.preview("rerun", { jobId: id });
      const fork = await c.preview("run-fork", { jobId: id, ...FORK });
      const said = `${id}: rerun ${rerun.status} ${rerun.status === 200 ? "" : rerun.text.slice(0, 300)}; fork ${fork.status} ${fork.status === 200 ? "" : fork.text.slice(0, 300)}`;
      assert.deepEqual([rerun.status === 200, fork.status === 200], [s.rerun, s.fork], said);
      assert.deepEqual([has(page, "rerun"), has(page, "run-fork")], [s.rerun, s.fork], `the page, ${said}`);
      assert.equal(page.includes('href="#run-fork"') && !s.fork, false, `${id}: no way to a form that is not there`);
      if (s.says) assert.ok(page.includes(s.says), `${id}: its page says why: ${s.says}`);
      // One sentence for both, the same on the page and in both refusals.
      if (s.both) for (const got of [rerun, fork]) assert.ok(got.json.error.includes(s.says.replace("&#39;", "'")), `${id}: ${got.text.slice(0, 300)}`);
      // What a form says a run holds is what its preview says it holds.
      for (const [part, got] of [["rerun", rerun], ["fork", fork]]) if (got.status === 200) {
        const held = new RegExp(`id="p-wra-${part}".*?<dt>Reserves</dt><dd><span>(.*?)</span>`, "s").exec(page)?.[1];
        assert.ok(held && got.json.html.toLowerCase().includes(held.toLowerCase().replace(/\.$/, "")), `${id} ${part}: ${held}`);
        assert.equal(held.includes("Now $24.00 of today&#39;s $25.00 for the whole deployment is used or held, so it does not fit: the worker would refuse it."), s.data.kind === "github", `${id} ${part}: ${held}`);
      }
      assert.ok(!page.includes("TRANSCRIPT-WORDS"), `${id}: a fork's points carry no word of the session`);
      // A finished run takes no message, on its page and from the action.
      assert.equal(has(page, "steer"), false, id);
      assert.notEqual((await c.preview("steer", { jobId: id, mode: "steer", text: "hello" })).status, 200, id);
      // Nobody but an operator is offered either, and the actions are not theirs.
      for (const role of ["viewer", "agent"]) {
        const theirs = await c.page(id, role);
        assert.deepEqual([has(theirs, "rerun"), has(theirs, "run-fork"), /p-wra-(?:rerun|fork|states)/.test(theirs)], [false, false, false], `${id} for ${role}`);
      }
    };
    const all = Object.entries(states);
    for (let i = 0; i < all.length; i += 4) await Promise.all(all.slice(i, i + 4).map(judge));
  } finally {
    await (await v.queue.getJob("r-in-line")).remove();
    await v.queue.resume();
    await c.stop();
  }
});

/** The body of each form of `action` on a page. */
const formsOf = (page, action) => [...page.matchAll(new RegExp(`<form[^>]*data-action="${action}"[^>]*>(.*?)</form>`, "gs"))].map((m) => m[1]);
let messages = 0;
const messageId = () => (messages += 1).toString(16).padStart(32, "0");
const push = async (runId, id = messageId(), text = "WORDS-OF-ONE-MESSAGE") => {
  const got = await pushSteer({ redis: v.redis, runId, entry: { v: 1, id, mode: "steer", source: "console", author: { kind: "operator", by: "alice" }, text, at: Date.now() } });
  assert.equal(got.error, undefined, JSON.stringify(got));
  return id;
};

test("a run's page takes a message, and lets one be withdrawn, exactly where the actions do", live, async () => {
  const dep = world();
  const steering = (over = {}) => data(4, { steer: true, ...over });
  await job("s-open", steering(), { hold: true });
  await registerLive({ redis: v.redis, runId: "s-open", host: "mini1" });
  await job("s-not-open", steering(), { hold: true });
  await job("s-not-armed", data(), { hold: true });
  await job("s-full", steering(), { hold: true });
  await registerLive({ redis: v.redis, runId: "s-full", host: "mini1" });
  for (let i = 0; i < STEER_MAX_MESSAGES; i += 1) await push("s-full");
  // A run that went on as another job after its worker was lost: a message to the first reaches the second.
  await job("s-first", steering());
  dep.write("s-first", { outcome: "failed", reason: "recovery-enqueued", exitCode: null });
  await job("s-first.r1", steering({ recoveryOf: "s-first" }), { hold: true });
  await registerLive({ redis: v.redis, runId: "s-first", host: "mini1" });
  await job("s-done", steering());
  dep.write("s-done");
  await v.queue.add("github", steering(), { jobId: "s-queued", delay: DAY });
  const kept = {};
  for (const state of ["queued", "written", "delivered", "late", "withdrawn"]) {
    kept[state] = await push("s-open");
    if (state !== "queued") await markState({ redis: v.redis, runId: "s-open", id: kept[state], from: ["queued"], to: state, ...(state === "delivered" ? { readAt: Date.now() } : {}) });
  }
  const c = await servedConsole(dep);
  try {
    const takes = { "s-open": true, "s-first.r1": true, "s-first": true, "s-not-open": "It takes no message now", "s-not-armed": "Not steer-armed", "s-done": null, "s-queued": null };
    for (const [id, expected] of Object.entries(takes)) {
      const page = await c.page(id);
      const got = await c.preview("steer", { jobId: id, mode: "followUp", text: "hello" });
      assert.equal(got.status === 200, expected === true, `${id}: ${got.text.slice(0, 300)}`);
      assert.equal(formsOf(page, "steer").length, expected === true ? 1 : 0, `${id}: one form, or none`);
      if (typeof expected === "string") assert.ok(page.includes(expected), `${id}: its page says why`);
      for (const role of ["viewer", "agent"]) assert.equal(formsOf(await c.page(id, role), "steer").length, 0, `${id} for ${role}`);
    }
    // The room of an inbox is judged as the message is sent, so the page says it before anybody writes one.
    // A page has a bound on its reads, and on a busy machine one of them may not be in it: then the page says that, and the next has it.
    let full = await c.page("s-full");
    for (let i = 0; i < 5 && !full.includes("Its inbox is full"); i += 1) full = await c.page("s-full");
    assert.ok(full.includes("Its inbox is full") && formsOf(full, "steer").length === 0);
    const { ticket } = (await c.preview("steer", { jobId: "s-full", mode: "steer", text: "one more" })).json;
    assert.match((await c.confirm("steer", { ticket })).text, /inbox is full/);

    const page = await c.page("s-open");
    for (const [state, id] of Object.entries(kept)) {
      const offered = formsOf(page, "steer-withdraw").some((form) => form.includes(id));
      const got = await c.preview("steer-withdraw", { jobId: "s-open", id });
      const took = got.status === 200 && typeof got.json.ticket === "string";
      assert.deepEqual([offered, took], [["queued", "written"].includes(state), ["queued", "written"].includes(state)], `${state}: ${got.text.slice(0, 200)}`);
    }
    // Issue #1603: who sent each and when pi read the one it read, an operator's alone.
    assert.match(page, /by <b>alice<\/b>/);
    assert.deepEqual([page.split("pi read it <time").length - 1, page.includes("was not recorded")], [1, false], "one message was read, and when");
    for (const role of ["viewer", "agent"]) assert.doesNotMatch(await c.page("s-open", role), /alice|pi read it/, role);
    for (const role of ["operator", "viewer", "agent"]) assert.ok(!(await c.page("s-open", role)).includes("WORDS-OF-ONE-MESSAGE"), `${role}: no message's words on the page`);
  } finally {
    await c.stop();
  }
});

test("a run whose machine went away is started again on another one: it leaves that machine's line first, once, and is put back where nothing new starts", live, async () => {
  const dep = world();
  const away = makeQueue(parseConnection(STORE, { failFast: true }), { name: "pi-jobs@build3" });
  v.held.push(async () => { await away.obliterate({ force: true }); await away.close(); });
  const wait = async (id, n) => {
    const target = { type: "issue", number: n, title: "Sort exports" };
    await job(id, data(0, { target }));
    dep.write(id, { outcome: "failed", reason: "recovery-enqueued", exitCode: null, target: `acme/web#${n}` });
    await away.add("github", data(0, { target, recoveryOf: id, recovery: 1 }), { jobId: `${id}.r1`, attempts: 1 });
    await v.redis.set(checkpointPointerKey(id), JSON.stringify({ v: 1, host: "build3", hostQueue: "pi-jobs@build3", seq: 1, attempt: 1, at: 1_000, jobDir: "job-abc" }));
  };
  await wait("a-one", 901); await wait("a-back", 902); await wait("a-none", 903);
  const c = await servedConsole(dep);
  const ask = (jobId, host = "build3") => c.preview("start-elsewhere", { jobId, host });
  const inLine = async () => (await v.queue.getJobs(["waiting"])).filter((j) => /^acme\/web$/.test(j.data.repo) && [901, 902, 903].includes(j.data.target.number)).map((j) => j.data.target.number);
  try {
    // Nothing else starts from it, and it leaves only the machine that has it.
    assert.match((await c.preview("rerun", { jobId: "a-one" })).text, /goes on as a-one\.r1, which is in line/);
    assert.match((await ask("a-one", "mini1")).text, /does not wait for mini1 any more/);
    assert.equal((await ask("a-one", "../x")).status, 400);
    const first = await ask("a-one"), second = await ask("a-one");
    assert.match(first.text, /What it had done on build3 is not used/);
    assert.match(first.text, /If build3 is only cut off, it may still be at work on it\. That is paid too, and stops once build3 is back/);
    assert.equal(await v.redis.get(givenAwayKey("a-one")), null, "a preview gives nothing away");
    assert.equal(first.json.paid, true);
    assert.ok(await away.getJob("a-one.r1"), "a preview moves nothing");
    const [one, two] = await Promise.all([first, second].map((p) => c.confirm("start-elsewhere", { ticket: p.json.ticket })));
    assert.deepEqual([one.status, two.status].sort(), [200, 409], `${one.text} ${two.text}`);
    assert.deepEqual([await inLine(), await away.getJob("a-one.r1"), await v.redis.get(checkpointPointerKey("a-one"))], [[901], undefined, null]);
    // That machine was only cut off: its container ends there, and its worker asks for the recovery again.
    const made = (await v.queue.getJob("a-one")).timestamp;
    assert.equal(await wasGivenAway(v.redis, { id: "a-one", data: {}, attemptsStarted: 0, timestamp: made }), true);
    assert.equal(await wasGivenAway(v.redis, { id: "a-one", data: {}, attemptsStarted: 0, timestamp: made + 1 }), false, "delivered again it is a new job");
    const enqueue = makeRecoveryEnqueuer({ redis: v.redis, queues: { shared: () => v.queue, host: () => away } });
    const lost = await v.queue.getJob("a-one"), pointer = { v: 1, host: "build3", hostQueue: "pi-jobs@build3", seq: 2, attempt: 1, at: 2_000, jobDir: "job-abc" };
    assert.deepEqual([await enqueue({ job: { id: lost.id, name: lost.name, data: { ...lost.data, recover: true }, timestamp: lost.timestamp, attemptsStarted: lost.attemptsStarted }, cause: "infra", pointer }), await away.getJob("a-one.r1")], [{ enqueued: false, reason: "given-away" }, undefined]);
    // Its machine took it up again between the preview and the confirm.
    const late = await ask("a-back");
    const { Worker } = await import("bullmq");
    const worker = new Worker("pi-jobs@build3", null, { connection: parseConnection(STORE) });
    const took = await worker.getNextJob("t");
    const refused = await c.confirm("start-elsewhere", { ticket: late.json.ticket });
    assert.deepEqual([took.id, refused.status, await inLine()], ["a-back.r1", 409, [901]], refused.text);
    assert.equal(await v.redis.get(givenAwayKey("a-back")), null, "it goes on there, so nothing stops it");
    await took.moveToCompleted("ok", "t", false); await worker.close();
    // The queue takes the new run as a second one of the same work: the old one stands in line as it did.
    await enqueueForgeJob(v.queue, "github", data(0, { target: { type: "issue", number: 903, title: "Sort exports" }, trigger: { deliveryId: "d-903", sender: { login: "octo", id: 5 }, matched: { index: 0, type: "label", label: "pi" } } }));
    const none = await ask("a-none");
    const got = await c.confirm("start-elsewhere", { ticket: none.json.ticket });
    assert.equal(got.status, 409, got.text);
    const back = await away.getJob("a-none.r1");
    assert.deepEqual([await back.getState(), back.data.recoveryOf, (await inLine()).sort()], ["waiting", "a-none", [901, 903]]);
    assert.notEqual(await v.redis.get(checkpointPointerKey("a-none")), null, "what it had done is still kept");
    assert.equal(await v.redis.get(givenAwayKey("a-none")), null);
    // Whether it left the line got no answer: nothing new starts, so nothing may stop the machine that has it.
    const deaf = (...args) => { const queue = makeQueue(...args); queue.remove = async () => { throw new Error("timed out"); }; return queue; };
    const lostAnswer = await startElsewhere({ jobId: "a-none", leaves: { jobId: "a-none.r1", queue: "pi-jobs@build3", lost: { jobId: "a-none", starts: 2 } } }, { url: STORE, queueFn: deaf, enqueueFn: () => assert.fail("nothing is started") });
    assert.deepEqual([lostAnswer.partial, await v.redis.get(givenAwayKey("a-none"))], [true, null]);
    // An add that nobody confirmed may have landed: two runs of one task is the worse end, so the old one stays out.
    const asked = { jobId: "a-none", leaves: { jobId: "a-none.r1", queue: "pi-jobs@build3", lost: { jobId: "a-none", starts: 2 } } };
    const unsure = { invalid: "it may have been added", partial: true };
    assert.deepEqual(await startElsewhere(asked, { url: STORE, enqueueFn: async () => unsure }), unsure);
    assert.deepEqual([await away.getJob("a-none.r1"), JSON.parse(await v.redis.get(givenAwayKey("a-none")))], [undefined, { job: "a-none", at: null, starts: 2 }]);
    // Who looks along reads whom they can ask: the operators, and no other token of this console.
    const home = (await c.ask("/", { cookie: c.cookies.viewer })).text;
    assert.match(home, /ask the-operator/);
    assert.ok(!home.includes("the-agent"));
    for (const role of ["viewer", "agent"]) assert.equal((await c.preview("start-elsewhere", { jobId: "a-none", host: "build3" }, { cookie: c.cookies[role] })).status, 403, role);
  } finally {
    await c.stop();
  }
});

test("the question a run asked is withdrawn from its page exactly where the action takes it, and an answer in line is taken back there", live, async () => {
  const ASKS = { on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix", resume: true, awaitInput: true } };
  // The second starts a run of its own with the answer, and saves no conversation.
  const FRESH = { on: on("pi:new"), run: { kind: "github", flow: "fix", awaitInput: true } };
  const dep = world({ triggers: [ASKS, FRESH] });
  const store = makeQuestionStore({ redis: v.redis });
  const at = Date.now() - 5 * MIN;
  const asks = async (runId, number, mode = "resume") => {
    const target = { type: "issue", number };
    await job(runId, { kind: "github", repo: "acme/web", target: { ...target, title: "Sort exports" }, flow: "fix", resume: true, awaitInput: true, trigger: { event: "issue_comment", action: "created", deliveryId: "d", sender: { login: "octo", id: 5 }, comment: { body: "@pi" }, matched: { index: 0, type: "comment", phrase: "@pi" } } });
    const got = await store.publish({ kind: "github", repo: "acme/web", target, flow: "fix", key: "limit", cue: "decision", options: "free-text", mode, ...(mode === "fresh" ? { continueJob: { kind: "github", repo: "acme/web", target, flow: "fix", awaitInput: true, trigger: { matched: { index: 1, type: "label", label: "pi:new" } } } } : {}), runId, at, text: "Per key or per account?", triggerIndex: mode === "fresh" ? 1 : 0, configDigest: entryQuestionDigest(mode === "fresh" ? FRESH : ASKS), host: "mini1", sessionKey: createHash("sha256").update(runId).digest("hex").slice(0, 32), queue: "pi-jobs" });
    assert.equal(got.ok, true, JSON.stringify(got));
    dep.write(runId, { target: `acme/web#${number}`, reason: "awaiting-input", question: { id: got.record.id, generation: got.record.generation, role: "ask", mode, cue: "decision" } });
    return got.record;
  };
  const by = { at: at + MIN, actor: { kind: "operator", id: "a".repeat(64) }, decisionId: "answer-1" };
  const states = {
    open: [{}, true],
    answered: [{ state: "answered", answer: by }, true],
    claimed: [{ state: "claimed", answer: { ...by, claimedAt: Date.now() - MIN, continuation: "q-claimed-next" } }, false],
    lost: [{ state: "claimed", answer: { ...by, claimedAt: Date.now() - MIN, continuation: "q-nowhere" } }, true, "fresh"],
    withdrawn: [{ state: "withdrawn", closed: { at: at + MIN, cause: "operator" } }, false],
    superseded: [{ state: "superseded", closed: { at: at + MIN, cause: "flow" } }, false],
    expired: [{ state: "expired", closed: { at: at + MIN, cause: "expiry" } }, false],
  };
  const records = {};
  let number = 900;
  for (const [name, [over, , mode]] of Object.entries(states)) {
    records[name] = await asks(`q-${name}`, (number += 1), mode);
    const key = `${QUESTION_RECORD_PREFIX}${records[name].id}`;
    await v.redis.set(key, JSON.stringify({ ...JSON.parse(await v.redis.get(key)), ...over }));
  }
  await job("q-claimed-next", data());
  dep.write("q-claimed-next", { target: "acme/web#903" });
  const inLine = await asks("q-in-line", 950);
  const c = await servedConsole(dep);
  try {
    for (const [name, [, takes]] of Object.entries(states)) {
      const { id, generation } = records[name];
      const page = await c.page(`q-${name}`);
      const got = await c.preview("question-withdraw", { questionId: id, generation });
      const said = `${name}: ${got.status} ${got.text.slice(0, 200)}`;
      assert.equal(got.status === 200, takes, said);
      assert.equal(formsOf(page, "question-withdraw").some((form) => form.includes(id)), takes, `the page, ${said}`);
      assert.ok(page.includes('id="p-wra-question"') && page.includes("Open its task"), `${name}: its card, and the way to its task`);
      for (const role of ["viewer", "agent"]) {
        const theirs = await c.page(`q-${name}`, role);
        assert.deepEqual([formsOf(theirs, "question-withdraw").length, theirs.includes("Per key or per account?")], [0, false], `${name} for ${role}`);
      }
    }
    // Answered from here: its job waits in line, no worker took it, and the asking run's page takes it back.
    const answered = await c.preview("parked-answer", { jobId: "q-in-line", text: "Per account" });
    assert.equal(answered.status, 200, answered.text);
    const sent = await c.confirm("parked-answer", { ticket: answered.json.ticket });
    assert.equal(sent.status, 200, sent.text);
    const page = await c.page("q-in-line");
    const [form] = formsOf(page, "answer-withdraw");
    assert.ok(form, "Withdraw stands on the asking run's own page");
    const jobId = /name="jobId" value="([^"]+)"/.exec(form)[1], queue = /name="queue" value="([^"]+)"/.exec(form)?.[1];
    assert.ok(!(await c.page("q-in-line", "viewer")).includes("the-operator"), "who sent it is an operator's to read");
    const back = await c.preview("answer-withdraw", { jobId, queue });
    assert.equal(back.status, 200, back.text);
    assert.equal((await c.confirm("answer-withdraw", { ticket: back.json.ticket })).status, 200);
    assert.equal(formsOf(await c.page("q-in-line"), "answer-withdraw").length, 0);
    assert.equal(JSON.parse(await v.redis.get(`${QUESTION_RECORD_PREFIX}${inLine.id}`)).state, "open", "the question asks again");
    // Its question closed or was asked again between the preview and the Confirm: the words a new preview says, and no job.
    let next = 960;
    for (const [mode, name] of [["resume", "parked-answer"], ["fresh", "question-answer"]]) {
      const bodyOf = (runId, record) => (name === "parked-answer" ? { jobId: runId, text: "Per account" } : { questionId: record.id, generation: record.generation, text: "Per account" });
      const moves = {
        withdrawn: { state: "withdrawn", closed: { at: at + MIN, cause: "operator" } },
        answered: { state: "answered", answer: by },
        replaced: { state: "superseded", closed: { at: at + MIN, cause: "flow" } },
        "asked again": { generation: 2, askedRunId: "q-another-ask", runs: ["q-another-ask"] },
      };
      for (const [what, over] of Object.entries(moves)) {
        const runId = `late-${mode}-${what.replace(" ", "-")}`;
        const record = await asks(runId, (next += 1), mode);
        const first = await c.preview(name, bodyOf(runId, record));
        assert.equal(first.status, 200, `${runId}: ${first.text.slice(0, 300)}`);
        const key = `${QUESTION_RECORD_PREFIX}${record.id}`;
        const kept = JSON.parse(await v.redis.get(key));
        await v.redis.set(key, JSON.stringify({ ...kept, ...over, ...(over.runs ? { runs: [...kept.runs, ...over.runs] } : {}) }));
        const late = await added(() => c.confirm(name, { ticket: first.json.ticket }));
        const anew = await c.preview(name, bodyOf(runId, record));
        assert.equal(anew.status, 400, `${runId}: ${anew.text.slice(0, 200)}`);
        assert.deepEqual([late.got.status, late.jobs.length, late.got.json.error], [409, 0, anew.json.error], runId);
      }
      // Two people answer it in the same moment, each with a preview of their own: one answer goes, and the other is told of it.
      const runId = `twice-${mode}`;
      const record = await asks(runId, (next += 1), mode);
      const tickets = [];
      for (let i = 0; i < 2; i += 1) tickets.push((await c.preview(name, bodyOf(runId, record))).json.ticket);
      const both = await added(() => Promise.all(tickets.map((ticket) => c.confirm(name, { ticket }))));
      const other = both.got.find((g) => g.status !== 200);
      assert.deepEqual([both.got.map((g) => g.status).sort(), both.jobs.length], [[200, 409], 1], `${runId}: ${other?.text}`);
      assert.ok(other.json.error.includes(both.jobs[0][0]), `${runId}: ${other.json.error}`);
    }
  } finally {
    await c.stop();
  }
});

const queued = async () => new Map((await v.queue.getJobs(["waiting", "delayed", "prioritized", "paused"])).map((j) => [String(j.id), j.data]));
/** What a confirm added to the queue, by job id. */
async function added(act) {
  const was = await queued();
  const got = await act();
  return { got, jobs: [...await queued()].filter(([id]) => !was.has(id)) };
}

test("a form pressed twice at once, late, over a cap or by somebody else starts nothing it should not", live, async () => {
  const dep = world({ env: ["PI_DAILY_COST_USD=1"] });
  let number = 700;
  const ended = async (id, over = {}) => { await job(id, data(0, { target: { type: "issue", number: (number += 1), title: "Sort exports" }, ...over })); dep.write(id, { target: `acme/web#${number}` }); await dep.source(id); };
  const c = await servedConsole(dep);
  const ticketOf = async (name, body) => { const got = await c.preview(name, body); assert.equal(got.status, 200, `${name}: ${got.text.slice(0, 300)}`); return got.json.ticket; };
  const statuses = (answers) => answers.map((a) => a.status).sort();
  try {
    // One ticket confirmed twice at the same moment, then two previews of one run confirmed at the same moment.
    for (const [name, body] of [["rerun", {}], ["run-fork", FORK]]) {
      await ended(`t-same-${name}`);
      const ticket = await ticketOf(name, { jobId: `t-same-${name}`, ...body });
      const one = await added(() => Promise.all([c.confirm(name, { ticket }), c.confirm(name, { ticket })]));
      assert.deepEqual([statuses(one.got), one.jobs.length], [[200, 409], 1], `${name}: a ticket is used once`);
      await ended(`t-two-${name}`);
      const tickets = [await ticketOf(name, { jobId: `t-two-${name}`, ...body }), await ticketOf(name, { jobId: `t-two-${name}`, ...body })];
      const two = await added(() => Promise.all(tickets.map((t) => c.confirm(name, { ticket: t }))));
      // Each is held to the queue's 10-minute window: a re-run for its target and flow, a fork for the very same fork.
      assert.deepEqual([statuses(two.got), two.jobs.length], [[200, 409], 1], `${name}: two previews`);
      const why = two.got.find((g) => g.status === 409).json.error;
      assert.ok(why.includes(`(job ${two.jobs[0][0]})`) && /within the last 10 minutes/.test(why), `${name}: the second says why: ${why}`);
    }
    // Another fork of the same run goes through: another message, model or thinking level. The same one does not.
    const like = { jobId: "t-two-run-fork", ...FORK, message: "SECRET-WORDS <b>of mine</b>" };
    const others = [like, { ...like, message: "SECRET-WORDS, others" }, { ...like, provider: "anthropic", model: "claude-opus-5-6" }, { ...like, thinking: "high" }];
    const forks = [];
    for (const body of others) {
      const one = await added(async () => c.confirm("run-fork", { ticket: await ticketOf("run-fork", body) }));
      assert.deepEqual([one.got.status, one.jobs.length], [200, 1], `${JSON.stringify(body)}: ${one.got.text.slice(0, 300)}`);
      forks.push(one.jobs[0]);
    }
    assert.equal(new Set(forks.map(([, d]) => d.fork.id)).size, others.length);
    const shown = await c.preview("run-fork", like);
    assert.ok(shown.json.html.includes("SECRET-WORDS &lt;b&gt;of mine&lt;/b&gt;"), "the preview shows the message, escaped, to who typed it");
    assert.ok(shown.json.html.includes(forks[0][0]) && /already queued/.test(shown.json.html), `and that this very fork is in line: ${shown.json.html}`);
    const again = await added(() => c.confirm("run-fork", { ticket: shown.json.ticket }));
    assert.deepEqual([again.got.status, again.jobs.length], [409, 0]);
    const keys = await v.redis.keys("*");
    assert.ok(keys.some((key) => key.includes(":fork:")) && !keys.some((key) => /SECRET|of mine/.test(key)), "no key holds a word of a message");
    assert.ok(!c.out().includes("SECRET-WORDS"), "nor does the console's log");
    // One taken out of the line leaves nothing in the way of the next.
    await (await v.queue.getJob(forks[0][0])).remove();
    const next = await added(async () => c.confirm("run-fork", { ticket: await ticketOf("run-fork", like) }));
    assert.deepEqual([next.got.status, next.jobs.length], [200, 1], next.got.text.slice(0, 300));
    // The automation changed, was switched off or went away between the preview and the Confirm.
    for (const [what, entries] of [["changed", [{ on: on("pi"), run: run({ flow: "other" }) }]], ["narrower", [{ on: on("pi"), run: run({ maxCostUsd: "0.1" }) }]], ["off", [{ on: on("pi"), run: run(), off: true }]], ["gone", []]]) {
      for (const [name, body] of [["rerun", {}], ["run-fork", FORK]]) {
        dep.writeTriggers(TRIGGERS);
        const id = `t-${what}-${name}`;
        await ended(id);
        const ticket = await ticketOf(name, { jobId: id, ...body });
        dep.writeTriggers(entries);
        const late = await added(() => c.confirm(name, { ticket }));
        assert.deepEqual([late.got.status, late.jobs.length], [409, 0], `${name}: its automation is ${what}: ${late.got.text.slice(0, 200)}`);
      }
    }
    dep.writeTriggers(TRIGGERS);
    // The run itself is put back in line (a Retry of a failed one) between the preview and the Confirm.
    for (const [name, body] of [["rerun", {}], ["run-fork", FORK]]) {
      const id = `t-requeued-${name}`;
      await ended(id);
      const ticket = await ticketOf(name, { jobId: id, ...body });
      await (await v.queue.getJob(id)).retry("completed");
      const late = await added(() => c.confirm(name, { ticket }));
      assert.deepEqual([late.got.status, late.jobs.length], [409, 0], `${name}: ${late.got.text.slice(0, 200)}`);
      assert.ok(late.got.json.error.startsWith(`${id} is in line again, so nothing new starts from it now`), `${name}: ${late.got.json.error}`);
    }
    // A cap for today below what one run holds.
    await ended("t-cap");
    const cap = await c.preview("rerun", { jobId: "t-cap" });
    // Its preview names what it holds, and the worker judges the window as it starts: nothing here is a second budget check.
    assert.deepEqual([cap.status, cap.json.paid, cap.json.reserve.dollarsMicros], [200, true, 1_500_000]);
    assert.match(cap.json.html, /holds 1 job slot and \$1\.50? \(the per-job cap\) in each dollar window that applies/);
    // A message whose run ended, and one whose run went on as another job, before its Confirm.
    await job("t-steer", data(4, { steer: true }), { hold: true });
    await registerLive({ redis: v.redis, runId: "t-steer", host: "mini1" });
    const [first, second] = [await ticketOf("steer", { jobId: "t-steer", mode: "steer", text: "one" }), await ticketOf("steer", { jobId: "t-steer", mode: "steer", text: "two" })];
    const both = await Promise.all([first, first, second].map((ticket) => c.confirm("steer", { ticket })));
    assert.deepEqual([statuses(both), (await listInboxPublic({ redis: v.redis, runId: "t-steer" })).entries.length], [[200, 200, 409], 2]);
    const last = await ticketOf("steer", { jobId: "t-steer", mode: "steer", text: "three" });
    await closeInbox({ redis: v.redis, runId: "t-steer" });
    const closed = await c.confirm("steer", { ticket: last });
    assert.deepEqual([closed.status, closed.json.error], [409, "Nothing was sent: the run has finished and its inbox is closed"]);
    assert.equal((await c.preview("steer", { jobId: "t-steer", mode: "steer", text: "four" })).status, 400);
    // Everybody who is not an operator, on every one of them, and another person's ticket.
    await ended("t-who");
    const bodies = { rerun: { jobId: "t-who" }, "run-fork": { jobId: "t-who", ...FORK }, steer: { jobId: "s-open", mode: "steer", text: "hello" }, "steer-withdraw": { jobId: "s-open", id: messageId() }, "parked-answer": { jobId: "q-open", text: "yes" }, "answer-withdraw": { jobId: "q-open" }, "question-withdraw": { questionId: "a".repeat(64), generation: 1 } };
    for (const [name, body] of Object.entries(bodies)) {
      for (const [who, over] of [["nobody", { cookie: null }], ["viewer", { cookie: c.cookies.viewer }], ["agent", { cookie: c.cookies.agent }], ["agent's bearer", { cookie: null, headers: { authorization: `Bearer ${c.tokens.agent}` } }]]) {
        // With the operator's own fresh ticket in hand, where there is one to have.
        const ticket = name === "rerun" || name === "run-fork" ? await ticketOf(name, body) : "none";
        const got = await added(() => Promise.all([c.preview(name, body, over), c.confirm(name, { ticket }, over)]));
        assert.ok(got.got.every((g) => g.status !== 200) && got.jobs.length === 0, `${name} by ${who}: ${statuses(got.got)}`);
      }
    }
  } finally {
    await c.stop();
  }
});

// Issue #1885: the failed jobs from a terminal, as `pi-dispatch failed` and a session run it against the served console.
const PRIVATE = "PRIVATE words of a failure";
let fc, fdep, queue;
/** When the oldest of them failed, and a day between it and the others. */
const OLD = Date.now() - 40 * DAY, BETWEEN = iso(Date.now() - 20 * DAY).slice(0, 10);

const issue = (number, over = {}) => ({ kind: "github", repo: "acme/web", target: { type: "issue", number }, flow: "fix", ...over });
/** Jobs that ran and failed, and the records a worker would have written of them. */
async function failed(jobs) {
  const { Worker } = await import("bullmq");
  for (const [id, data] of jobs) await queue.add(data.kind, data, { jobId: id, attempts: 1 });
  const worker = new Worker("pi-jobs", async () => { throw new Error(PRIVATE); }, { connection: parseConnection(STORE) });
  for (const [id] of jobs) for (let i = 0; i < 400 && (await (await queue.getJob(id)).getState()) !== "failed"; i += 1) await sleep(25);
  await worker.close();
  for (const [id, data] of jobs) record(id, data, "failed", { reason: "worker-error" });
}
const record = (jobId, data, outcome, over = {}) => makeRecordWriter({ logsDir: fdep.logsDir })({ jobId, kind: data.kind, target: data.kind === "local" ? "local:site" : `${data.repo}#${data.target.number}`, flow: data.flow, host: "mini1", backend: "local", provider: "openai", model: "gpt-6-luna", outcome, startedAt: new Date(Date.now() - 5_000).toISOString(), endedAt: new Date().toISOString(), ...over });
/** The job as if it had failed at `ms`. */
async function failedAt(id, ms) { await v.redis.hset(`bull:pi-jobs:${id}`, "finishedOn", ms); await v.redis.zadd("bull:pi-jobs:failed", ms, id); }
const ids = async () => (await queue.getFailed(0, 500)).map((j) => j.id).sort();
const rows = () => readdirSync(join(fdep.logsDir, "console-audit")).sort().flatMap((f) => readFileSync(join(fdep.logsDir, "console-audit", f), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l))).filter((r) => r.kind === "failed-remove-all");
async function cli(args, { role = "agent", ask = async () => assert.fail("nobody is asked") } = {}) {
  const out = [], err = [];
  const code = await runFailed([...args, "--console", fc.address], { env: { PI_CONSOLE_TOKEN: fc.tokens[role] }, out: (l) => out.push(l), err: (l) => err.push(l), deps: { ask, envTrust: () => null } });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

/** The failed jobs of a deployment of their own, on this file's database once it is empty again. */
async function failedDeployment() {
  await v.redis.flushdb();
  fdep = deploymentOn(STORE, { prefix: "failed-jobs-", triggers: [{ on: { type: "label", any: ["pi:new"] }, run: { kind: "github", flow: "fix" } }] });
  queue = makeQueue(parseConnection(STORE, { failFast: true }), { name: "pi-jobs" });
  await failed([["gh-done", issue(1)], ["gh-open", issue(2)], ["gh-moved", issue(3)], ["gh-old", issue(4)], ["local-site", { kind: "local", folder: "/srv/site", flow: "tidy", task: "t" }]]);
  await failedAt("gh-old", OLD);
  // A later run of the first one's work completed; one that only started before the failure, or failed too, did not do it.
  record("gh-later", issue(1), "completed", { startedAt: new Date(Date.now() + 60_000).toISOString(), endedAt: new Date(Date.now() + 120_000).toISOString() });
  record("gh-earlier", issue(2), "completed", { startedAt: iso(OLD - DAY), endedAt: iso(OLD) });
  record("gh-again", issue(3), "failed", { startedAt: new Date(Date.now() + 60_000).toISOString(), endedAt: new Date(Date.now() + 120_000).toISOString() });
  fc = await servedConsole(fdep);
  v.held.push(() => fc.stop(), () => queue.close());
  fc.address = `127.0.0.1:${/pi-dispatch console on http:\/\/[^:]+:(\d+)\//.exec(fc.out())[1]}`;
}

test("a viewer's token reads no list and removes nothing, and an agent reads each job with the later run that did it", live, async () => {
  await failedDeployment();
  assert.equal((await fc.ask("/api/failed")).status, 401);
  assert.equal((await fc.ask("/api/failed", { cookie: fc.cookies.viewer })).status, 403);
  for (const body of [{}, { replaced: true }, { jobIds: ["gh-open"] }]) assert.equal((await fc.preview("remove-all-failed", body, { cookie: fc.cookies.viewer })).status, 403);
  const no = await cli(["list"], { role: "viewer" });
  assert.equal(no.code, 1);
  assert.match(no.err, /viewer's token/);
  assert.equal((await fc.ask("/api/failed?queue=x", { cookie: fc.cookies.agent })).status, 400);

  const got = await fc.ask("/api/failed", { cookie: fc.cookies.agent });
  assert.equal(got.status, 200, got.text);
  assert.ok(!got.text.includes("PRIVATE"), "the words of a failure stay on the run's page");
  assert.equal(got.text, (await fc.ask("/api/failed", { cookie: fc.cookies.operator })).text, "one list for both roles");
  const of = Object.fromEntries(got.json.jobs.map((j) => [j.id, j]));
  assert.equal(got.json.count, 5);
  assert.equal(got.json.jobs.at(-1).id, "gh-old", "the newest failure first");
  const { failedAt: when, ...done } = of["gh-done"];
  assert.ok(Math.abs(Date.parse(when) - Date.now()) < 240_000);
  assert.deepEqual(done, { id: "gh-done", queue: "pi-jobs", kind: "github", item: "acme/web#1", flow: "fix", reason: "worker-error", attempts: 1, laterRun: "gh-later" });
  assert.deepEqual([of["gh-open"].laterRun, of["gh-moved"].laterRun, of["gh-old"].laterRun], [null, null, null]);
  assert.deepEqual([of["local-site"].item, of["local-site"].flow, of["gh-old"].failedAt], ["local:site", "tidy", iso(OLD)]);

  const list = await cli(["list"]);
  assert.equal(list.code, 0, list.err);
  assert.match(list.out, /^gh-done  acme\/web#1  fix  failed \d{4}-\d\d-\d\d \d\d:\d\d UTC\n {4}worker-error, 1 attempt\. Done since by gh-later\.$/m);
  assert.match(list.out, /^gh-open .*\n {4}worker-error, 1 attempt\. No later run that did it was found\.$/m);
  assert.deepEqual(JSON.parse((await cli(["list", "--json"])).out), got.json);
});

test("--preview removes nothing, --before leaves the newer ones, and --replaced takes only what a later run completed", live, async () => {
  const all = await ids();
  const first = await cli(["remove", "--all", "--before", BETWEEN, "--preview"]);
  assert.equal(first.code, 0, first.err);
  assert.match(first.out, /This would remove: 1 failed job\n {2}gh-old {2}acme\/web#4\nTheir run records stay\. A removed job can't be tried again\.\nOnly a preview: nothing was removed\./);
  assert.deepEqual(await ids(), all);

  const replaced = await cli(["remove", "--replaced"]);
  assert.equal(replaced.code, 0, replaced.err);
  assert.match(replaced.out, /Removed 1 failed job\.$/);
  assert.deepEqual(await ids(), all.filter((id) => id !== "gh-done"), "a job without a later completed run stays");
  assert.ok(existsSync(join(fdep.logsDir, "gh-done.json")), "its run record stays");
  assert.deepEqual(rows().map((r) => [r.action, r.target, r.actor.name, r.actor.role]), [["write", "gh-done", "the-agent", "agent"], ["write-applied", "gh-done", "the-agent", "agent"]]);
  // An agent is told that there is nothing to do, in the console's own words.
  for (const [args, words] of [[["--replaced"], /no failed job has a later run that completed its work; nothing to do/], [["gh-nope"], /none of these is a failed job as read now; nothing to do/], [["--all", "--before", "2020-01-01"], /no failed job matches from before 2020-01-01; nothing to do/]]) {
    const none = await cli(["remove", ...args]);
    assert.equal(none.code, 1);
    assert.match(none.err, words);
  }

  const old = await cli(["remove", "--all", "--before", BETWEEN, "--json"]);
  assert.deepEqual(JSON.parse(old.out), { removed: ["gh-old"], stayed: [], left: { more: 0 } });
  assert.deepEqual(await ids(), ["gh-moved", "gh-open", "local-site"]);
});

test("a job that was tried again in between stays and is named, one that is no failed job is left alone, and a person is asked", live, async () => {
  // A person says yes only after the job was started again elsewhere.
  const moved = await cli(["remove", "gh-moved", "gh-open", "gh-nowhere"], { role: "operator", ask: async () => { await (await queue.getJob("gh-moved")).retry("failed"); return true; } });
  assert.equal(moved.code, 0, moved.err);
  assert.match(moved.out, /To remove: 2 failed jobs/);
  assert.match(moved.out, /Left alone, as no failed job now: gh-nowhere/);
  assert.match(moved.out, /Removed 1 failed job\.\nStays: gh-moved, which changed since/);
  assert.equal(await (await queue.getJob("gh-moved")).getState(), "waiting");
  assert.deepEqual(await ids(), ["local-site"]);
  assert.deepEqual(rows().filter((r) => r.actor.role === "operator").map((r) => [r.target, r.action, r.outcome]).sort(), [["gh-moved", "write", "failed"], ["gh-moved", "write", "ok"], ["gh-open", "write", "ok"], ["gh-open", "write-applied", "ok"]]);

  // The same for a session, by the console's own two steps.
  const as = { cookie: fc.cookies.agent };
  const p = await fc.preview("remove-all-failed", { jobIds: ["local-site"] }, as);
  assert.equal(p.status, 200, p.text);
  await (await queue.getJob("local-site")).retry("failed");
  const done = await fc.confirm("remove-all-failed", { ticket: p.json.ticket }, as);
  assert.deepEqual([done.status, done.json.done, done.json.results[0].jobId, done.json.results[0].ok], [200, 0, "local-site", false], done.text);
  const no = await cli(["remove", "--all"], { role: "operator", ask: async () => assert.fail("nothing to ask about") });
  assert.equal(no.code, 1);
  assert.match(no.err, /no failed job matches/);
});
