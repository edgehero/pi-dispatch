import { makeProgress } from "@edgehero/pi-dispatch/run-progress";
import { test } from "node:test";
import assert from "node:assert/strict";
import * as nodeFs from "node:fs";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { tempDir } from "./helpers/temp-dir.mjs";
import { freedWindow } from "../src/job-actions.mjs";
import {
  cancelHeldJob,
  createFleetReader,
  enqueueParkedAnswer,
  enqueueRerun,
  planTriggerFire,
  enqueueTriggerFire,
  checkDispatchRun,
  enqueueSteer,
  estimateReserve,
  planFailedBulk,
  listFailedJobs,
  cancelQueuedJob,
  planCancelQueued,
  planParkedAnswer,
  planRerun,
  rerunRefusalOf,
  PENDING_SCAN_BUDGET,
  readPendingAnswer,
  planSteer,
  planSteerWithdraw,
  removeFailedJob,
  retryFailedJob,
  retryFailedJobs,
  withdrawSteerMessage,
  readJobInbox,
  publicInboxEntry,
  STEER_INBOX_ROWS_MAX,
  steerAuditTarget,
  removeFailedJobs,
  ANSWER_WITHDRAW_REFUSALS,
  enqueueQuestionAnswer,
  planAnswerWithdraw,
  planQuestionWithdraw,
  planQuestionAnswer,
  withdrawAnswer,
} from "../src/read-model.mjs";
import { APPROVAL_JOB_GONE, APPROVAL_NOT_PENDING, APPROVAL_POLICY_MOVED, RUN_GONE_AFTER_MS, CONFIRM_READ_TIMEOUT_MS, endApproval, FAILED_PLAN_TIMEOUT_MS, planApprovalEnd, STEER_PLAN_TIMEOUT_MS, failedActNotTried, failedActUnconfirmed, steerUnconfirmed } from "../src/job-actions.mjs";
import { readJobsData } from "../src/console/job-data.mjs";
import { loginPinKey, writeLoginPin } from "@edgehero/pi-dispatch/login-pins";
import { loginsRowDigest, mergePolicyDigest } from "@edgehero/pi-dispatch/merge-policy";
import { parseTriggers } from "@edgehero/pi-dispatch/triggers";
import { createHash } from "node:crypto";
import { approvalConfigDigest, makeCheckApprovalPolicy } from "../../worker/src/approval-policy.mjs";
import { APPROVAL_DUE_KEY, approvalDueKey, approvalTargetKey, makeApprovalStore } from "../../worker/src/approval-state.mjs";
import { approvalPolicyOf, makeApprovalRuntime } from "../../worker/src/approval-runtime.mjs";
import { makeQuestionRuntime, questionConfigDigest } from "../../worker/src/question-runtime.mjs";
import { awaitTargetKeyOf, holdReply, registerAwaitLive } from "@edgehero/pi-dispatch/held-replies";
import { answerConfigDigest, makeAnswerDraftStore } from "@edgehero/pi-dispatch/answerer";
import { makeQuestionPauseStore } from "@edgehero/pi-dispatch/question-pause";
import { makeQuestionStore } from "@edgehero/pi-dispatch/question-record";
import { removeQueuedJob } from "@edgehero/pi-dispatch/cancel-state";
import { hostMovingKey } from "@edgehero/pi-dispatch/machine-names";
import { moveOne } from "../../worker/src/machine-queue.mjs";
import { placedKey } from "../../worker/src/merge-gate-store.mjs";
import { makeGoneMachines } from "../src/gone-machines.mjs";
import { finishModelAttempt, modelAttemptIdOf, modelAttemptKey } from "@edgehero/pi-dispatch/model-attempts";
import { MODEL_ATTEMPT_FINISHED_TTL_MS } from "@edgehero/pi-dispatch/retention";
import { closeInbox, listInboxPublic, markState, readInbox, registerLive } from "@edgehero/pi-dispatch/steer-inbox";
import { makeRedisClient, parseConnection } from "@edgehero/pi-dispatch/connection";
import { makeQueue, enqueueForgeJob, enqueueLateForgeJob, forgeDeliveryJobId, manualTriggerJobId } from "@edgehero/pi-dispatch/queue";
import { CHAT_REFUSALS } from "@edgehero/pi-dispatch/chat-mode";
import { sanitizeJobId } from "@edgehero/pi-dispatch/run-history";
import { makeLifecycleFeed, readLifecycleFeed } from "@edgehero/pi-dispatch/lifecycle-feed";
import { filter } from "../../receiver/src/filter.mjs";
import { filterGitLab } from "../../receiver/src/filter-gitlab.mjs";
import { filterForgejo } from "../../receiver/src/filter-forgejo.mjs";
import { reloadTriggers } from "../../receiver/src/config.mjs";
import { withAskedLogins } from "../../receiver/src/trigger-groups.mjs";

// Issue #642: the console's job funnels against a LIVE Valkey (VALKEY_TEST_URL, required in CI), on database 12 of it,
// flushed before each test: BullMQ's queue names are fixed (`pi-jobs`, `pi-jobs@<host>`), so a database of its own is
// the isolation. Every Valkey-free piece (the pause funnel's refusal, the bounds) runs on fakes too.

const BASE = process.env.VALKEY_TEST_URL;
const URL12 = BASE
  ? (() => {
      const u = new URL(BASE);
      u.pathname = "/12";
      return u.toString();
    })()
  : null;
const live = { skip: URL12 ? false : "needs VALKEY_TEST_URL", timeout: 60_000 };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await fn()) return;
    if (Date.now() > deadline) throw new Error(`timed out after ${timeoutMs}ms`);
    await sleep(25);
  }
}

/** A flushed database 12 and the queues a test opens, all closed in `done()`. */
async function freshValkey() {
  const redis = makeRedisClient(URL12);
  await redis.flushdb();
  const opened = [];
  // Ready once its meta hash exists: BullMQ writes it just after construction, and fleet discovery reads it.
  const q = async (name) => {
    const queue = makeQueue(parseConnection(URL12, { failFast: true }), { name });
    opened.push(queue);
    await until(async () => (await redis.exists(`bull:${name}:meta`)) === 1);
    return queue;
  };
  return {
    redis,
    q,
    /** A run that has ended is on no list of jobs to come: its job, wherever a test queued it, is moved to the completed ones. */
    async ended(jobId) {
      for (const queue of opened) {
        const took = await redis.lrem(`bull:${queue.name}:wait`, 0, jobId) + await redis.zrem(`bull:${queue.name}:prioritized`, jobId);
        if (took > 0) await redis.multi().zadd(`bull:${queue.name}:completed`, Date.now(), jobId).hset(`bull:${queue.name}:${jobId}`, { finishedOn: Date.now(), returnvalue: JSON.stringify({ outcome: "completed" }) }).exec();
      }
    },
    async done() {
      for (const queue of opened) await queue.close().catch(() => {});
      redis.disconnect();
    },
  };
}

/** `planRerun` of a run that has ended (issue #1360: one that is still in line is refused, whatever its record says). */
async function planEnded(v, args) {
  await v.ended(args.jobId);
  return planRerun(args);
}

/** Jobs that FAILED for real: added, then taken by a bare BullMQ Worker whose processor throws (one attempt each). */
async function makeFailed(v, name, jobs) {
  const { Worker } = await import("bullmq");
  const queue = await v.q(name);
  for (const j of jobs) await queue.add(j.data.kind ?? "x", j.data, { jobId: j.id, attempts: 1 });
  const worker = new Worker(name, async () => {
    throw new Error("boom");
  }, { connection: parseConnection(URL12) });
  await until(async () => (await queue.getJobCounts("failed")).failed === jobs.length);
  await worker.close();
  return queue;
}

/** A registry row the way a worker beats one (host-registry.mjs), fresh now. */
async function beat(redis, name, caps) {
  await redis.sadd("host:live", name);
  await redis.hset(`host:h:${name}`, { name, routes: "true", caps, beatAt: String(Date.now()) });
}

/** A git repository root with one commit, the folder rule's minimum. */
function gitRepo(prefix) {
  const dir = tempDir(prefix);
  execFileSync("git", ["-C", dir, "init", "-q"]);
  writeFileSync(join(dir, "README"), "x\n");
  execFileSync("git", ["-C", dir, "-c", "user.email=t@t", "-c", "user.name=t", "add", "README"]);
  execFileSync("git", ["-C", dir, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "init"]);
  return dir;
}

function writeRecord(logsDir, record) {
  mkdirSync(logsDir, { recursive: true });
  writeFileSync(join(logsDir, `${sanitizeJobId(record.jobId)}.json`), JSON.stringify(record));
}

// ---- cancel held: every fleet queue ----

const NOW_1360 = Date.parse("2026-12-24T09:00:00Z");

test("a look at what waits for a machine first finishes a move that was cut short there (#1715)", live, async () => {
  const v = await freshValkey();
  try {
    const was = await v.q("pi-jobs@mini1"), now = await v.q("pi-jobs");
    for (const name of ["mini1", "mini2"]) await beat(v.redis, name, "b:local");
    await was.add("github", { kind: "github", repo: "o/r" }, { jobId: "gh-cut" });
    await v.redis.hset(hostMovingKey("mini1"), "gh-cut", now.name);
    await v.redis.set(placedKey("cut"), JSON.stringify({ queue: was.name, jobId: "gh-cut", gen: 1 }));
    await moveOne(v.redis, was, now, "gh-cut", { known: true });
    const away = makeGoneMachines({ redis: v.redis, url: URL12, open: (name) => makeQueue(parseConnection(URL12), { name }) });
    assert.deepEqual((await away.waiting("mini1")).goes, []);
    assert.deepEqual([JSON.parse(await v.redis.get(placedKey("cut"))).queue, await v.redis.exists(hostMovingKey("mini1"))], ["pi-jobs", 0]);
  } finally {
    await v.done();
  }
});

test("a job that was given to another machine is cancelled where it is now, not where its id stayed (#1715)", live, async () => {
  const v = await freshValkey();
  try {
    const was = await v.q("pi-jobs@mini1"), now = await v.q("pi-jobs@mini2");
    await was.add("github", { kind: "github", repo: "o/r" }, { jobId: "gh-went", delay: 60 * 60 * 1000 });
    assert.equal(await moveOne(v.redis, was, now, "gh-went", { known: true }), "moved");
    const plan = await planCancelQueued({ url: URL12, jobId: "gh-went" });
    assert.equal(plan.plan?.queue ?? plan.queue, "pi-jobs@mini2", JSON.stringify(plan));
    const res = await cancelQueuedJob({ url: URL12, jobId: "gh-went", expect: { queue: "pi-jobs@mini2", attemptsMade: 0, stalledCounter: 0 } });
    assert.deepEqual([res.ok, res.queue], [true, "pi-jobs@mini2"], JSON.stringify(res));
    assert.equal(await now.getJob("gh-went"), undefined);
  } finally {
    await v.done();
  }
});

test("cancelHeldJob finds a held job on a HOST queue, which the shared-queue-only version refused as gone", live, async () => {
  const v = await freshValkey();
  try {
    const host = await v.q("pi-jobs@mini1");
    await v.q("pi-jobs"); // the shared queue exists too, and does not hold it
    await host.add("github", { kind: "github" }, { jobId: "gh-held-1", delay: 60 * 60 * 1000 });
    await v.redis.hset("wait:job:gh-held-1", { since: String(Date.now()), target: "o/r#1", label: "jira" });
    await v.redis.sadd("wait:held", "gh-held-1");
    const res = await cancelHeldJob({ url: URL12, jobId: "gh-held-1" });
    assert.deepEqual(res, { ok: true, jobId: "gh-held-1", attemptsMade: 0 });
    assert.equal(await host.getJob("gh-held-1"), undefined, "removed from the host queue it was on");
    assert.equal(await v.redis.exists("wait:job:gh-held-1"), 0, "its hold went with it");
  } finally {
    await v.done();
  }
});

// ---- one pause funnel ----

test("the fleet reader's pause/resume go through the kill switch's decision: a disagreement refuses resume, a pause reaches both Valkeys", live, async () => {
  const v = await freshValkey();
  const flipped = [];
  const pool = new Map();
  const seams = {
    makeQueueFn: (_c, { name = "pi-jobs" } = {}) => {
      if (!pool.has(name)) pool.set(name, { name, pause: async () => flipped.push(`pause ${name}`), resume: async () => flipped.push(`resume ${name}`), close: async () => {} });
      return pool.get(name);
    },
    parseConnectionFn: () => ({}),
    redisFn: () => ({ on() {}, disconnect() {} }),
    readLiveHostsFn: async () => ({ hosts: [] }),
    discoverHostQueuesFn: async () => [],
  };
  try {
    // A disagreement: the plan refuses resume, and the reader resumes NOTHING.
    const refusing = createFleetReader({ valkeyUrl: "redis://reader" }, { ...seams, killSwitchPlanFn: ({ paused }) => (paused ? { urls: ["redis://reader"], disagreement: null } : { refused: "VALKEY_URL is A in this shell and B in .env: resume would start jobs on one of them, so it resumes neither" }) });
    assert.match((await refusing.resume()).refused, /resumes neither/);
    assert.deepEqual(flipped, [], "nothing resumed");
    // A pause across two Valkeys: the reader's own through its held pool, the other (database 12 here) through setQueuePaused.
    const shared = await v.q("pi-jobs");
    const both = createFleetReader({ valkeyUrl: "redis://reader" }, { ...seams, killSwitchPlanFn: () => ({ urls: ["redis://reader", URL12], disagreement: "VALKEY_URL disagrees", context: null }) });
    const res = await both.pause();
    assert.equal(res.disagreement, "VALKEY_URL disagrees");
    assert.deepEqual(res.results.map((r) => [r.url, r.res.ok, r.res.queues]), [["redis://reader", true, ["pi-jobs"]], [URL12, true, ["pi-jobs"]]]);
    assert.deepEqual(flipped, ["pause pi-jobs"]);
    assert.equal(await shared.isPaused(), true, "the other Valkey's queue paused too");
    // No plan: the reader's own Valkey alone, today's behaviour, now with a result.
    const plain = createFleetReader({ valkeyUrl: "redis://reader" }, seams);
    assert.deepEqual((await plain.resume()).results[0].res, { ok: true, paused: false, queues: ["pi-jobs"] });
    // A queue that throws part-way is a PARTIAL result naming what changed, never a throw the TUI swallows.
    const failing = createFleetReader({ valkeyUrl: "redis://reader" }, { ...seams, makeQueueFn: () => ({ name: "pi-jobs", pause: async () => { throw new Error("down"); }, close: async () => {} }) });
    assert.deepEqual((await failing.pause()).results[0].res.partial, { done: [], failed: "pi-jobs", error: "down", unconfirmed: [], refused: ["pi-jobs"], notTried: [] });
    for (const r of [refusing, both, plain, failing]) await r.dispose();
  } finally {
    await v.done();
  }
});

test("issue #1293 PR 6: the deployment's resume reaches the .env's Valkey alone where the two disagree, never the other, and refuses once they agree", live, async () => {
  const v = await freshValkey();
  const flipped = [];
  const pool = new Map();
  const seams = {
    makeQueueFn: (_c, { name = "pi-jobs" } = {}) => {
      if (!pool.has(name)) pool.set(name, { name, pause: async () => flipped.push(`pause ${name}`), resume: async () => flipped.push(`resume ${name}`), close: async () => {} });
      return pool.get(name);
    },
    parseConnectionFn: () => ({}),
    redisFn: () => ({ on() {}, disconnect() {} }),
    readLiveHostsFn: async () => ({ hosts: [] }),
    discoverHostQueuesFn: async () => [],
  };
  try {
    // This reader's Valkey is the shell's ("redis://reader"); the deployment's .env names the other (database 12 here).
    const shared = await v.q("pi-jobs");
    await shared.pause();
    let agree = false;
    const plan = ({ paused }) => (agree ? { urls: [URL12], deploymentUrl: URL12, disagreement: null, context: null } : paused ? { urls: ["redis://reader", URL12], deploymentUrl: URL12, disagreement: "VALKEY_URL disagrees", context: null } : { refused: "resumes neither", disagreement: "VALKEY_URL disagrees", deploymentShown: "redis://b/12", otherShown: "redis://reader" });
    const reader = createFleetReader({ valkeyUrl: "redis://reader" }, { ...seams, killSwitchPlanFn: plan });
    const res = await reader.resumeDeployment();
    assert.deepEqual(res.results.map((r) => [r.url, r.res.ok]), [[URL12, true]], "the deployment's alone");
    assert.equal(await shared.isPaused(), false, "resumed there");
    assert.deepEqual(flipped, [], "nothing on this reader's own Valkey, the shell's");
    agree = true;
    assert.match((await reader.resumeDeployment()).refused, /agree now/);
    await reader.dispose();
  } finally {
    await v.done();
  }
});

// ---- failed jobs: retry, remove, bulk ----

test("a failed canary cannot be retried: that would install third-party code again behind a dialog about a job, and a model holds that tool (issue #796)", live, async () => {
  const v = await freshValkey();
  try {
    const host = await makeFailed(v, "pi-jobs@mini1", [{ id: "manual:daily:1", data: { kind: "local", folder: "/f", task: "t", packageCanary: { name: "pi-lint", version: "1.4.3" } } }]);
    const failed = await host.getJob("manual:daily:1");
    const expect = { attemptsMade: failed.attemptsMade, finishedOn: failed.finishedOn };
    assert.match((await retryFailedJob({ url: URL12, jobId: "manual:daily:1", expect })).invalid, /Start another from the Updates page/);
    assert.equal(await (await host.getJob("manual:daily:1")).getState(), "failed", "still failed, and nothing was installed");
    const bulk = await retryFailedJobs({ url: URL12, jobs: [{ jobId: "manual:daily:1", ...expect }] });
    assert.match(bulk.results[0].invalid, /Start another from the Updates page/, "retry all, too");
    assert.equal(await (await host.getJob("manual:daily:1")).getState(), "failed");
    assert.equal((await removeFailedJob({ url: URL12, jobId: "manual:daily:1", expect })).ok, true, "removing it is still fine");
  } finally {
    await v.done();
  }
});

test("retryFailedJob and removeFailedJob act only on a job still failed as previewed, across the fleet", live, async () => {
  const v = await freshValkey();
  try {
    const host = await makeFailed(v, "pi-jobs@mini1", [{ id: "gh-f1", data: { kind: "github", repo: "o/r", target: { type: "issue", number: 1 } } }, { id: "gh-f2", data: { kind: "github", repo: "o/r", target: { type: "issue", number: 2 } } }]);
    const f1 = await host.getJob("gh-f1");
    const expect = { attemptsMade: f1.attemptsMade, finishedOn: f1.finishedOn };
    // A stale preview (another attempt since) refuses and leaves the job failed.
    const stale = await retryFailedJob({ url: URL12, jobId: "gh-f1", expect: { ...expect, finishedOn: expect.finishedOn - 1 } });
    assert.match(stale.invalid, /changed since the preview/);
    assert.equal(await (await host.getJob("gh-f1")).getState(), "failed");
    assert.match((await retryFailedJob({ url: URL12, jobId: "gh-f1" })).invalid, /attemptsMade and finishedOn are required/);
    // The previewed one retries: back to waiting on the queue it was on, its model attempt key without the expiry its
    // failure gave it (issue #812), taken off on the queue's own client.
    const attempt = modelAttemptKey(modelAttemptIdOf("pi-jobs@mini1", "gh-f1"));
    await v.redis.set(attempt, "{}", "PX", MODEL_ATTEMPT_FINISHED_TTL_MS);
    assert.deepEqual(await retryFailedJob({ url: URL12, jobId: "gh-f1", expect }), { ok: true, jobId: "gh-f1", queue: "pi-jobs@mini1" });
    assert.equal(await (await host.getJob("gh-f1")).getState(), "waiting");
    assert.equal(await v.redis.pttl(attempt), -1);
    // Now it is not failed: a second retry from the same preview refuses.
    assert.match((await retryFailedJob({ url: URL12, jobId: "gh-f1", expect })).invalid, /Nothing was done: it is waiting now, not failed; it changed since the preview; job gh-f1$/);
    const f2 = await host.getJob("gh-f2");
    assert.deepEqual(await removeFailedJob({ url: URL12, jobId: "gh-f2", expect: { attemptsMade: f2.attemptsMade, finishedOn: f2.finishedOn } }), { ok: true, jobId: "gh-f2", queue: "pi-jobs@mini1" });
    assert.equal(await host.getJob("gh-f2"), undefined);
    assert.match((await removeFailedJob({ url: URL12, jobId: "gh-f2", expect: { attemptsMade: 1, finishedOn: 1 } })).invalid, /^Nothing was done; it changed since the preview: no job in 2 queues; job gh-f2$/);
  } finally {
    await v.done();
  }
});

test("planFailedBulk lists the failed set (filtered by queue or repo, bounded) and the bulk apply reports per job", live, async () => {
  const v = await freshValkey();
  try {
    await makeFailed(v, "pi-jobs", [{ id: "gh-a", data: { kind: "github", repo: "o/a", target: { type: "issue", number: 1 } } }, { id: "gh-b", data: { kind: "github", repo: "o/b", target: { type: "pull_request", number: 2 } } }]);
    await makeFailed(v, "pi-jobs@mini1", [{ id: "local-c", data: { kind: "local", folder: "/srv/c", flow: "f", task: "t" } }]);
    const all = await planFailedBulk({ url: URL12 });
    assert.equal(all.more, 0);
    assert.equal(all.examinedAll, true);
    assert.deepEqual(all.jobs.map((j) => [j.jobId, j.queue, j.target]).sort(), [["gh-a", "pi-jobs", "o/a#1"], ["gh-b", "pi-jobs", "o/b#2"], ["local-c", "pi-jobs@mini1", "local:c"]]);
    for (const j of all.jobs) assert.ok(Number.isInteger(j.attemptsMade) && Number.isFinite(j.finishedOn), "each job carries what the ticket binds");
    assert.deepEqual((await planFailedBulk({ url: URL12, filter: { queue: "pi-jobs@mini1" } })).jobs.map((j) => j.jobId), ["local-c"]);
    assert.deepEqual((await planFailedBulk({ url: URL12, filter: { repo: "o/b" } })).jobs.map((j) => j.jobId), ["gh-b"]);
    const one = await planFailedBulk({ url: URL12, limit: 1 });
    assert.equal(one.jobs.length + one.more, 3, "the limit cuts, and `more` counts what it cut");
    assert.match((await planFailedBulk({ url: URL12, filter: { queue: "pi-jobs@ghost" } })).invalid, /not a queue this deployment drains/);
    // Apply: one entry went stale, the others act; results in the list's order.
    const list = all.jobs.map((j) => (j.jobId === "gh-b" ? { ...j, attemptsMade: j.attemptsMade + 1 } : j));
    const res = await retryFailedJobs({ url: URL12, jobs: list });
    const byId = Object.fromEntries(res.results.map((r) => [r.jobId, r]));
    assert.equal(byId["gh-a"].ok, true);
    assert.equal(byId["local-c"].ok, true);
    assert.match(byId["gh-b"].invalid, /changed since the preview/);
    assert.deepEqual(res.results.map((r) => r.jobId), list.map((j) => j.jobId));
    assert.match((await retryFailedJobs({ url: URL12, jobs: Array.from({ length: 101 }, (_, i) => ({ jobId: `x${i}`, attemptsMade: 0, finishedOn: 0 })) })).invalid, /at most 100 jobs/);
    assert.match((await retryFailedJobs({ url: URL12, jobs: "all" })).invalid, /preview's list/);
  } finally {
    await v.done();
  }
});

test("the failed jobs by id, from before an instant, and the longer list with each one's kind and flow (issue #1885)", live, async () => {
  const v = await freshValkey();
  try {
    await makeFailed(v, "pi-jobs", [{ id: "gh-a", data: { kind: "github", repo: "o/a", flow: "fix", target: { type: "issue", number: 1 } } }, { id: "gh-b", data: { kind: "github", repo: "o/b", flow: "fix", target: { type: "issue", number: 2 } } }]);
    const host = await makeFailed(v, "pi-jobs@mini1", [{ id: "local-c", data: { kind: "local", folder: "/srv/c", flow: "tidy", task: "t" } }]);
    await v.redis.hset("bull:pi-jobs:gh-a", "finishedOn", 1000);
    await v.redis.zadd("bull:pi-jobs:failed", 1000, "gh-a");
    await host.add("local", { kind: "local", folder: "/srv/d", flow: "tidy", task: "t" }, { jobId: "local-waits" });
    const some = await planFailedBulk({ url: URL12, filter: { jobIds: ["local-c", "gh-a", "gh-a", "local-waits", "gh-none"] } });
    assert.deepEqual([some.jobs.map((j) => [j.jobId, j.queue]), some.more, some.missing], [[["local-c", "pi-jobs@mini1"], ["gh-a", "pi-jobs"]], 0, ["local-waits", "gh-none"]], "on any queue, and only as failed");
    assert.deepEqual((await planFailedBulk({ url: URL12, filter: { before: 1001 } })).jobs.map((j) => j.jobId), ["gh-a"]);
    assert.deepEqual((await planFailedBulk({ url: URL12, filter: { before: 1000 } })).jobs, [], "the instant itself is not before it");
    const rest = await planFailedBulk({ url: URL12, limit: 1, filter: { before: Date.now() + 60_000 } });
    assert.deepEqual([rest.jobs.length, rest.more, rest.examinedAll], [1, 2, true]);
    const list = await listFailedJobs({ url: URL12 });
    assert.deepEqual(list.jobs.map((j) => [j.jobId, j.kind, j.flow]).sort(), [["gh-a", "github", "fix"], ["gh-b", "github", "fix"], ["local-c", "local", "tidy"]]);
    assert.equal(list.jobs.at(-1).jobId, "gh-a", "the newest first");
    for (const filter of [{ before: "x" }, { jobIds: [] }, { jobIds: "gh-a" }, { jobIds: ["a b"] }, { jobIds: Array.from({ length: 101 }, (_, i) => `x${i}`) }]) assert.match((await planFailedBulk({ url: URL12, filter })).invalid ?? "", filter.jobIds?.length === 0 ? /^$/ : /^filter\.(before|jobIds) must be/);
  } finally {
    await v.done();
  }
});

test("a day is found past more newer failures than one search looks at, and what is left is exact (issue #1885)", live, async () => {
  const v = await freshValkey();
  try {
    await makeFailed(v, "pi-jobs", [{ id: "gh-real", data: { kind: "github", repo: "o/a", target: { type: "issue", number: 1 } } }]);
    const pipe = v.redis.pipeline();
    for (let i = 0; i < 2100; i += 1) pipe.hset(`bull:pi-jobs:n${i}`, "name", "github", "data", JSON.stringify({ kind: "github", repo: "o/a" }), "opts", "{}", "timestamp", 1, "finishedOn", 5000 + i, "attemptsMade", 1, "failedReason", "x").zadd("bull:pi-jobs:failed", 5000 + i, `n${i}`);
    for (let i = 0; i < 30; i += 1) pipe.hset(`bull:pi-jobs:o${i}`, "name", "github", "data", JSON.stringify({ kind: "github", repo: "o/a" }), "opts", "{}", "timestamp", 1, "finishedOn", 1000 + i, "attemptsMade", 1, "failedReason", "x").zadd("bull:pi-jobs:failed", 1000 + i, `o${i}`);
    await pipe.exec();
    const got = await planFailedBulk({ url: URL12, limit: 20, filter: { before: 5000 } });
    assert.deepEqual([got.jobs.length, got.jobs[0].jobId, got.more, got.examinedAll], [20, "o29", 10, true]);
    const list = await listFailedJobs({ url: URL12, filter: { before: 5000 } });
    assert.deepEqual([list.jobs.length, list.more, list.examinedAll], [30, 0, true]);
  } finally {
    await v.done();
  }
});

test("planFailedBulk is newest first across every fleet queue: the newest failure on a host queue leads, not the first queue's backlog", live, async () => {
  const v = await freshValkey();
  try {
    await makeFailed(v, "pi-jobs", [{ id: "gh-old-1", data: { kind: "github", repo: "o/a", target: { type: "issue", number: 1 } } }, { id: "gh-old-2", data: { kind: "github", repo: "o/a", target: { type: "issue", number: 2 } } }]);
    await sleep(20);
    await makeFailed(v, "pi-jobs@mini1", [{ id: "gh-new", data: { kind: "github", repo: "o/a", target: { type: "issue", number: 3 } } }]);
    const one = await planFailedBulk({ url: URL12, limit: 1 });
    assert.deepEqual(one.jobs.map((j) => [j.jobId, j.queue]), [["gh-new", "pi-jobs@mini1"]], "the newest failure in the fleet, though its queue is discovered second");
    assert.equal(one.more, 2, "the two older ones are counted past the limit");
    const all = await planFailedBulk({ url: URL12 });
    assert.equal(all.jobs[0].jobId, "gh-new");
    assert.deepEqual(all.jobs.map((j) => j.finishedOn), [...all.jobs.map((j) => j.finishedOn)].sort((a, b) => b - a), "ordered by finishedOn, newest first");
    // The same with a repo filter (the read-on path).
    assert.deepEqual((await planFailedBulk({ url: URL12, limit: 1, filter: { repo: "o/a" } })).jobs.map((j) => j.jobId), ["gh-new"]);
  } finally {
    await v.done();
  }
});

test("a failed job past the bulk preview's 100 is still retried and removed by id; the preview clamps to BULK_MAX and counts the rest", { ...live, timeout: 120_000 }, async () => {
  const v = await freshValkey();
  try {
    const jobs = Array.from({ length: 101 }, (_, i) => ({ id: `gh-f${String(i).padStart(3, "0")}`, data: { kind: "github", repo: "o/r", target: { type: "issue", number: i + 1 } } }));
    const shared = await makeFailed(v, "pi-jobs", jobs);
    await v.q("pi-jobs@mini1"); // a second fleet queue, asked first by no hint
    const preview = await planFailedBulk({ url: URL12, limit: 500 });
    assert.equal(preview.jobs.length, 100, "a limit above BULK_MAX is clamped to it");
    assert.equal(preview.more, 1);
    const listed = new Set(preview.jobs.map((j) => j.jobId));
    const outside = jobs.map((j) => j.id).filter((id) => !listed.has(id));
    assert.equal(outside.length, 1);
    const [id] = outside;
    const job = await shared.getJob(id);
    const expect = { attemptsMade: job.attemptsMade, finishedOn: job.finishedOn };
    assert.deepEqual(await retryFailedJob({ url: URL12, jobId: id, expect }), { ok: true, jobId: id, queue: "pi-jobs" }, "found by id with no queue hint");
    assert.equal(await (await shared.getJob(id)).getState(), "waiting");
    // With a hint (right or stale), the same id lookup.
    const other = preview.jobs[preview.jobs.length - 1];
    assert.deepEqual(await removeFailedJob({ url: URL12, jobId: other.jobId, queue: "pi-jobs@mini1", expect: { attemptsMade: other.attemptsMade, finishedOn: other.finishedOn } }), { ok: true, jobId: other.jobId, queue: "pi-jobs" }, "a stale hint costs a lookup, not a miss");
    const third = preview.jobs[0];
    assert.deepEqual(await removeFailedJob({ url: URL12, jobId: third.jobId, queue: "pi-jobs", expect: { attemptsMade: third.attemptsMade, finishedOn: third.finishedOn } }), { ok: true, jobId: third.jobId, queue: "pi-jobs" });
  } finally {
    await v.done();
  }
});

test("the expect a retry or remove carries is checked before anything is read: a negative attempt count, a non-number finish", async () => {
  // No Valkey: the refusal comes before the fleet is opened (a fleet read here would come back unreachable instead).
  const seams = { url: "redis://unused", redisFn: () => { throw new Error("reached Valkey"); } };
  assert.deepEqual(await retryFailedJob({ ...seams, jobId: "gh-1", expect: { attemptsMade: -1, finishedOn: 1 } }), { jobId: "gh-1", invalid: "expect.attemptsMade must be a non-negative integer" });
  assert.deepEqual(await retryFailedJob({ ...seams, jobId: "gh-1", expect: { attemptsMade: 1.5, finishedOn: 1 } }), { jobId: "gh-1", invalid: "expect.attemptsMade must be a non-negative integer" });
  assert.deepEqual(await removeFailedJob({ ...seams, jobId: "gh-1", expect: { attemptsMade: 0, finishedOn: "1" } }), { jobId: "gh-1", invalid: "expect.finishedOn must be a number or null" });
  assert.deepEqual(await removeFailedJob({ ...seams, jobId: "gh-1", expect: { attemptsMade: 0, finishedOn: Infinity } }), { jobId: "gh-1", invalid: "expect.finishedOn must be a number or null" });
  // Zero attempts and a null finish are a valid expect: it goes on to the fleet (here, a Valkey that is not there).
  assert.equal(typeof (await retryFailedJob({ ...seams, jobId: "gh-1", expect: { attemptsMade: 0, finishedOn: null } })).unreachable, "string");
});

// ---- re-run ----

/** The label trigger a forge run in these tests matched (index 0), with the run fields a re-run must take from the file. */
const LABEL_RUN = { kind: "github", flow: "fix", mayMerge: true, secretsProfile: "prod", secrets: { TOKEN: "op://x" }, maxCostUsd: "1.5", model: "claude-sonnet-5-5", provider: "anthropic", image: "pi-job:v1", excludeExtensions: ["pi-lint"], excludeExtensionTools: ["lint_run"], privateEndpoints: ["dev-board"], locks: ["web-test-stack"] };
function forgeTriggers(path, entries = [{ on: { type: "label", any: ["pi"] }, run: LABEL_RUN }]) {
  // Version 2 for the two exclusions, which a re-run takes from the file too (issue #800); 7 for the private endpoints (#918);
  // 19 for the named locks (#1394).
  writeFileSync(path, JSON.stringify({ version: 19, triggers: entries }));
}

test("planRerun of a forge run: the where from retained data, the run fields from the trigger now, a fresh console delivery id, routed like the receiver; the window and expiry refuse by name", live, async () => {
  const v = await freshValkey();
  const dir = tempDir("pd-642-rerun-");
  const logsDir = join(dir, "logs");
  const triggersPath = join(dir, "triggers.json");
  try {
    forgeTriggers(triggersPath);
    await beat(v.redis, "mini1", "s:prod");
    await beat(v.redis, "mini2", "");
    const mini1 = await v.q("pi-jobs@mini1");
    const shared = await v.q("pi-jobs");
    const original = { repo: "org/repo", target: { type: "issue", number: 7, title: "T", body: "B" }, flow: "fix", secretsProfile: "prod", secrets: { TOKEN: "op://x" }, maxCostUsd: "1.5", model: "claude-sonnet-5-5", provider: "anthropic", image: "pi-job:v1", trigger: { event: "issues", action: "labeled", deliveryId: "orig-1", sender: { id: 9 }, matched: { index: 0, type: "label", label: "pi" } } };
    // On mini1's queue, where the receiver routed it: the one queue whose semantic window a re-run can collide with.
    const { jobId } = await enqueueForgeJob(mini1, "github", original);
    writeRecord(logsDir, { jobId, kind: "github", target: "org/repo#7", outcome: "failed", reason: "exit-1" });
    const random = (n) => Buffer.alloc(n, 0xab);
    const planned = await planEnded(v, { url: URL12, logsDir, jobId, triggersPath, env: { PI_MAX_COST_USD: "2" }, random });
    assert.equal(planned.plan.kind, "forge", JSON.stringify(planned));
    assert.equal(planned.plan.deliveryId, "console-abababababababab");
    assert.equal(planned.plan.job.mayMerge, true);
    assert.equal(planned.plan.job.loginsRow, loginsRowDigest(parseTriggers(JSON.stringify({ version: 19, triggers: [{ on: { type: "label", any: ["pi"] }, run: LABEL_RUN }] }), "/t")[0]), "which row it was (#1605)");
    assert.equal(planned.plan.job.mayMergePolicy, mergePolicyDigest(parseTriggers(JSON.stringify({ version: 19, triggers: [{ on: { type: "label", any: ["pi"] }, run: LABEL_RUN }] }), "/t")[0]));
    assert.equal(planned.plan.queue, "pi-jobs@mini1", "a secret profile only mini1 serves: routed to its queue, as the receiver would");
    // An unchanged trigger: the re-run is the receiver's job for the same delivery, but for the delivery id.
    const cfg = {};
    assert.deepEqual(reloadTriggers({ PI_TRIGGERS_FILE: triggersPath }, cfg), { ok: true });
    const fresh = withAskedLogins(cfg.triggers, filter("issues", { action: "labeled", sender: { id: 9 }, repository: { full_name: "org/repo" }, issue: { number: 7, title: "T", body: "B", labels: [{ name: "pi" }] } }, cfg, 1, "orig-1").job);
    assert.deepEqual(planned.plan.job, { ...fresh, trigger: { ...fresh.trigger, deliveryId: "console-abababababababab" } }, "field for field the receiver's job");
    assert.deepEqual(planned.plan.runFields, { flow: "fix", model: "anthropic/claude-sonnet-5-5", models: null, maxCostUsd: "1.5", secretsProfile: "prod", image: "pi-job:v1", backend: null, privateEndpoints: ["dev-board"], locks: ["web-test-stack"], mayMerge: true });
    assert.equal(JSON.stringify(planned.plan.runFields).includes("op://"), false, "names only: no secret reference in what the preview shows");
    assert.deepEqual(planned.plan.reserve, { slots: 1, dollarsMicros: 1_500_000, capMicros: 1_500_000, zeroRated: false });
    // The original's semantic window still holds (same target and flow, minutes ago): the enqueue of an agent says so, nothing queued (a person's own: issue #1724, below).
    const swallowed = await enqueueRerun(planned.plan, { url: URL12, interventionOrigin: "agent" });
    assert.equal(swallowed.deduplicated, true);
    assert.match(swallowed.refusal, /semantic window took this re-run as a duplicate and nothing was queued/);
    assert.equal(swallowed.survivingJobId, jobId);
    // Once the window is gone, it queues on the routed host queue under the new delivery's id.
    await mini1.removeDeduplicationKey("org/repo#7:fix");
    const ok = await enqueueRerun(planned.plan, { url: URL12 });
    assert.deepEqual(ok, { ok: true, jobId: forgeDeliveryJobId("github", "console-abababababababab"), queue: "pi-jobs@mini1" });
    // Refusals by name.
    writeRecord(logsDir, { jobId: "gh-gone", kind: "github", target: "org/repo#8", outcome: "completed" });
    assert.match((await planEnded(v, { url: URL12, logsDir, jobId: "gh-gone", triggersPath })).refusal, /the queue no longer holds gh-gone's data \(a forge job's data is kept 31 days\)/);
    assert.match((await planEnded(v, { url: URL12, logsDir, jobId: "gh-nothing", triggersPath })).refusal, /no run record for gh-nothing/);
    assert.match((await planEnded(v, { url: URL12, logsDir, jobId })).refusal, /triggers file is not known here .*forge run cannot be rebuilt from its trigger/);
    const cmd = await enqueueForgeJob(shared, "github", { ...original, flow: undefined, command: "triage", trigger: { ...original.trigger, deliveryId: "orig-cmd" } });
    writeRecord(logsDir, { jobId: cmd.jobId, kind: "github", target: "org/repo#7", outcome: "completed" });
    assert.match((await planEnded(v, { url: URL12, logsDir, jobId: cmd.jobId, triggersPath })).refusal, /ran the command \/triage, and a \/command run is not re-run/);
    const reply = await enqueueForgeJob(shared, "github", { ...original, parkedReply: true, trigger: { ...original.trigger, deliveryId: "orig-reply" } });
    writeRecord(logsDir, { jobId: reply.jobId, kind: "github", target: "org/repo#7", outcome: "completed" });
    assert.match((await planEnded(v, { url: URL12, logsDir, jobId: reply.jobId, triggersPath })).refusal, /answered a parked run; answer the parked run again/);
  } finally {
    await v.done();
  }
});

// Issue #1780: with every slot taken, a job started again waits, and its last line said that it had ended.
test("issue #1780: with every slot taken, the newest line of a retried job says it waits and that of a re-run says it is there; a worker that has it already is not talked over", live, async () => {
  const v = await freshValkey();
  const { Worker } = await import("bullmq");
  const dir = tempDir("pd-1780-feed-"), logsDir = join(dir, "logs"), triggersPath = join(dir, "triggers.json");
  const lifecycleFeed = makeLifecycleFeed({ logsDir, writer: "console", host: "mini1" });
  const ofWorker = makeLifecycleFeed({ logsDir, writer: "worker", host: "mini1" });
  const linesOf = (jobId) => readLifecycleFeed({ logsDir }).lines.filter((line) => line.jobId === jobId);
  const target = { repo: "github:org/repo", type: "issue", number: 7 };
  let release;
  const held = new Promise((resolve) => (release = resolve));
  let busy = null;
  try {
    forgeTriggers(triggersPath, [{ on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "fix", provider: "anthropic", model: "claude-sonnet-5-5" } }]);
    await beat(v.redis, "mini1", "");
    const data = (number) => ({ kind: "github", repo: "org/repo", target: { type: "issue", number }, trigger: { matched: { index: 0, type: "label" } } });
    const q = await makeFailed(v, "pi-jobs", [{ id: "gh-f1", data: data(7) }, { id: "gh-f2", data: data(8) }, { id: "gh-f3", data: data(9) }, { id: "gh-f4", data: { ...data(9), deferredStartWake: { jobId: "gh-d1" } } }]);
    for (const id of ["gh-f1", "gh-f2", "gh-f3"]) ofWorker.write("ended", { jobId: id, outcome: "failed", reason: "exit-1" });
    const expectOf = async (id) => { const job = await q.getJob(id); return { attemptsMade: job.attemptsMade, finishedOn: job.finishedOn }; };
    await q.add("holds-the-slot", {}, { jobId: "busy" });
    busy = new Worker("pi-jobs", async (job) => { if (job.id === "busy") await held; }, { connection: parseConnection(URL12), concurrency: 1 });
    await until(async () => (await q.getJobCounts("active")).active === 1);
    // The retry of one, and of several at once.
    assert.equal((await retryFailedJob({ url: URL12, jobId: "gh-f1", expect: await expectOf("gh-f1"), lifecycleFeed })).ok, true);
    assert.equal((await retryFailedJobs({ url: URL12, jobs: [{ jobId: "gh-f2", ...(await expectOf("gh-f2")) }], lifecycleFeed })).results[0].ok, true);
    assert.equal(await (await q.getJob("gh-f1")).getState(), "waiting");
    const { ts, ...waits } = linesOf("gh-f1").at(-1);
    assert.deepEqual(waits, { v: 1, event: "deferred", writer: "console", host: "mini1", jobId: "gh-f1", recoveryOf: null, until: null, why: "retry", lock: null, holder: null, trigger: 0, target });
    assert.deepEqual(linesOf("gh-f2").map((line) => line.event), ["ended", "deferred"]);
    // One that is refused says nothing.
    assert.match((await retryFailedJob({ url: URL12, jobId: "gh-f3", expect: { attemptsMade: 9, finishedOn: 1 }, lifecycleFeed })).invalid, /changed since the preview/);
    assert.deepEqual(linesOf("gh-f3").map((line) => line.event), ["ended"]);
    // The re-run is another job, on the same item.
    const { jobId } = await enqueueForgeJob(q, "github", { ...data(7), target: { type: "issue", number: 7, title: "T", body: "B" }, flow: "fix", trigger: { event: "issues", action: "labeled", deliveryId: "orig", sender: { id: 9 }, matched: { index: 0, type: "label" } } });
    writeRecord(logsDir, { jobId, kind: "github", target: "org/repo#7", outcome: "failed", reason: "exit-1" });
    const planned = await planEnded(v, { url: URL12, logsDir, jobId, triggersPath });
    assert.ok(planned.plan, JSON.stringify(planned));
    const rerun = await enqueueRerun(planned.plan, { url: URL12, lifecycleFeed });
    assert.equal(rerun.ok, true, JSON.stringify(rerun));
    assert.deepEqual(linesOf(rerun.jobId).map(({ ts: at, ...line }) => line), [{ v: 1, event: "admitted", writer: "console", host: "mini1", jobId: rerun.jobId, kind: "github", trigger: 0, target }]);
    assert.equal((await enqueueRerun(planned.plan, { url: URL12, interventionOrigin: "agent", lifecycleFeed: { mark: () => () => assert.fail("nothing was queued") } })).ok === true, false, "the same press again");
    // `duringRetry(job)` stands at the moment Valkey is asked, as a worker's pickup does.
    const during = (retry) => (...args) => {
      const queue = makeQueue(...args);
      const getJob = queue.getJob.bind(queue);
      queue.getJob = async (id) => { const job = await getJob(id); if (job) { const real = job.retry.bind(job); job.retry = (...given) => retry(() => real(...given)); } return job; };
      return queue;
    };
    // One that Valkey refuses has no line.
    const expect = await expectOf("gh-f3");
    const refused = await retryFailedJob({ url: URL12, jobId: "gh-f3", expect, lifecycleFeed, queueFn: during(async () => { throw new Error("ERR no"); }) });
    assert.notEqual(refused.ok, true, JSON.stringify(refused));
    assert.deepEqual(linesOf("gh-f3").map((line) => line.event), ["ended"]);
    // A worker that has the job, and is done with it, before Valkey's answer is read: its `ended` stays the last word.
    const quick = during(async (real) => { const got = await real(); for (const event of ["started", "ended"]) ofWorker.write(event, { jobId: "gh-f3", outcome: "completed" }); return got; });
    assert.equal((await retryFailedJob({ url: URL12, jobId: "gh-f3", expect, lifecycleFeed, queueFn: quick })).ok, true);
    assert.deepEqual(linesOf("gh-f3").map((line) => line.event), ["ended", "started", "ended"]);
    // The notice that wakes a dated request is in no line of the feed, so its retry is in none.
    assert.equal((await retryFailedJob({ url: URL12, jobId: "gh-f4", expect: await expectOf("gh-f4"), lifecycleFeed })).ok, true);
    assert.deepEqual(linesOf("gh-f4"), []);
  } finally {
    release();
    await busy?.close();
    await v.done();
  }
});

test("issue #1724: a window is freed for the run that holds it alone, and only once that run ended", async () => {
  const freed = async (state, { owner = "gh-1", asked = "gh-1", fails = false } = {}) => {
    const taken = [];
    const queue = { getJob: async (id) => (state === null ? undefined : { getState: async () => { if (fails) throw new Error("down"); return state; }, removeDeduplicationKey: async () => taken.push(id) }) };
    return [await freedWindow(queue, asked, owner), taken.length];
  };
  for (const state of ["completed", "failed"]) assert.deepEqual(await freed(state), [true, 1], state);
  for (const state of ["waiting", "prioritized", "delayed", "active", "unknown", null]) assert.deepEqual(await freed(state), [false, 0], String(state));
  assert.deepEqual(await freed("completed", { owner: "gh-2" }), [false, 0], "another run's window");
  assert.deepEqual(await freed("completed", { fails: true }), [false, 0]);
});

test("issue #1724: a person re-runs the very run that holds the window as soon as it ended: two presses at once make one run, and an agent waits", live, async () => {
  const v = await freshValkey();
  const dir = tempDir("pd-1724-rerun-"), logsDir = join(dir, "logs"), triggersPath = join(dir, "triggers.json");
  try {
    forgeTriggers(triggersPath, [{ on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "fix", provider: "anthropic", model: "claude-sonnet-5-5" } }]);
    await beat(v.redis, "mini1", "");
    const q = await v.q("pi-jobs");
    const { jobId } = await enqueueForgeJob(q, "github", { repo: "org/repo", target: { type: "issue", number: 7, title: "T", body: "B" }, flow: "fix", trigger: { event: "issues", action: "labeled", deliveryId: "orig", sender: { id: 9 }, matched: { index: 0, type: "label", label: "pi" } }, provider: "anthropic", model: "claude-sonnet-5-5" });
    writeRecord(logsDir, { jobId, kind: "github", target: "org/repo#7", outcome: "failed", reason: "exit-1" });
    let n = 0;
    const plan = async () => { const got = await planEnded(v, { url: URL12, logsDir, jobId, triggersPath, random: (size) => Buffer.alloc(size, ++n) }); assert.ok(got.plan, JSON.stringify(got)); return got.plan; };
    const agent = await enqueueRerun(await plan(), { url: URL12, interventionOrigin: "agent" });
    assert.equal(agent.deduplicated, true, "an agent's waits for the window");
    assert.equal(agent.survivingJobId, jobId);
    const [a, b] = await Promise.all([plan(), plan()].map(async (one) => enqueueRerun(await one, { url: URL12 })));
    assert.deepEqual([a, b].map((one) => one.ok === true).sort(), [false, true], JSON.stringify([a, b]));
    const [made, held] = a.ok ? [a, b] : [b, a];
    assert.equal(held.deduplicated, true);
    assert.equal(held.survivingJobId, made.jobId, "the second meets the first one's run");
    assert.equal((await enqueueRerun(await plan(), { url: URL12 })).survivingJobId, made.jobId, "and so does a third");
    assert.deepEqual((await q.getJobs(["waiting", "prioritized", "delayed"])).map((job) => job.id), [made.jobId]);
  } finally { await v.done(); }
});

test("issue #1456: a folder run's re-run keeps its own turns and dollar cap, through the plan and the queue, and one with neither plans as it did", live, async () => {
  const v = await freshValkey();
  const logsDir = join(tempDir("pd-1456-rerun-"), "logs");
  const local = { localRepoProblemFn: () => null, gitDirtyFn: () => false };
  try {
    const run = { kind: "local", folder: "/srv/site", flow: "tidy", task: "t" };
    const shared = await makeFailed(v, "pi-jobs", [{ id: "local-own", data: { ...run, maxTurns: 5, maxCostUsd: "2.00" } }, { id: "local-plain", data: run }]);
    const plan = async (jobId) => {
      writeRecord(logsDir, { jobId, kind: "local", target: "/srv/site", outcome: "failed", reason: "exit-1" });
      const got = await planEnded(v, { url: URL12, logsDir, jobId, triggersPath: null, env: {}, ...local });
      assert.equal(got.refusal, undefined);
      return got.plan;
    };
    const own = await plan("local-own");
    assert.deepEqual([own.job.maxTurns, own.job.maxCostUsd, own.runFields.maxTurns, own.runFields.maxCostUsd], [5, "2.00", 5, "2.00"]);
    assert.equal(own.reserve.dollarsMicros, 2_000_000, "and it reserves that cap");
    const queued = await enqueueRerun(own, { url: URL12, ...local });
    assert.equal(queued.ok, true, JSON.stringify(queued));
    const { data } = await shared.getJob(queued.jobId);
    assert.deepEqual([data.maxTurns, data.maxCostUsd], [5, "2.00"]);
    const plain = await plan("local-plain");
    assert.deepEqual(plain.job, { folder: "/srv/site", flow: "tidy", task: "t" }, "nothing of its own is made up");
    assert.deepEqual([plain.runFields.maxTurns, plain.runFields.maxCostUsd], [undefined, null], "so the preview says the deployment's");
  } finally {
    await v.done();
  }
});

test("issue #1358: a task made in the console with a skill of its own runs again as its automation does now, with none of that run's choices", live, async () => {
  const v = await freshValkey();
  const dir = tempDir("pd-1358-rerun-");
  const logsDir = join(dir, "logs");
  const triggersPath = join(dir, "triggers.json");
  try {
    forgeTriggers(triggersPath, [{ on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "fix", maxTurns: 60 } }]);
    const shared = await v.q("pi-jobs");
    const task = { repo: "org/repo", target: { type: "issue", number: 9, title: "T", body: "B" }, flow: "docs", maxTurns: 5, startedBy: "new-task", newTask: { project: "web", by: "ops", options: ["flow", "maxTurns"], flow: "fix" }, trigger: { event: "issues", action: "new-task", deliveryId: "console-task-0123456789abcdef", sender: {}, matched: { index: 0, type: "label", label: "pi" } } };
    const { jobId } = await enqueueForgeJob(shared, "github", task);
    writeRecord(logsDir, { jobId, kind: "github", target: "org/repo#9", outcome: "failed", reason: "exit-1" });
    const { plan, refusal } = await planEnded(v, { url: URL12, logsDir, jobId, triggersPath });
    assert.equal(refusal, undefined);
    assert.deepEqual([plan.job.flow, plan.job.maxTurns, plan.job.startedBy, plan.job.newTask], ["fix", 60, undefined, undefined]);
    forgeTriggers(triggersPath, [{ on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "docs" } }]);
    assert.match((await planEnded(v, { url: URL12, logsDir, jobId, triggersPath })).refusal, /runs "docs" now, not "fix"/, "its automation is the one it was started for, never one that runs the skill it was given");
  } finally {
    await v.done();
  }
});

test("planRerun and rerunRefusalOf agree on every cheap refusal, both ways: the planner asks it first, with the same bytes (issue #710)", live, async () => {
  const v = await freshValkey();
  const dir = tempDir("pd-710-rerun-agree-");
  const logsDir = join(dir, "logs");
  const triggersPath = join(dir, "triggers.json");
  try {
    forgeTriggers(triggersPath);
    const shared = await v.q("pi-jobs");
    const forge = { kind: "github", repo: "org/repo", target: { type: "issue", number: 7 }, flow: "fix", trigger: { matched: { index: 0, type: "label", label: "pi" } } };
    // [name, record, the job's data (undefined: no job in the queue)]
    const cases = [
      ["forge data gone", { jobId: "gh-gone", kind: "github" }, undefined],
      ["local data gone", { jobId: "local-gone", kind: "local" }, undefined],
      ["a forge /command", { jobId: "gh-cmd", kind: "github" }, { ...forge, flow: undefined, command: "triage" }],
      ["a local /command", { jobId: "local-cmd", kind: "local" }, { kind: "local", folder: dir, flow: "f", command: "tidy" }],
      ["a parked answer", { jobId: "gh-reply", kind: "github" }, { ...forge, parkedReply: true }],
      ["an unsupported kind", { jobId: "jira-1", kind: null }, { kind: "jira" }],
      // Cheap checks that pass: the planner goes on and refuses (or plans) for its own reasons, never a cheap one.
      ["a forge run past the cheap checks", { jobId: "gh-ok", kind: "github" }, forge],
      ["a local run past the cheap checks", { jobId: "local-ok", kind: "local" }, { kind: "local", folder: join(dir, "not-a-repo"), flow: "f" }],
    ];
    const cheap = new Set();
    for (const [, record, data] of cases) {
      writeRecord(logsDir, { ...record, outcome: "completed", endedAt: new Date().toISOString() });
      if (data !== undefined) await shared.add("job", data, { jobId: record.jobId });
      const held = (await shared.getJob(record.jobId))?.data ?? null;
      const said = rerunRefusalOf(record, Date.now(), held);
      if (said !== null) cheap.add(said);
    }
    for (const [name, record] of cases) {
      const held = (await shared.getJob(record.jobId))?.data ?? null;
      const said = rerunRefusalOf(record, Date.now(), held);
      const planned = await planEnded(v, { url: URL12, logsDir, jobId: record.jobId, triggersPath });
      if (said !== null) assert.equal(planned.refusal, said, `${name}: the planner refuses with rerunRefusalOf's bytes`);
      else assert.ok(!cheap.has(planned.refusal), `${name}: passed by rerunRefusalOf, so the planner says no cheap refusal (${planned.refusal ?? "a plan"})`);
    }
    assert.ok(cheap.size >= 6, "every cheap refusal was met");
    assert.equal((await planEnded(v, { url: URL12, logsDir, jobId: "gh <x>" })).refusal, rerunRefusalOf({ jobId: "gh <x>" }, Date.now(), undefined), "a bad id");
  } finally {
    await v.done();
  }
});

test("a forge re-run takes its authority from the trigger NOW: deleted, replaced by another kind, narrowed, a console field never copied", live, async () => {
  const v = await freshValkey();
  const dir = tempDir("pd-642-rerun-auth-");
  const logsDir = join(dir, "logs");
  const triggersPath = join(dir, "triggers.json");
  try {
    const shared = await v.q("pi-jobs");
    // The retained job carries the WIDE fields it ran with, and a `console` field built by hand (enqueueForgeJob would
    // keep it), which a re-run must never carry: it is not an answer.
    const data = { kind: "github", mayMerge: true, mayMergePolicy: "a".repeat(64), repo: "org/repo", target: { type: "issue", number: 7, title: "T", body: "B" }, flow: "fix", maxCostUsd: "5", models: ["anthropic/claude-opus-5-5"], secretsProfile: "prod", image: "pi-job:wide", console: { by: "alice" }, trigger: { event: "issues", action: "labeled", deliveryId: "auth-1", sender: { id: 9 }, matched: { index: 1, type: "label", label: "pi" } } };
    await shared.add("github", data, { jobId: "gh-auth-1" });
    writeRecord(logsDir, { jobId: "gh-auth-1", kind: "github", target: "org/repo#7", outcome: "completed" });
    const cron = { on: { type: "cron", id: "n", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/tmp", flow: "audit", task: "t" } };
    const plan = () => planEnded(v, { url: URL12, logsDir, jobId: "gh-auth-1", triggersPath, env: {} });
    // Deleted: the file has nothing at index 1 any more.
    forgeTriggers(triggersPath, [cron]);
    assert.match((await plan()).refusal, /^the trigger that started this run changed or is gone; start it again from the forge \(no trigger row 2 any more\)/);
    // Replaced: the label trigger above it was deleted, so index 1 is now a comment trigger (another kind of authority).
    forgeTriggers(triggersPath, [cron, { on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix" } }]);
    assert.match((await plan()).refusal, /changed or is gone; .*is a comment trigger now, not label/);
    // Another forge's trigger at that index.
    forgeTriggers(triggersPath, [cron, { on: { type: "label", any: ["pi"] }, run: { kind: "gitlab", flow: "fix" } }]);
    assert.match((await plan()).refusal, /changed or is gone; .*is a gitlab trigger now, not github/);
    // The same type but no longer selecting the label that matched, or running another flow, or a command.
    forgeTriggers(triggersPath, [cron, { on: { type: "label", any: ["other"] }, run: { kind: "github", flow: "fix" } }]);
    assert.match((await plan()).refusal, /no longer selects the label pi/);
    forgeTriggers(triggersPath, [cron, { on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "review" } }]);
    assert.match((await plan()).refusal, /runs "review" now, not "fix"/);
    forgeTriggers(triggersPath, [cron, { on: { type: "label", any: ["pi"] }, run: { kind: "github", command: "triage" } }]);
    assert.match((await plan()).refusal, /changed or is gone/);
    // Narrowed: the same trigger with a smaller cap, one model, no secret profile, the default image. The re-run takes
    // exactly those, never the retained wide ones.
    forgeTriggers(triggersPath, [cron, { on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "fix", maxCostUsd: "0.5", models: ["anthropic/claude-sonnet-5-5"], fallbackModels: ["anthropic/claude-sonnet-5-5"] } }]);
    const narrowed = await plan();
    assert.ok(narrowed.plan, JSON.stringify(narrowed));
    assert.equal(narrowed.plan.job.maxCostUsd, "0.5");
    assert.deepEqual(narrowed.plan.job.models, ["anthropic/claude-sonnet-5-5"]);
    assert.deepEqual(narrowed.plan.job.fallbackModels, ["anthropic/claude-sonnet-5-5"]);
    for (const k of ["secretsProfile", "image", "console", "mayMerge", "mayMergePolicy"]) assert.equal(k in narrowed.plan.job, false, `${k} is not replayed from the retained job`);
    assert.deepEqual(narrowed.plan.runFields, { flow: "fix", model: null, models: ["anthropic/claude-sonnet-5-5"], fallbackModels: ["anthropic/claude-sonnet-5-5"], maxCostUsd: "0.5", secretsProfile: null, image: null, backend: null });
    assert.equal(narrowed.plan.reserve.capMicros, 500_000, "the reserve is the narrowed cap");
    assert.equal(narrowed.plan.queue, "pi-jobs", "no secret profile any more: the shared queue");
    assert.deepEqual([narrowed.plan.job.repo, narrowed.plan.job.target, narrowed.plan.job.trigger.matched], [data.repo, data.target, data.trigger.matched], "the where is the retained job's");
    // A comment run's `<phrase> <flow>` override re-runs while the file still routes that flow, but never through a
    // comment trigger that has become a command.
    const said = { ...data, flow: "review", console: undefined, trigger: { event: "issue_comment", action: "created", deliveryId: "auth-2", sender: { id: 9 }, matched: { index: 1, type: "comment", phrase: "@pi" }, comment: { body: "@pi review", author_association: "MEMBER" } } };
    await shared.add("github", said, { jobId: "gh-auth-2" });
    writeRecord(logsDir, { jobId: "gh-auth-2", kind: "github", target: "org/repo#7", outcome: "completed" });
    const review = { on: { type: "label", any: ["rv"] }, run: { kind: "github", flow: "review" } };
    forgeTriggers(triggersPath, [review, { on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix", maxCostUsd: "0.25" } }]);
    const overridden = await planEnded(v, { url: URL12, logsDir, jobId: "gh-auth-2", triggersPath, env: {} });
    assert.deepEqual([overridden.plan?.job.flow, overridden.plan?.job.maxCostUsd], ["review", "0.25"], "the override's flow, the comment trigger's fields");
    // The phrase it answered changed (issue #918's review): another comment trigger's authority, refused here by name.
    forgeTriggers(triggersPath, [review, { on: { type: "comment", phrase: "@bot" }, run: { kind: "github", flow: "fix" } }]);
    assert.match((await planEnded(v, { url: URL12, logsDir, jobId: "gh-auth-2", triggersPath, env: {} })).refusal, /changed or is gone; .*no longer answers the phrase it matched/);
    forgeTriggers(triggersPath, [review, { on: { type: "comment", phrase: "@pi" }, run: { kind: "github", command: "triage" } }]);
    assert.match((await planEnded(v, { url: URL12, logsDir, jobId: "gh-auth-2", triggersPath, env: {} })).refusal, /changed or is gone; .*runs a command now/);
    forgeTriggers(triggersPath, [{ on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix" } }, cron]);
    // (index 1 is the cron entry now)
    assert.match((await planEnded(v, { url: URL12, logsDir, jobId: "gh-auth-2", triggersPath, env: {} })).refusal, /changed or is gone; .*is a local trigger now, not github/);
    // A pull request run's action: the trigger at its index must still fire on it.
    await shared.add("github", { ...data, console: undefined, target: { type: "pull_request", number: 9, title: "t", body: "b" }, trigger: { event: "pull_request", action: "opened", deliveryId: "auth-4", sender: { id: 9 }, matched: { index: 1, type: "pull_request", action: "opened" } } }, { jobId: "gh-auth-4" });
    writeRecord(logsDir, { jobId: "gh-auth-4", kind: "github", target: "org/repo#9", outcome: "completed" });
    forgeTriggers(triggersPath, [cron, { on: { type: "pull_request", action: ["opened", "synchronize"] }, run: { kind: "github", flow: "fix" } }]);
    assert.ok((await planEnded(v, { url: URL12, logsDir, jobId: "gh-auth-4", triggersPath, env: {} })).plan, "still fires on opened");
    forgeTriggers(triggersPath, [cron, { on: { type: "pull_request", action: ["synchronize"] }, run: { kind: "github", flow: "fix" } }]);
    assert.match((await planEnded(v, { url: URL12, logsDir, jobId: "gh-auth-4", triggersPath, env: {} })).refusal, /no longer fires on opened/);
    // A replica re-runs as itself only while the trigger still races that many.
    await shared.add("github", { ...data, console: undefined, replica: 2, replicas: 2, trigger: { ...data.trigger, deliveryId: "auth-3" } }, { jobId: "gh-auth-3" });
    writeRecord(logsDir, { jobId: "gh-auth-3", kind: "github", target: "org/repo#7", outcome: "completed" });
    forgeTriggers(triggersPath, [cron, { on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "fix", replicas: 2 } }]);
    const replica = await planEnded(v, { url: URL12, logsDir, jobId: "gh-auth-3", triggersPath, env: {} });
    assert.deepEqual([replica.plan?.job.replica, replica.plan?.job.replicas], [2, 2]);
    forgeTriggers(triggersPath, [cron, { on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "fix" } }]);
    assert.match((await planEnded(v, { url: URL12, logsDir, jobId: "gh-auth-3", triggersPath, env: {} })).refusal, /start it again from the forge \(it no longer runs replica 2\)/);
  } finally {
    await v.done();
  }
});

test("planRerun of a local run re-runs its folder, flow and task on this host's queue, after the folder rule", live, async () => {
  const v = await freshValkey();
  const logsDir = join(tempDir("pd-642-rerun-l-"), "logs");
  let at = Date.UTC(2026, 9, 30, 12);
  const now = () => at;
  try {
    const folder = gitRepo("pd-642-repo-");
    const shared = await v.q("pi-jobs");
    await shared.add("local", { kind: "local", folder, flow: "fix", task: "do it", chainDepth: 1 }, { jobId: "local-abc" });
    writeRecord(logsDir, { jobId: "local-abc", kind: "local", target: "local:x", outcome: "completed" });
    const env = { PI_WORKER_NAME: "mini1" };
    const planned = await planEnded(v, { url: URL12, logsDir, jobId: "local-abc", env });
    assert.deepEqual([planned.plan.kind, planned.plan.queue, planned.plan.job], ["local", "pi-jobs@mini1", { folder, flow: "fix", task: "do it" }], "a root run: the folder, flow and task only");
    const ok = await enqueueRerun(planned.plan, { url: URL12, now });
    assert.equal(ok.ok, true);
    assert.equal(ok.queue, "pi-jobs@mini1");
    const queued = await (await v.q("pi-jobs@mini1")).getJob(ok.jobId);
    assert.deepEqual([queued.data.folder, queued.data.flow, queued.data.task], [folder, "fix", "do it"]);
    // The same run again in the same minute: the local dedup answers, and the enqueue says nothing new was queued.
    const again = await enqueueRerun(planned.plan, { url: URL12, now });
    assert.equal(again.deduplicated, true);
    assert.match(again.refusal, /an identical run was queued/);
    at += 60_000;
    const nextMinute = await enqueueRerun(planned.plan, { url: URL12, now });
    assert.equal(nextMinute.ok, true, "a different minute admits another deliberate re-run");
    assert.notEqual(nextMinute.jobId, ok.jobId);
    // The folder rule: a dirty tree refuses at the plan, and at the enqueue when it turned dirty after the preview.
    writeFileSync(join(folder, "dirty"), "x\n");
    assert.match((await planEnded(v, { url: URL12, logsDir, jobId: "local-abc", env })).refusal, /uncommitted changes/);
    assert.match((await enqueueRerun(planned.plan, { url: URL12, now })).refusal, /uncommitted changes .*not so at the preview/);
    // Expired data names its retention.
    writeRecord(logsDir, { jobId: "local-old", kind: "local", target: "local:x", outcome: "completed" });
    assert.match((await planEnded(v, { url: URL12, logsDir, jobId: "local-old", env })).refusal, /24 hours after it completes and 7 days after it fails/);
  } finally {
    await v.done();
  }
});

test("planRerun of a chained child's folder run keeps the thinking level it carried, stamped for a worker that reads it (#1409)", live, async () => {
  const v = await freshValkey();
  const logsDir = join(tempDir("pd-1409-rerun-l-"), "logs");
  try {
    const folder = gitRepo("pd-1409-repo-");
    const shared = await v.q("pi-jobs");
    await shared.add("local", { kind: "local", folder, flow: "fix", task: "do it", chainDepth: 1, parentJobId: "local-parent", thinkingLevel: "xhigh", dataVersion: 20 }, { jobId: "local-think" });
    writeRecord(logsDir, { jobId: "local-think", kind: "local", target: "local:x", outcome: "completed" });
    const env = { PI_WORKER_NAME: "mini1" };
    const planned = await planEnded(v, { url: URL12, logsDir, jobId: "local-think", env });
    assert.deepEqual(planned.plan.job, { folder, flow: "fix", task: "do it", thinkingLevel: "xhigh" });
    const told = [], order = [], lifecycleFeed = { mark: () => (order.push("mark"), (event, fields) => (order.push("line"), told.push([event, fields]))) };
    const queueFn = (...args) => {
      const queue = makeQueue(...args), add = queue.add.bind(queue);
      queue.add = async (...given) => { order.push("add"); return add(...given); };
      return queue;
    };
    const ok = await enqueueRerun(planned.plan, { url: URL12, lifecycleFeed, queueFn, now: () => Date.UTC(2026, 9, 30, 12) });
    assert.equal(ok.ok, true);
    assert.deepEqual(order, ["mark", "add", "line"], "what a worker writes from the add on is seen");
    assert.deepEqual(told, [["admitted", { jobId: ok.jobId, kind: "local", trigger: null, target: { folder }, recoveryOf: null }]], "a folder's run is in the feed too (#1780)");
    const queued = await (await v.q("pi-jobs@mini1")).getJob(ok.jobId);
    assert.deepEqual([queued.data.thinkingLevel, queued.data.dataVersion], ["xhigh", 20]);
  } finally {
    await v.done();
  }
});

test("planRerun of a cron run fires its trigger as the file says now (`pi-dispatch run --trigger`'s path)", live, async () => {
  const v = await freshValkey();
  const dir = tempDir("pd-642-rerun-c-");
  const logsDir = join(dir, "logs");
  const triggersPath = join(dir, "triggers.json");
  const now = () => Date.parse("2026-10-15T12:34:56Z");
  try {
    const folder = gitRepo("pd-642-cron-");
    writeFileSync(triggersPath, JSON.stringify({ triggers: [{ on: { type: "cron", id: "nightly", pattern: "0 3 * * *" }, run: { kind: "local", folder, flow: "audit", task: "t" } }] }));
    writeRecord(logsDir, { jobId: "repeat:nightly:1760500000000", kind: "local", target: "local:x", outcome: "completed" });
    const planned = await planEnded(v, { url: URL12, logsDir, jobId: "repeat:nightly:1760500000000", triggersPath, env: {}, now });
    assert.equal(planned.plan.kind, "cron");
    assert.equal(planned.plan.queue, "pi-jobs");
    assert.equal(planned.plan.job.flow, "audit");
    const told = [], lifecycleFeed = { mark: () => (event, fields) => told.push([event, fields]) };
    const ok = await enqueueRerun(planned.plan, { url: URL12, now, lifecycleFeed });
    assert.deepEqual(ok, { ok: true, jobId: manualTriggerJobId({ triggerId: "nightly", now: new Date(now()) }), queue: "pi-jobs" });
    assert.deepEqual(told, [["admitted", { jobId: ok.jobId, kind: "local", trigger: "nightly", target: { folder }, recoveryOf: null }]], "and an automation's (#1780)");
    writeFileSync(triggersPath, JSON.stringify({ triggers: [] }));
    assert.match((await planEnded(v, { url: URL12, logsDir, jobId: "repeat:nightly:1760500000000", triggersPath, env: {}, now })).refusal, /no cron trigger with id "nightly" .* any more/);
    assert.match((await planEnded(v, { url: URL12, logsDir, jobId: "repeat:nightly:1760500000000", env: {}, now })).refusal, /triggers file is not known here/);
  } finally {
    await v.done();
  }
});

test("planRerun's cron refusals and its fleet flag: another host's trigger, a /command trigger, and fleet = PI_WORKER_NAME set", live, async () => {
  const v = await freshValkey();
  const dir = tempDir("pd-642-rerun-cs-");
  const logsDir = join(dir, "logs");
  const triggersPath = join(dir, "triggers.json");
  try {
    writeFileSync(triggersPath, JSON.stringify({ triggers: [] }));
    await v.q("pi-jobs");
    writeRecord(logsDir, { jobId: "repeat:nightly:1760500000000", kind: "local", target: "local:x", outcome: "completed" });
    const seen = [];
    const plan = (schedule, env = {}) => planEnded(v, { url: URL12, logsDir, jobId: "repeat:nightly:1760500000000", triggersPath, env, loadSchedulesFn: (cfg, opts) => (seen.push(opts), [schedule]) });
    assert.match((await plan({ schedulerId: "nightly", unserved: true, data: { folder: "/elsewhere", flow: "f" } })).refusal, /cron trigger "nightly" runs on another host: its folder is not on this machine/);
    assert.match((await plan({ schedulerId: "nightly", data: { folder: "/x", command: "triage" } })).refusal, /cron trigger "nightly" runs the command \/triage, and a \/command run is not re-run from the console/);
    // The fleet flag the loader is asked with: whether this deployment names its worker (a fleet member), as the worker's own loader is.
    seen.length = 0;
    await plan({ schedulerId: "other" }, { PI_WORKER_NAME: "mini1" });
    await plan({ schedulerId: "other" }, { PI_WORKER_NAME: "" });
    await plan({ schedulerId: "other" }, {});
    assert.deepEqual(seen, [{ fleet: true }, { fleet: false }, { fleet: false }]);
  } finally {
    await v.done();
  }
});

test("planRerun of a local run that named no flow (blank) is refused by name", live, async () => {
  const v = await freshValkey();
  const logsDir = join(tempDir("pd-642-rerun-nf-"), "logs");
  try {
    const shared = await v.q("pi-jobs");
    await shared.add("local", { kind: "local", folder: "/srv/x", flow: "  ", task: "t" }, { jobId: "local-noflow" });
    writeRecord(logsDir, { jobId: "local-noflow", kind: "local", target: "local:x", outcome: "completed" });
    assert.equal((await planEnded(v, { url: URL12, logsDir, jobId: "local-noflow", localRepoProblemFn: () => null, gitDirtyFn: () => false })).refusal, "local-noflow named no flow, and a run needs one");
  } finally {
    await v.done();
  }
});

test("the reserve of a re-run and a parked answer uses the deployment's model endpoints and PI_ALLOWED_MODELS (the worker's inputs)", live, async () => {
  const v = await freshValkey();
  const dir = tempDir("pd-642-reserve-");
  const logsDir = join(dir, "logs");
  const triggersPath = join(dir, "triggers.json");
  try {
    const modelEndpoints = { endpoints: [{ id: "mac-ollama", host: "host.docker.internal", port: 11434, slots: 2, keyless: true }], models: { providers: { "local-ollama": { api: "openai-completions", baseUrl: "http://host.docker.internal:11434/v1", apiKey: "$PI_DISPATCH_KEYLESS", models: [{ id: "q" }] } } } };
    writeFileSync(
      triggersPath,
      JSON.stringify({
        triggers: [
          { on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "fix", provider: "local-ollama", model: "q", resume: true, awaitInput: true } },
          { on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix", provider: "local-ollama", model: "q", resume: true } },
        ],
      }),
    );
    const shared = await v.q("pi-jobs");
    const data = { repo: "org/repo", target: { type: "issue", ...ISSUE }, flow: "fix", provider: "local-ollama", model: "q", resume: true, awaitInput: true, trigger: { event: "issues", action: "labeled", deliveryId: "z-1", sender: { id: 5 }, matched: { index: 0, type: "label", label: "pi" } } };
    const { jobId } = await enqueueForgeJob(shared, "github", data);
    writeRecord(logsDir, { jobId, kind: "github", target: "org/repo#7", outcome: "completed", reason: "awaiting-input", endedAt: "2026-10-15T10:00:00.000Z" });
    const now = () => Date.parse("2026-10-15T11:00:00Z");
    const env = { PI_MAX_COST_USD: "2" };
    const rerun = (over) => planEnded(v, { url: URL12, logsDir, jobId, triggersPath, env, ...over });
    const answer = (over) => planParkedAnswer({ url: URL12, logsDir, jobId, text: "ok", by: "alice", triggersPath, env, runsFn: async () => [], now, ...over });
    for (const [what, fn] of [["re-run", rerun], ["parked answer", answer]]) {
      assert.equal((await fn({ modelEndpoints })).plan.reserve.dollarsMicros, 0, `${what}: zero-rated on the declared endpoint, so $0`);
      assert.equal((await fn({})).plan.reserve.dollarsMicros, 2_000_000, `${what}: without the snapshot, fail closed to the cap`);
      const listed = await fn({ modelEndpoints, env: { ...env, PI_ALLOWED_MODELS: "local-ollama/q,anthropic/claude-sonnet-5-5" } });
      assert.equal(listed.plan.reserve.dollarsMicros, 2_000_000, `${what}: the deployment's list holds a hosted model, so the cap`);
    }
  } finally {
    await v.done();
  }
});

// ---- answering a parked run ----

/** The triggers file for a forge: a label trigger that parks, and the comment trigger a reply goes through. */
function parkedTriggers(path, kind) {
  writeFileSync(
    path,
    JSON.stringify({
      version: 7,
      triggers: [
        { on: { type: "label", any: ["pi"] }, run: { kind, flow: "fix", resume: true, awaitInput: true } },
        { on: { type: "comment", phrase: "@pi" }, run: { kind, flow: "fix", mayMerge: true, resume: true, awaitInput: true, progress: true, statusComment: true, recover: true, steer: true, model: "claude-sonnet-5-5", provider: "anthropic", maxCostUsd: "1.25", instructions: "be brief", excludeExtensions: ["pi-lint"], excludeExtensionTools: ["lint_run"], privateEndpoints: ["dev-board"] } },
      ],
    }),
  );
}

const ISSUE = { number: 7, title: "Flaky test", body: "It fails on Mondays" };
const PARKED = "pi-awaiting-input";

for (const targetType of ["issue", "pull_request"]) {
  test(`an approval decision on ${targetType} is bound to its original request and current gate declaration`, live, async () => {
  const v = await freshValkey();
  const dir = tempDir("pd-649-approval-");
  const logsDir = join(dir, "logs");
  const triggersPath = join(dir, "triggers.json");
  const gateFields = { gates: ["budget-raise", "deploy:staging"], gateTimeout: 3, maxCostUsd: 2, gateBudgetRaiseUsd: 3.5 };
  try {
    writeFileSync(triggersPath, JSON.stringify({ triggers: [{ on: targetType === "issue" ? { type: "comment", phrase: "@pi" } : { type: "pull_request", action: ["opened"] }, run: { kind: "github", flow: "fix", resume: true, ...gateFields } }] }));
    const shared = await v.q("pi-jobs");
    const { jobId } = await enqueueForgeJob(shared, "github", { repo: "org/repo", target: { type: targetType, ...ISSUE, ...(targetType === "pull_request" ? { head: "fix/gated" } : {}) }, flow: "fix", resume: true, trigger: { event: "issue_comment", action: "created", deliveryId: "approval-orig", sender: { id: 5 }, matched: targetType === "issue" ? { index: 0, type: "comment", phrase: "@pi" } : { index: 0, type: "pull_request", action: "opened" }, comment: { body: "@pi fix", author_association: "OWNER" } }, ...gateFields });
    await shared.removeDeduplicationKey("org/repo#7:fix");
    writeRecord(logsDir, { jobId, kind: "github", target: "org/repo#7", outcome: "completed", reason: "awaiting-approval", approval: { requestId: "a".repeat(64), action: "budget-raise" }, endedAt: "2026-10-15T10:00:00.000Z" });
    const missing = await planParkedAnswer({ url: URL12, logsDir, jobId, text: "/approve", by: "alice", triggersPath, runsFn: async () => [], now: () => Date.parse("2026-10-15T11:00:00Z") });
    assert.match(missing.refusal, /approval request is no longer pending/);
    const store = makeApprovalStore({ redis: v.redis, now: () => Date.parse("2026-10-15T11:00:00Z") });
    const published = await store.publish({ requestId: "a".repeat(64), runId: jobId, kind: "github", repo: "org/repo", target: { type: targetType, number: ISSUE.number }, action: "budget-raise", toolCallId: "call-1", configDigest: "digest", sessionKey: "session", host: "worker", hostQueue: "pi-jobs@worker", createdAt: Date.parse("2026-10-15T10:00:00Z") });
    assert.equal(published.ok, true, JSON.stringify(published));
    const owner = await v.q("pi-jobs@worker");
    const got = await planParkedAnswer({ url: URL12, logsDir, jobId, text: "/approve", by: "alice", triggersPath, runsFn: async () => [], now: () => Date.parse("2026-10-15T11:00:00Z") });
    assert.ok(got.plan, JSON.stringify(got));
    assert.equal(got.plan.queue, "pi-jobs@worker", "preview reads the authoritative private session owner queue");
    assert.deepEqual([got.plan.jobId, got.plan.target], [jobId, "org/repo#7"], "the item and the run the preview names (issue #1357)");
    assert.equal(got.plan.job.trigger.comment.body, "/approve");
    assert.equal(got.plan.job.approvalRequestId, "a".repeat(64));
    assert.equal(got.plan.reserve.capMicros, 3_500_000, "approval previews the raised reservation without changing the original policy fields");
    for (const [key, value] of Object.entries(gateFields)) assert.deepEqual(got.plan.job[key], value, key);
    assert.deepEqual(got.plan.job.console, { by: "alice" });
    assert.equal(got.plan.job.target.type, targetType);
    assert.equal(got.plan.job.parkedReply, targetType === "issue");
    if (targetType === "pull_request") assert.equal(got.plan.job.target.head, "fix/gated");
    const queued = await enqueueParkedAnswer({ ...got.plan, queue: "pi-jobs" }, { url: URL12 });
    assert.equal(queued.ok, true, JSON.stringify(queued));
    assert.equal(queued.queue, "pi-jobs@worker", "confirmation reports the actual destination even when an older preview selected shared");
    assert.equal((await owner.getJob(queued.jobIds[0])).data.approvalRequestId, "a".repeat(64));
    assert.equal(await shared.getJob(queued.jobIds[0]), undefined);
    assert.equal((await store.decide({ requestId: "a".repeat(64), decisionId: queued.jobIds[0], decision: "approved", actor: { kind: "operator", id: "b".repeat(64) } })).ok, true);
    const decided = await planParkedAnswer({ url: URL12, logsDir, jobId, text: "/decline", by: "alice", triggersPath, runsFn: async () => [], now: () => Date.parse("2026-10-15T11:00:00Z") });
    assert.match(decided.refusal, /approval request is no longer pending/);
  } finally {
    await v.done();
  }
});

}

test("issue #1357: an approval whose trigger changed is planned and ended by a person, judged on the live file both times; one that follows its trigger is not, and a later refused run does not answer it", live, async () => {
  const v = await freshValkey();
  const dir = tempDir("pd-1357-approval-end-");
  const logsDir = join(dir, "logs");
  const triggersPath = join(dir, "triggers.json");
  const gateFields = { gates: ["budget-raise"], maxCostUsd: 5, gateBudgetRaiseUsd: 8 };
  const write = (over = {}) => writeFileSync(triggersPath, JSON.stringify({ triggers: [{ on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix", resume: true, ...gateFields, ...over } }] }));
  const now = () => Date.parse("2026-12-13T11:00:00Z");
  const requestId = "e".repeat(64);
  try {
    write();
    const trigger = { event: "issue_comment", action: "created", deliveryId: "approval-end", sender: { id: 5 }, matched: { index: 0, type: "comment", phrase: "@pi" }, comment: { body: "@pi fix", author_association: "OWNER" } };
    const shared = await v.q("pi-jobs");
    const { jobId } = await enqueueForgeJob(shared, "github", { repo: "org/repo", target: { type: "issue", ...ISSUE }, flow: "fix", resume: true, trigger, ...gateFields });
    await shared.removeDeduplicationKey("org/repo#7:fix");
    writeRecord(logsDir, { jobId, kind: "github", target: "org/repo#7", outcome: "completed", reason: "awaiting-approval", approval: { requestId, action: "budget-raise" }, endedAt: "2026-12-13T10:00:00.000Z" });
    const store = makeApprovalStore({ redis: v.redis, now });
    const resumeJob = { kind: "github", repo: "org/repo", target: { type: "issue", number: ISSUE.number }, flow: "fix", resume: true, ...gateFields, trigger };
    assert.equal((await store.publish({ requestId, runId: jobId, kind: "github", repo: "org/repo", target: { type: "issue", number: ISSUE.number }, action: "budget-raise", toolCallId: "call-1", configDigest: approvalConfigDigest(gateFields), sessionKey: "session", host: "worker", createdAt: Date.parse("2026-12-13T10:00:00Z"), resumeJob })).ok, true);
    const plan = (id = requestId) => planApprovalEnd({ url: URL12, requestId: id, triggersPath, now });
    const end = (p, by = "alice") => endApproval(p, { url: URL12, by, triggersPath, now });
    const follows = /still follows its trigger, so it is approved or declined, never ended; nothing was changed/;
    assert.match((await plan()).refusal, follows);
    // The run that would do the work again was refused over the request, and its record is the newer one on the item: the
    // request still waits, so it is still answered here, as the worker would take it.
    const approve = (text = "/approve") => planParkedAnswer({ url: URL12, logsDir, jobId, text, by: "alice", triggersPath, runsFn: async () => [{ jobId: "gh-refused", kind: "github", target: "org/repo#7", outcome: "policy", reason: "approval-pending", endedAt: "2026-12-13T10:30:00.000Z" }], now });
    assert.ok((await approve()).plan, "a later run refused over it is no answer");
    // Issue #1571: a request that holds a change to a protected file is approved under its lines alone, whatever surface asks; words and a decline still go.
    const kept = await v.redis.get(`run:approval:request:${requestId}`);
    await v.redis.set(`run:approval:request:${requestId}`, JSON.stringify({ ...JSON.parse(kept), change: JSON.stringify({ v: 1, step: "ask", files: [] }) }));
    assert.match((await approve()).refusal, /approved on its task's page, under its lines \(approval-change-console\); nothing was queued/);
    assert.ok((await approve("/decline not this way")).plan, "a decline goes as any other");
    // Issue #1606: it goes on with the payer of the run that asked, so on a plan's included credit it holds nothing in the dollar windows.
    const held = async () => (await approve("/decline not this way")).plan.reserve;
    assert.equal((await held()).onCredit, undefined);
    await writeLoginPin(v.redis, { runId: jobId, queuedAt: 1, logins: { anthropic: "claude-own" }, payers: { anthropic: "credit" } });
    assert.deepEqual(await held(), { slots: 1, dollarsMicros: 0, capMicros: 5_000_000, zeroRated: false, onCredit: "claude-own" });
    await v.redis.set(loginPinKey(jobId), "{");
    assert.deepEqual(await held(), { unknown: true });
    await v.redis.del(loginPinKey(jobId));
    await v.redis.set(`run:approval:request:${requestId}`, kept);
    write({ gateBudgetRaiseUsd: 20 });
    assert.equal((await approve()).refusal, APPROVAL_POLICY_MOVED);
    const got = await plan();
    assert.deepEqual(got.plan, { kind: "approval-end", requestId, jobId, forge: "github", target: "org/repo#7", action: "budget-raise" });
    write();
    assert.match((await end(got.plan)).invalid, follows, "put back since the preview");
    writeFileSync(triggersPath, "{ not json");
    assert.match((await plan()).refusal, /could not be judged here .*nothing was changed/);
    assert.match((await end(got.plan)).invalid, /could not be judged here/);
    assert.equal((await store.read(requestId)).request.state, "pending", "and none of that ended it");
    write({ gates: undefined, gateBudgetRaiseUsd: undefined });
    assert.ok((await plan()).plan, "its gates are gone, where no reply on the forge can end it either");
    const [one, two] = await Promise.all([end(got.plan), end(got.plan)]);
    assert.deepEqual([one.ok, two.ok], [true, true], "pressed twice");
    assert.match((await end(got.plan, "ada")).invalid, /has already ended/);
    assert.match((await plan()).refusal, /has already ended/);
    const ended = (await store.read(requestId)).request;
    assert.deepEqual([ended.state, ended.decision.decision], ["finished", "declined"]);
    assert.ok(!JSON.stringify(ended).includes("alice"), "who, as a digest alone");
    assert.deepEqual(await store.find(resumeJob), { ok: true, request: null }, "the item is free");
    assert.match((await plan("f".repeat(64))).refusal, /record is gone/);
    assert.match((await plan("nope")).refusal, /named by its record's id/);
    assert.deepEqual(await endApproval({ kind: "other" }, { url: URL12, by: "alice", triggersPath, now }), { refusal: "not an approval-end plan" });
  } finally {
    await v.done();
  }
});

test("issue #1238: an approval's named choice is one its request offers, sent as /choose, and reserves no raise", live, async () => {
  const v = await freshValkey();
  const dir = tempDir("pd-1238-approval-choice-");
  const logsDir = join(dir, "logs");
  const triggersPath = join(dir, "triggers.json");
  const gateFields = { gates: ["budget-raise"], maxCostUsd: 2, gateBudgetRaiseUsd: 3.5 };
  const now = () => Date.parse("2026-12-06T11:00:00Z");
  try {
    writeFileSync(triggersPath, JSON.stringify({ triggers: [{ on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix", resume: true, ...gateFields } }] }));
    const shared = await v.q("pi-jobs");
    const { jobId } = await enqueueForgeJob(shared, "github", { repo: "org/repo", target: { type: "issue", ...ISSUE }, flow: "fix", resume: true, trigger: { event: "issue_comment", action: "created", deliveryId: "approval-choice", sender: { id: 5 }, matched: { index: 0, type: "comment", phrase: "@pi" }, comment: { body: "@pi fix", author_association: "OWNER" } }, ...gateFields });
    await shared.removeDeduplicationKey("org/repo#7:fix");
    writeRecord(logsDir, { jobId, kind: "github", target: "org/repo#7", outcome: "completed", reason: "awaiting-approval", approval: { requestId: "c".repeat(64), action: "budget-raise" }, endedAt: "2026-12-06T10:00:00.000Z" });
    const store = makeApprovalStore({ redis: v.redis, now });
    const published = await store.publish({ requestId: "c".repeat(64), runId: jobId, kind: "github", repo: "org/repo", target: { type: "issue", number: ISSUE.number }, action: "budget-raise", toolCallId: "call-1", configDigest: "digest", sessionKey: "session", host: "worker", hostQueue: "pi-jobs@worker", createdAt: Date.parse("2026-12-06T10:00:00Z"), summary: "Raise the cap to finish the browser tests.", request: { priority: "high", choices: [{ key: "ship-what-works", label: "Ship what works", effect: "Opens the pull request with the 2 commits." }] } });
    assert.equal(published.ok, true, JSON.stringify(published));
    const got = await planParkedAnswer({ url: URL12, logsDir, jobId, text: "", choice: "ship-what-works", by: "alice", triggersPath, runsFn: async () => [], now });
    assert.ok(got.plan, JSON.stringify(got));
    assert.equal(got.plan.job.trigger.comment.body, "/choose ship-what-works", "the worker turns the key into the choice's words, from its own record");
    assert.deepEqual(got.plan.approval.choice, { key: "ship-what-works", label: "Ship what works" });
    assert.equal(got.plan.reserve.capMicros, 2_000_000, "a choice grants no raise: the trigger's own cap is reserved");
    assert.match((await planParkedAnswer({ url: URL12, logsDir, jobId, text: "", choice: "ship-it", by: "alice", triggersPath, runsFn: async () => [], now })).refusal, /does not offer that choice \(approval-choice-invalid\)/);
    assert.match((await planParkedAnswer({ url: URL12, logsDir, jobId, text: "/approve", choice: "ship-what-works", by: "alice", triggersPath, runsFn: async () => [], now })).refusal, /answered alone/);
    assert.match((await planParkedAnswer({ url: URL12, logsDir, jobId, text: "", choice: "Bad Key", by: "alice", triggersPath, runsFn: async () => [], now })).refusal, /one of the question's or the approval's keys/);
  } finally {
    await v.done();
  }
});

/** What each forge's receiver arm makes of a phrase-free reply on the parked issue: the real filter over the real config. */
function receiverReply(kind, triggersPath, body) {
  const cfg = {};
  const loaded = reloadTriggers({ PI_TRIGGERS_FILE: triggersPath }, cfg);
  assert.deepEqual(loaded, { ok: true });
  if (kind === "github") {
    return withAskedLogins(cfg.triggers, filter("issue_comment", { action: "created", sender: { id: 42 }, repository: { full_name: "org/repo" }, issue: { ...ISSUE, labels: [{ name: PARKED }] }, comment: { body, author_association: "MEMBER" } }, cfg, 1, "gh-delivery-1").job);
  }
  if (kind === "gitlab") {
    return withAskedLogins(cfg.triggers, filterGitLab({ objectKind: "note", action: "create", user: { id: 42 }, project: { id: 99, path: "org/repo" }, noteableType: "Issue", note: body, target: { iid: ISSUE.number, title: ISSUE.title, description: ISSUE.body, labels: [{ name: PARKED }] } }, cfg.triggers.gitlab, cfg.triggers.knownFlows, 1, true, "gl-delivery-1").job);
  }
  return withAskedLogins(cfg.triggers, filterForgejo("issue_comment", { action: "created", sender: { id: 42 }, repository: { full_name: "org/repo" }, isPull: false, issue: { ...ISSUE, labels: [{ name: PARKED }] }, comment: { body } }, cfg.triggers.forgejo, cfg.triggers.knownFlows, 1, true, "fj-delivery-1").job);
}

for (const kind of ["github", "gitlab", "forgejo"]) {
  test(`a console answer on ${kind} is the receiver's parked reply field for field, but for delivery id, sender, comment text and console`, live, async () => {
    const v = await freshValkey();
    const dir = tempDir(`pd-642-park-${kind}-`);
    const logsDir = join(dir, "logs");
    const triggersPath = join(dir, "triggers.json");
    try {
      parkedTriggers(triggersPath, kind);
      const shared = await v.q("pi-jobs");
      // The run that parked: a label job on the issue, kept in the queue with its data.
      const parkedData = { repo: "org/repo", ...(kind === "gitlab" ? { projectId: 99 } : {}), target: { type: "issue", ...ISSUE }, flow: "fix", resume: true, awaitInput: true, trigger: { event: "issues", action: "labeled", deliveryId: "orig-1", sender: { id: 5 }, matched: { index: 0, type: "label", label: "pi" } } };
      const { jobId } = await enqueueForgeJob(shared, kind, parkedData);
      // The park released its semantic window (releaseSemanticWindow), so an answer is not a duplicate of it.
      await shared.removeDeduplicationKey("org/repo#7:fix");
      writeRecord(logsDir, { jobId, kind, target: "org/repo#7", outcome: "completed", reason: "awaiting-input", endedAt: "2026-10-15T10:00:00.000Z" });
      const now = () => Date.parse("2026-10-15T11:00:00Z");
      const planned = await planParkedAnswer({ url: URL12, logsDir, jobId, text: "use\u0000 the staging db", by: "alice", triggersPath, runsFn: async () => [], random: (n) => Buffer.alloc(n, 1), now });
      assert.ok(planned.plan, JSON.stringify(planned));
      const consoleJob = planned.plan.job;
      const receiverJob = receiverReply(kind, triggersPath, "use the staging db");
      assert.equal(receiverJob.parkedReply, true, "the receiver routed it as a parked reply");
      const strip = (job) => {
        const { console: _c, trigger, ...rest } = job;
        const { deliveryId: _d, sender: _s, comment, ...t } = trigger;
        const { author_association: _a, ...c } = comment;
        return { ...rest, trigger: { ...t, comment: c } };
      };
      assert.deepEqual(strip(consoleJob), strip(receiverJob), "the same job but for the four named fields");
      assert.equal(consoleJob.trigger.comment.body, "use the staging db", "the answer, scrubbed of control characters");
      assert.deepEqual(consoleJob.console, { by: "alice" });
      assert.equal(consoleJob.trigger.deliveryId, "console-0101010101010101");
      assert.deepEqual(consoleJob.trigger.sender, { id: null });
      if (kind === "github") assert.equal(consoleJob.trigger.comment.author_association, "OWNER");
      else assert.equal("author_association" in consoleJob.trigger.comment, false, "only GitHub's comments carry an association");
      assert.equal(planned.plan.queue, "pi-jobs");
      assert.deepEqual(planned.plan.reserve, { slots: 1, dollarsMicros: 1_250_000, capMicros: 1_250_000, zeroRated: false });
      // Queued with the console field, and a second answer while it is queued is the semantic window's duplicate.
      const ok = await enqueueParkedAnswer(planned.plan, { url: URL12 });
      assert.deepEqual(ok, { ok: true, jobIds: [forgeDeliveryJobId(kind, "console-0101010101010101")], queue: "pi-jobs" });
      assert.deepEqual((await shared.getJob(ok.jobIds[0])).data.console, { by: "alice" });
      // Issue #647: once an answer is queued, the planner refuses a second one by name (no record yet, so the later-run
      // check cannot see it); the semantic window stays the enqueue's own backstop for a plan made before.
      const second = await planParkedAnswer({ url: URL12, logsDir, jobId, text: "again", by: "bob", triggersPath, runsFn: async () => [], now });
      assert.equal(second.refusal, `${jobId} is being answered: ${ok.jobIds[0]} is queued or running on ${planned.plan.job.repo}#${planned.plan.job.target.number}`);
      const racing = { ...planned.plan, job: { ...planned.plan.job, trigger: { ...planned.plan.job.trigger, deliveryId: "console-0202020202020202" } } };
      const dup = await enqueueParkedAnswer(racing, { url: URL12 });
      assert.equal(dup.deduplicated, true);
      assert.match(dup.refusal, /an answer to this issue is already queued or running/);
    } finally {
      await v.done();
    }
  });
}

test("planParkedAnswer refuses by name: not parked, already answered, a pull request, no reply route, bad text or name, expired data", live, async () => {
  const v = await freshValkey();
  const dir = tempDir("pd-642-park-no-");
  const logsDir = join(dir, "logs");
  const triggersPath = join(dir, "triggers.json");
  const now = () => Date.parse("2026-10-15T11:00:00Z");
  try {
    parkedTriggers(triggersPath, "github");
    const shared = await v.q("pi-jobs");
    const base = { repo: "org/repo", target: { type: "issue", ...ISSUE }, flow: "fix", resume: true, awaitInput: true, trigger: { event: "issues", action: "labeled", deliveryId: "p-1", sender: { id: 5 }, matched: { index: 0, type: "label", label: "pi" } } };
    const { jobId } = await enqueueForgeJob(shared, "github", base);
    writeRecord(logsDir, { jobId, kind: "github", target: "org/repo#7", outcome: "completed", reason: "awaiting-input", endedAt: "2026-10-15T10:00:00.000Z" });
    const plan = (over = {}) => planParkedAnswer({ url: URL12, logsDir, jobId, text: "ok", by: "alice", triggersPath, runsFn: async () => [], now, ...over });
    assert.ok((await plan()).plan);
    assert.match((await plan({ text: " \u0007 " })).refusal, /the answer is empty/);
    assert.match((await plan({ text: "x".repeat(8193) })).refusal, /above the 8192-byte limit/);
    assert.match((await plan({ by: "Alice!" })).refusal, /token's name/);
    // Issue #647 part 2: `panel` is the panel's reserved signature. A console token of that name cannot answer, and the
    // panel's answer is signed `panel` whatever `by` it passes, so the worker's trail says the panel answered.
    assert.match((await plan({ by: "panel" })).refusal, /console token is named "panel", the name the \/dispatch panel's answers are signed with/);
    assert.deepEqual((await plan({ by: "alice", from: "panel" })).plan.job.console, { by: "panel" });
    assert.deepEqual((await plan()).plan.job.console, { by: "alice" });
    // A later run on the same target answered it already.
    assert.match((await plan({ runsFn: async () => [{ jobId: "gh-later", kind: "github", target: "org/repo#7", endedAt: "2026-10-15T10:30:00.000Z" }] })).refusal, /already answered: gh-later ran on org\/repo#7 after it/);
    // A later run on the same target string by ANOTHER forge is another issue: it does not answer this one.
    assert.ok((await plan({ runsFn: async () => [{ jobId: "gl-later", kind: "gitlab", target: "org/repo#7", endedAt: "2026-10-15T10:30:00.000Z" }] })).plan);
    // An earlier run, or one on another issue, does not count.
    assert.ok((await plan({ runsFn: async () => [{ jobId: "gh-before", kind: "github", target: "org/repo#7", endedAt: "2026-10-15T09:00:00.000Z" }, { jobId: "gh-other", kind: "github", target: "org/repo#8", endedAt: "2026-10-15T10:30:00.000Z" }] })).plan);
    // The default window: a later record on this host is found without a runsFn.
    writeRecord(logsDir, { jobId: "gh-later-local", kind: "github", target: "org/repo#7", outcome: "completed", endedAt: "2026-10-15T10:45:00.000Z" });
    assert.match((await plan({ runsFn: null })).refusal, /already answered: gh-later-local/);
    // Not parked.
    writeRecord(logsDir, { jobId: "gh-done", kind: "github", target: "org/repo#9", outcome: "completed", endedAt: "2026-10-15T10:00:00.000Z" });
    assert.match((await plan({ jobId: "gh-done" })).refusal, /gh-done is not parked \(it ended completed\)/);
    // Parked on a pull request: its reply keeps the phrase.
    const pr = await enqueueForgeJob(shared, "github", { ...base, target: { type: "pull_request", number: 11, title: "t", body: "b" }, trigger: { ...base.trigger, deliveryId: "p-pr" } });
    writeRecord(logsDir, { jobId: pr.jobId, kind: "github", target: "org/repo#11", outcome: "completed", reason: "awaiting-input", endedAt: "2026-10-15T10:00:00.000Z" });
    assert.match((await plan({ jobId: pr.jobId })).refusal, /parked on a pull request/);
    // Expired data.
    writeRecord(logsDir, { jobId: "gh-expired", kind: "github", target: "org/repo#12", outcome: "completed", reason: "awaiting-input", endedAt: "2026-10-15T10:00:00.000Z" });
    assert.match((await plan({ jobId: "gh-expired" })).refusal, /no longer holds gh-expired's data/);
    // The receiver would not route a reply: no resume on the comment trigger, or no comment trigger at all.
    writeFileSync(triggersPath, JSON.stringify({ triggers: [{ on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix" } }] }));
    assert.match((await plan()).refusal, /does not set run\.resume/);
    writeFileSync(triggersPath, JSON.stringify({ triggers: [{ on: { type: "comment", phrase: "@pi" }, run: { kind: "github", command: "triage" } }] }));
    assert.match((await plan()).refusal, /the github comment trigger runs a command, and a parked reply resumes only a flow/);
    writeFileSync(triggersPath, JSON.stringify({ triggers: [] }));
    assert.match((await plan()).refusal, /has no github comment trigger/);
    assert.match((await plan({ triggersPath: null })).refusal, /triggers file is not known here/);
  } finally {
    await v.done();
  }
});

test("a park behind a paused queue of 1,200 forge jobs stays answerable: the pending scan reads names and dedup ids inside the fleet read's time, finds an answer however deep, and a queue past its budget is refused with the honest sentence (review round 2)", live, async () => {
  const v = await freshValkey();
  const dir = tempDir("pd-647-deep-");
  const logsDir = join(dir, "logs");
  const triggersPath = join(dir, "triggers.json");
  const now = () => Date.parse("2026-10-15T11:00:00Z");
  try {
    parkedTriggers(triggersPath, "github");
    const shared = await v.q("pi-jobs");
    await shared.pause();
    const comment = "x".repeat(8000); // each job carries a large comment, which the scan never reads
    const base = { repo: "org/repo", target: { type: "issue", ...ISSUE }, flow: "fix", resume: true, awaitInput: true, trigger: { event: "issues", action: "labeled", deliveryId: "deep-park", sender: { id: 5 }, matched: { index: 0, type: "label", label: "pi" } } };
    const { jobId } = await enqueueForgeJob(shared, "github", base);
    await shared.removeDeduplicationKey("org/repo#7:fix");
    writeRecord(logsDir, { jobId, kind: "github", target: "org/repo#7", outcome: "completed", reason: "awaiting-input", endedAt: "2026-10-15T10:00:00.000Z" });
    // 1,200 receiver jobs on other issues, the OLDEST on issue 8 (listed last, newest first), plus cron jobs.
    const other = (i) => ({ ...base, target: { type: "issue", number: 8 + i, title: "t", body: comment }, trigger: { event: "issue_comment", action: "created", deliveryId: `deep-${i}`, sender: { id: 6 }, matched: { index: 1, type: "comment", phrase: "@pi" }, comment: { body: comment } } });
    for (let i = 0; i < 1200; i += 100) await Promise.all(Array.from({ length: 100 }, (_, k) => enqueueForgeJob(shared, "github", other(i + k))));
    await shared.addBulk(Array.from({ length: 100 }, (_, i) => ({ name: "local", data: { kind: "local", folder: `/srv/x${i}`, flow: "nightly" }, opts: { jobId: `local-deep-${i}` } })));
    const counts = await shared.getJobCounts();
    assert.equal(counts.paused + counts.waiting, 1301, JSON.stringify(counts));
    assert.ok(1301 < PENDING_SCAN_BUDGET, "a queue this deep is inside the one budget");
    const read = (over = {}) => readPendingAnswer({ queues: [shared], kind: "github", target: "org/repo#7", runId: jobId, ...over });
    const t0 = performance.now();
    const got = await read();
    const took = performance.now() - t0;
    assert.deepEqual(got, { jobId: null }, "every job seen, none on the park's target: a complete look");
    assert.ok(took < 2000, `inside FLEET_READ_TIMEOUT_MS (${Math.round(took)} ms)`);
    assert.deepEqual(await read({ dataMax: 0 }), { jobId: null }, "no job's data is parsed: forge jobs by their dedup id, cron jobs skipped by name");
    assert.deepEqual(await readPendingAnswer({ queues: [shared], kind: "github", target: "org/repo#8", runId: null }), { jobId: forgeDeliveryJobId("github", "deep-0") }, "the oldest job, listed last, is found");
    assert.ok((await planParkedAnswer({ url: URL12, logsDir, jobId, text: "ok", by: "alice", triggersPath, runsFn: async () => [], now })).plan, "the park is answerable");
    // A budget below the queue's depth: the scan cannot tell, the planner refuses with chat-mode's honest sentence.
    assert.deepEqual(await read({ budget: 1000 }), { unknown: true, tooMany: true });
    const deep = await planParkedAnswer({ url: URL12, logsDir, jobId, text: "ok", by: "alice", triggersPath, runsFn: async () => [], now, pendingBudget: 1000 });
    assert.equal(deep.refusal, `${CHAT_REFUSALS.parkedTooMany} Nothing was queued.`);
    // A job with no dedup id (a late message's, a recovery's) is read through its data: the park's own recovery is not
    // its answer, a late message's job on its target is.
    await shared.add("github", { ...base, kind: "github", recoveryOf: jobId }, { jobId: `${jobId}.r1` });
    assert.deepEqual(await read(), { jobId: null }, "the park's own recovery");
    await enqueueLateForgeJob(shared, "github", { ...base, trigger: { ...base.trigger, deliveryId: "deep-late" } });
    assert.deepEqual(await read(), { jobId: forgeDeliveryJobId("github", "deep-late") });
  } finally {
    await v.done();
  }
});

test("the read model re-exports the worker's reserve rule for the console", () => {
  assert.deepEqual(estimateReserve({ kind: "github", maxCostUsd: "0.5" }, { env: { PI_MAX_COST_USD: "2" } }), { slots: 1, dollarsMicros: 500_000, capMicros: 500_000, zeroRated: false });
});

// ---- steering a running job (issue #646) ----

/** A job held ACTIVE by a bare BullMQ Worker until `release()`: what a running steer-armed run looks like to a queue. */
async function activeJob(v, name, id, data) {
  const { Worker } = await import("bullmq");
  const queue = await v.q(name);
  let release;
  const held = new Promise((r) => (release = r));
  await queue.add(data.kind ?? "x", data, { jobId: id, attempts: 1 });
  const worker = new Worker(name, () => held, { connection: parseConnection(URL12), concurrency: 1 });
  await until(async () => (await (await queue.getJob(id))?.getState()) === "active");
  return {
    queue,
    async stop() {
      release();
      await worker.close();
    },
  };
}

test("planSteer refuses by name before anything is written: source, sender, mode, empty and oversize text, no job, not active, not armed, not open", live, async () => {
  const v = await freshValkey();
  const held = [];
  try {
    const armed = await activeJob(v, "pi-jobs", "gh-s1", { kind: "github", repo: "o/r", steer: true, target: { type: "issue", number: 1 } });
    held.push(armed);
    // While the shared queue's one worker is busy, a second armed job stays waiting there.
    await armed.queue.add("github", { kind: "github", repo: "o/r", steer: true }, { jobId: "gh-s3" });
    held.push(await activeJob(v, "pi-jobs@h2", "gh-s2", { kind: "github", repo: "o/r", target: { type: "issue", number: 2 } }));
    const plan = (over = {}) => planSteer({ url: URL12, jobId: "gh-s1", text: "use the staging db", mode: "steer", by: "alice", ...over });
    assert.match((await plan({ source: "forge" })).refusal, /the source is not one of console, panel/);
    assert.match((await plan({ by: "Alice!" })).refusal, /sender's name/);
    assert.match((await plan({ mode: "later" })).refusal, /the mode is not one of steer, followUp/);
    assert.match((await plan({ text: " \u0007\u200b " })).refusal, /the message is empty/);
    assert.match((await plan({ text: "x".repeat(8193) })).refusal, /8193 bytes, above the 8192-byte limit; shorten it\. Nothing was sent/);
    assert.match((await plan({ jobId: "gh-none" })).refusal, /^Nothing was sent: no job in 2 queues; job gh-none$/);
    assert.match((await plan({ jobId: "gh-s3" })).refusal, /^Nothing was sent: it is waiting; only a running job takes messages; job gh-s3$/);
    assert.match((await plan({ jobId: "gh-s2" })).refusal, /^Nothing was sent: it is not steer-armed \(its trigger does not set run\.steer\)/);
    // Armed and active, but the relay has not opened the run (no `run:steer:open:` key): one sentence for all three causes.
    assert.match((await plan()).refusal, /^Nothing was sent: the run is not accepting messages; it is not steer-armed, not running, or its venue cannot deliver$/);
    // Issue #1622: one that waits paused for an answer names the question instead.
    const question = "f".repeat(64);
    await makeQuestionPauseStore({ redis: v.redis }).put(question, { generation: 1, state: "paused", runId: "gh-s1", since: 1, until: 2, most: 3 });
    assert.equal((await plan()).refusal, "Nothing was sent: the run waits for an answer to its question, and reads no message until it has one: answer the question instead");
    await registerLive({ redis: v.redis, runId: "gh-s1", host: "h1" });
    const ok = await plan({ text: "use the\u200b staging db\r\n" });
    assert.equal(ok.plan.kind, "steer");
    assert.equal(ok.plan.runId, "gh-s1");
    assert.equal(ok.plan.text, "use the staging db\n", "the bounded text: invisible characters removed, line endings folded, never cut");
    assert.equal(ok.plan.bytes, Buffer.byteLength(ok.plan.text));
    assert.match(ok.plan.id, /^[0-9a-f]{32}$/);
    assert.equal(ok.plan.digest.length, 64);
    assert.deepEqual(await listInboxPublic({ redis: v.redis, runId: "gh-s1" }), { entries: [], closed: false }, "a plan writes nothing");
  } finally {
    for (const h of held) await h.stop();
    await v.done();
  }
});

test("enqueueSteer pushes exactly the plan as an operator message; withdraw names the prior state; a closed inbox refuses", live, async () => {
  const v = await freshValkey();
  const held = [];
  try {
    held.push(await activeJob(v, "pi-jobs", "gh-r1", { kind: "github", repo: "o/r", steer: true, recoveryOf: "gh-base", target: { type: "issue", number: 1 } }));
    // A recovery job steers the run it continues: the open key and the inbox are the base run's.
    await registerLive({ redis: v.redis, runId: "gh-base", host: "h1" });
    const plan = async (text, mode = "steer", source = "console", by = "alice") => (await planSteer({ url: URL12, jobId: "gh-r1", text, mode, by, source })).plan;
    const p1 = await plan("first", "followUp");
    assert.equal(p1.runId, "gh-base");
    assert.deepEqual(await enqueueSteer(p1, { url: URL12, now: () => 1_791_000_000_000 }), { ok: true, jobId: "gh-r1", id: p1.id, mode: "followUp", state: "queued" });
    const stored = (await readInbox({ redis: v.redis, runId: "gh-base" })).entries[0];
    assert.deepEqual(stored, { v: 1, id: p1.id, mode: "followUp", source: "console", author: { kind: "operator", by: "alice" }, text: "first", at: 1_791_000_000_000 });
    assert.match((await enqueueSteer(p1, { url: URL12 })).refusal, /^Nothing new was sent: the message is already in the run's inbox; message /, "a replayed plan is dup");
    const p2 = await plan("second", "steer", "panel", "panel");
    assert.equal((await enqueueSteer(p2, { url: URL12 })).ok, true);
    assert.equal((await readInbox({ redis: v.redis, runId: "gh-base" })).entries[1].source, "panel");
    // Withdraw a queued message: guaranteed.
    const w1 = await planSteerWithdraw({ url: URL12, jobId: "gh-r1", id: p1.id });
    assert.deepEqual(w1.plan, { kind: "steer-withdraw", jobId: "gh-r1", runId: "gh-base", id: p1.id, prior: "queued" });
    const done1 = await withdrawSteerMessage(w1.plan, { url: URL12 });
    assert.deepEqual([done1.ok, done1.prior, done1.guaranteed], [true, "queued", true]);
    assert.match(done1.said, /was queued, so the run never sees it \(guaranteed\)/);
    assert.match((await planSteerWithdraw({ url: URL12, jobId: "gh-r1", id: p1.id })).unchanged, /already withdrawn; nothing was changed/);
    // Withdraw a written message: best effort, said so.
    await markState({ redis: v.redis, runId: "gh-base", id: p2.id, from: ["queued"], to: "written" });
    const w2 = await planSteerWithdraw({ url: URL12, jobId: "gh-r1", id: p2.id });
    assert.equal(w2.plan.prior, "written");
    const done2 = await withdrawSteerMessage(w2.plan, { url: URL12 });
    assert.deepEqual([done2.ok, done2.prior, done2.guaranteed], [true, "written", false]);
    assert.match(done2.said, /best effort: the agent may have read it/);
    // Delivered and unknown messages cannot be withdrawn.
    const p3 = await plan("third");
    await enqueueSteer(p3, { url: URL12 });
    await markState({ redis: v.redis, runId: "gh-base", id: p3.id, from: ["queued"], to: "delivered" });
    assert.match((await planSteerWithdraw({ url: URL12, jobId: "gh-r1", id: p3.id })).refusal, /already delivered: the agent has received it/);
    assert.match((await planSteerWithdraw({ url: URL12, jobId: "gh-r1", id: "f".repeat(32) })).refusal, /no message f{32} in the inbox of gh-r1/);
    assert.match((await planSteerWithdraw({ url: URL12, jobId: "gh-r1", id: "nope" })).refusal, /32 lowercase hex/);
    // A plan made while open, pushed after the final close, is refused: it is never accepted and silently unseen.
    const p4 = await plan("fourth");
    await closeInbox({ redis: v.redis, runId: "gh-base" });
    assert.match((await enqueueSteer(p4, { url: URL12 })).refusal, /^Nothing was sent: the run has finished and its inbox is closed$/);
    assert.match((await enqueueSteer({ kind: "rerun" }, { url: URL12 })).refusal, /not a steer plan/);
    // The public list never carries the text.
    const pub = await listInboxPublic({ redis: v.redis, runId: "gh-base" });
    assert.ok(!JSON.stringify(pub).includes("first") && !JSON.stringify(pub).includes("third"));
  } finally {
    for (const h of held) await h.stop();
    await v.done();
  }
});

test("the fleet reader's inbox read and snapshot: a steer-armed active job's entries without text; an unarmed job carries neither field", live, async () => {
  const v = await freshValkey();
  const held = [];
  const dir = tempDir("pd-646-reader-");
  const reader = createFleetReader({ valkeyUrl: URL12, logsDir: join(dir, "logs"), triggersPath: join(dir, "triggers.json") }, { readOnly: true, activeLimit: 50 });
  try {
    held.push(await activeJob(v, "pi-jobs", "gh-a1", { kind: "github", repo: "o/r", steer: true, target: { type: "issue", number: 1 } }));
    held.push(await activeJob(v, "pi-jobs@h2", "gh-a2", { kind: "github", repo: "o/r", target: { type: "issue", number: 2 } }));
    await beat(v.redis, "h2", "");
    await registerLive({ redis: v.redis, runId: "gh-a1", host: "h1" });
    const p = (await planSteer({ url: URL12, jobId: "gh-a1", text: "READER-TEXT-CANARY", by: "alice" })).plan;
    await enqueueSteer(p, { url: URL12, now: () => 1_791_000_000_000 });
    const one = await reader.inbox("gh-a1");
    assert.deepEqual(one, { found: true, steer: true, state: "active", open: true, entries: [{ id: p.id, mode: "steer", source: "console", state: "queued", at: 1_791_000_000_000, bytes: 18 }], closed: false });
    assert.deepEqual(await reader.inbox("gh-a2"), { found: true, steer: false }, "found on a registered host's queue, not armed");
    assert.deepEqual(await reader.inbox("gh-none"), { found: false });
    assert.deepEqual(await reader.inbox("<b>"), { invalid: true });
    const snap = await reader.snapshot();
    const byId = Object.fromEntries(snap.active.map((a) => [a.jobId, a]));
    assert.deepEqual([byId["gh-a1"].steer, byId["gh-a1"].inbox], [true, one.entries]);
    // Issue #712: and whether its inbox takes a message now, the open key the run page reads, for the TUI's t/T keys.
    assert.equal(byId["gh-a1"].steerOpen, true);
    assert.equal("steer" in byId["gh-a2"] || "inbox" in byId["gh-a2"] || "steerOpen" in byId["gh-a2"], false);
    await v.redis.del("run:steer:open:gh-a1");
    assert.equal((await reader.snapshot()).active.find((a) => a.jobId === "gh-a1").steerOpen, false, "armed is not open");
    assert.ok(!JSON.stringify(snap).includes("READER-TEXT-CANARY"), "the snapshot never holds the text");
  } finally {
    await reader.dispose();
    for (const h of held) await h.stop();
    await v.done();
  }
});

// ---- review round 1 (issue #646 part 3): the refusals and branches the first tests left unpinned ----

const sha = (t) => createHash("sha256").update(t).digest("hex");

/** A job that COMPLETED for real: added, then taken by a bare Worker whose processor returns. */
async function completedJob(v, name, id, data) {
  const { Worker } = await import("bullmq");
  const queue = await v.q(name);
  await queue.add(data.kind ?? "x", data, { jobId: id, attempts: 1 });
  const worker = new Worker(name, async () => "done", { connection: parseConnection(URL12) });
  await until(async () => (await (await queue.getJob(id))?.getState()) === "completed");
  await worker.close();
  return queue;
}

test("planSteer, every branch: completed and unknown states, an open read that fails, a bad job id, the framed-file cap, the cli source, multibyte bytes, the digest and the queue", live, async () => {
  const v = await freshValkey();
  const held = [];
  try {
    held.push(await activeJob(v, "pi-jobs", "gh-b1", { kind: "github", repo: "o/r", steer: true, target: { type: "issue", number: 1 } }));
    await completedJob(v, "pi-jobs@h3", "gh-done", { kind: "github", repo: "o/r", steer: true });
    await registerLive({ redis: v.redis, runId: "gh-b1", host: "h1" });
    const plan = (over = {}) => planSteer({ url: URL12, jobId: "gh-b1", text: "go", mode: "steer", by: "alice", ...over });
    assert.match((await plan({ jobId: "gh-done" })).refusal, /^Nothing was sent: it is completed; only a running job takes messages; job gh-done$/);
    assert.match((await plan({ source: "cli" })).refusal, /the source is not one of console, panel/, "the CLI's own source is not the console's to write");
    assert.match((await plan({ jobId: "gh b1" })).refusal, /a job id is letters, digits and \. _ : -, at most 200 characters/);
    // The framed inbox file's cap (normalizeSteerEntry's own refusal): backslashes double in JSON.
    assert.match((await plan({ text: "\\".repeat(8190) })).refusal, /above the 16384-byte inbox file limit/);
    const ok = (await plan({ text: "üñï" })).plan;
    assert.deepEqual([ok.bytes, ok.text.length, ok.queue, ok.digest, ok.jobId], [6, 3, "pi-jobs", sha("üñï"), "gh-b1"]);
    // A state the queue cannot read is "unknown", and an open read that fails is said, not taken for "not open".
    const realQueue = (conn, o) => makeQueue(conn, o);
    const queueFn = (conn, o) => {
      const q = realQueue(conn, o);
      return new Proxy(q, { get: (t, k) => (k === "getJob" ? async (id) => { const j = await t.getJob(id); return j && id === "gh-b1" ? Object.assign(Object.create(Object.getPrototypeOf(j)), j, { getState: async () => { throw new Error("gone"); } }) : j; } : typeof t[k] === "function" ? t[k].bind(t) : t[k]) });
    };
    assert.match((await plan({ queueFn })).refusal, /^Nothing was sent: it is unknown; only a running job takes messages; job gh-b1$/);
    const redisFn = (url) => {
      const c = makeRedisClient(url);
      return new Proxy(c, { get: (t, k) => (k === "exists" ? async (key) => { if (String(key).startsWith("run:steer:open:")) throw Object.assign(new Error("x"), { code: "ECONNRESET" }); return t.exists(key); } : typeof t[k] === "function" ? t[k].bind(t) : t[k]) });
    };
    assert.match((await plan({ redisFn })).refusal, /^Nothing was sent: the run's inbox could not be read \(Valkey said ECONNRESET\)$/);
  } finally {
    for (const h of held) await h.stop();
    await v.done();
  }
});

test("enqueueSteer and the withdraw funnels, every branch: gone, full, an entry refused, Valkey down, the plan guards, late, not in the fleet, a state read that fails, the race to delivered", live, async () => {
  const v = await freshValkey();
  const held = [];
  try {
    held.push(await activeJob(v, "pi-jobs", "gh-e1", { kind: "github", repo: "o/r", steer: true, target: { type: "issue", number: 1 } }));
    await registerLive({ redis: v.redis, runId: "gh-e1", host: "h1" });
    const mk = async (text = "m") => (await planSteer({ url: URL12, jobId: "gh-e1", text, by: "alice" })).plan;
    const p = await mk();
    const down = () => ({ on() {}, disconnect() {}, eval: async () => { throw Object.assign(new Error("x"), { code: "ECONNREFUSED" }); }, hget: async () => { throw Object.assign(new Error("y"), { code: "ECONNREFUSED" }); } });
    assert.deepEqual(await enqueueSteer(p, { url: URL12, redisFn: down }), { unreachable: "Valkey said ECONNREFUSED" });
    assert.match((await enqueueSteer({ ...p, by: "Bad!" }, { url: URL12 })).refusal, /an operator message needs an operator author/);
    assert.equal((await enqueueSteer({ ...p, kind: "rerun" }, { url: URL12 })).refusal, "not a steer plan");
    assert.equal((await enqueueSteer({ ...p, source: "cli" }, { url: URL12 })).refusal, "not a steer plan");
    // Full: 16 messages per run, then the 17th.
    for (let i = 0; i < 16; i += 1) assert.equal((await enqueueSteer(await mk(`m${i}`), { url: URL12 })).ok, true);
    assert.match((await enqueueSteer(await mk("one more"), { url: URL12 })).refusal, /^Nothing was sent: the run's inbox is full \(at most 16 messages and 65536 bytes per run, withdrawn ones included\)$/);
    // Gone: the relay stopped refreshing (the open key lapsed) after the plan.
    const fresh = v.redis;
    await fresh.del("run:inbox:gh-e1", "run:inbox:state:gh-e1");
    const p2 = await mk("late plan");
    await fresh.del("run:steer:open:gh-e1");
    assert.match((await enqueueSteer(p2, { url: URL12 })).refusal, /the run stopped accepting messages before this one arrived/);
    await registerLive({ redis: fresh, runId: "gh-e1", host: "h1" });
    // Withdraw: late is refused at the plan; a race to delivered between plan and withdraw is refused at the withdraw.
    const p3 = await mk("three");
    await enqueueSteer(p3, { url: URL12 });
    await markState({ redis: fresh, runId: "gh-e1", id: p3.id, from: ["queued"], to: "late" });
    assert.match((await planSteerWithdraw({ url: URL12, jobId: "gh-e1", id: p3.id })).refusal, /arrived after the run had ended \(late\)/);
    const p4 = await mk("four");
    await enqueueSteer(p4, { url: URL12 });
    const w4 = (await planSteerWithdraw({ url: URL12, jobId: "gh-e1", id: p4.id })).plan;
    await markState({ redis: fresh, runId: "gh-e1", id: p4.id, from: ["queued"], to: "delivered" });
    assert.match((await withdrawSteerMessage(w4, { url: URL12 })).refusal, /already delivered/, "the script's answer, not the preview's");
    assert.equal(await (await import("@edgehero/pi-dispatch/steer-inbox")).messageState({ redis: fresh, runId: "gh-e1", id: p4.id }), "delivered", "nothing changed");
    assert.match((await withdrawSteerMessage({ ...w4, id: "nope" }, { url: URL12 })).refusal, /32 lowercase hex/);
    assert.deepEqual(await withdrawSteerMessage(w4, { url: URL12, redisFn: down }), { unreachable: "Valkey said ECONNREFUSED" });
    assert.equal((await withdrawSteerMessage({ ...w4, kind: "steer" }, { url: URL12 })).refusal, "not a steer-withdraw plan");
    assert.match((await planSteerWithdraw({ url: URL12, jobId: "gh-none", id: p4.id })).refusal, /^Nothing was changed: no job in \d+ queues?; job gh-none$/);
    const badHget = (url) => {
      const c = makeRedisClient(url);
      return new Proxy(c, { get: (t, k) => (k === "hget" ? async () => { throw Object.assign(new Error("z"), { code: "ETIMEDOUT" }); } : typeof t[k] === "function" ? t[k].bind(t) : t[k]) });
    };
    assert.match((await planSteerWithdraw({ url: URL12, jobId: "gh-e1", id: p4.id, redisFn: badHget })).refusal, /the run's inbox could not be read \(Valkey said ETIMEDOUT\); nothing was changed/);
  } finally {
    for (const h of held) await h.stop();
    await v.done();
  }
});

test("a recovered run (review F4): the base job failed and its .r1 runs; the base page's inbox names the recovery job and a message planned there goes through it", live, async () => {
  const v = await freshValkey();
  const held = [];
  try {
    await makeFailed(v, "pi-jobs@h4", [{ id: "gh-base", data: { kind: "github", repo: "o/r", steer: true, target: { type: "issue", number: 1 } } }]);
    held.push(await activeJob(v, "pi-jobs", "gh-base.r1", { kind: "github", repo: "o/r", steer: true, recoveryOf: "gh-base", recovery: 1, target: { type: "issue", number: 1 } }));
    await registerLive({ redis: v.redis, runId: "gh-base", host: "h1" });
    const p = (await planSteer({ url: URL12, jobId: "gh-base", text: "from the base page", by: "alice" })).plan;
    assert.deepEqual([p.jobId, p.runId, p.queue], ["gh-base.r1", "gh-base", "pi-jobs"]);
    assert.equal((await enqueueSteer(p, { url: URL12 })).jobId, "gh-base.r1");
    const queues = [makeQueue(parseConnection(URL12, { failFast: true }), { name: "pi-jobs" }), makeQueue(parseConnection(URL12, { failFast: true }), { name: "pi-jobs@h4" })];
    try {
      const base = await readJobInbox({ redis: v.redis, queues, jobId: "gh-base" });
      assert.deepEqual([base.state, base.open, base.continuesAs, base.entries.length], ["failed", true, "gh-base.r1", 1]);
      const r1 = await readJobInbox({ redis: v.redis, queues, jobId: "gh-base.r1" });
      assert.deepEqual([r1.state, "continuesAs" in r1, r1.entries[0].id], ["active", false, p.id], "the recovery job reads the base run's inbox (runIdOf)");
    } finally {
      for (const q of queues) await q.close();
    }
  } finally {
    for (const h of held) await h.stop();
    await v.done();
  }
});

test("the snapshot's inbox read: 16 armed rows per tick (the 17th null, never []), the recovery's run id, steer must be true, and the rows rebuilt", live, async () => {
  const v = await freshValkey();
  const dir = tempDir("pd-646-bound-");
  try {
    const { pushSteer } = await import("@edgehero/pi-dispatch/steer-inbox");
    const jobs = Array.from({ length: STEER_INBOX_ROWS_MAX + 1 }, (_, i) => ({ id: `gh-k${String(i).padStart(2, "0")}`, data: { steer: true }, processedOn: 1000 + i }));
    jobs.push({ id: "gh-rec.r1", data: { steer: true, recoveryOf: "gh-rec" }, processedOn: 5 }, { id: "gh-truthy", data: { steer: "yes" }, processedOn: 6 });
    // The recovery's message lives under its base run's id; the 16 bounded rows have none.
    await registerLive({ redis: v.redis, runId: "gh-rec", host: "h1" });
    await pushSteer({ redis: v.redis, runId: "gh-rec", entry: { v: 1, id: "c".repeat(32), mode: "steer", source: "cli", author: { kind: "operator", by: "cli" }, text: "x", at: 7 } });
    // The recovery row first, so it is inside the per-tick bound.
    const ordered = [jobs.at(-2), ...jobs.slice(0, -2), jobs.at(-1)];
    const canned = (_c, { name = "pi-jobs" } = {}) => ({ name, isPaused: async () => false, getJobCounts: async () => ({}), getWorkers: async () => [], getJobSchedulers: async () => [], getActive: async () => (name === "pi-jobs" ? ordered : []), getFailed: async () => [], close: async () => {} });
    const reader = createFleetReader({ valkeyUrl: URL12, logsDir: join(dir, "logs"), triggersPath: join(dir, "t.json") }, { makeQueueFn: canned, readOnly: true, activeLimit: 50, readLiveHostsFn: async () => ({ hosts: [] }) });
    try {
      const snap = await reader.snapshot();
      const rows = snap.active;
      const armed = rows.filter((r) => r.steer === true);
      assert.equal(armed.length, STEER_INBOX_ROWS_MAX + 2, "every armed row is marked");
      assert.equal(armed.filter((r) => Array.isArray(r.inbox)).length, STEER_INBOX_ROWS_MAX, "16 read per tick");
      assert.equal(armed.at(-1).inbox, null, "the 17th armed row is null (not read), never []");
      assert.deepEqual(rows.find((r) => r.jobId === "gh-rec.r1").inbox.map((e) => e.id), ["c".repeat(32)], "read under recoveryOf");
      assert.deepEqual(rows.find((r) => r.jobId === "gh-k00").inbox, [], "a read inbox with no message is []");
      const truthy = rows.find((r) => r.jobId === "gh-truthy");
      assert.equal("steer" in truthy || "inbox" in truthy, false, "a truthy steer that is not true is unarmed");
    } finally {
      await reader.dispose();
    }
  } finally {
    await v.done();
  }
});

test("publicInboxEntry rebuilds each field and drops what fails; readJobInbox keeps the state charset, open null apart from false, closed, and bounds its wait", async () => {
  assert.deepEqual(publicInboxEntry({ id: "<b>", mode: "shout", source: "evil", state: "gone", at: -1, bytes: "9", text: "T" }), { id: null, mode: null, source: null, state: null, at: null, bytes: 0 });
  const id = "0123456789abcdef0123456789abcdef";
  assert.deepEqual(publicInboxEntry({ id, mode: "followUp", source: "panel", state: "late", at: 5, bytes: 3 }), { id, mode: "followUp", source: "panel", state: "late", at: 5, bytes: 3 });
  const job = (state, data = { steer: true }) => ({ id: "gh-1", data, getState: async () => state });
  const q = (j) => [{ name: "pi-jobs", getJob: async (x) => (x === j.id ? j : null) }];
  const redis = (over = {}) => ({
    exists: async () => 1,
    multi: () => {
      const c = { hgetall: () => c, exists: () => c, exec: async () => [[null, { [id]: "queued", [`m:${id}`]: "1 steer cli 5 2" }], [null, over.closed ?? 0]] };
      return c;
    },
    ...over,
  });
  const got = await readJobInbox({ redis: redis({ closed: 1 }), queues: q(job("Weird State!")), jobId: "gh-1" });
  assert.deepEqual(got, { found: true, steer: true, state: "unknown", open: true, entries: [{ id, mode: "steer", source: "cli", state: "queued", at: 5, bytes: 2 }], closed: true });
  const openFails = await readJobInbox({ redis: redis({ exists: async () => { throw new Error("x"); } }), queues: q(job("active")), jobId: "gh-1" });
  assert.equal(openFails.open, null, "an unread open key is null, never false");
  const away = await readJobInbox({ redis: redis({ closed: 1 }), queues: [{ name: "pi-jobs@m1", getJob: async () => ({ id: "gh-1", data: {}, finishedOn: 5, getState: async () => "completed" }) }, ...q(job("waiting"))], jobId: "gh-1" });
  assert.deepEqual([away.found, away.steer, away.state], [true, true, "waiting"], "a job that was moved left its id behind (#1715)");
  const shut = await readJobInbox({ redis: redis({ exists: async () => 0 }), queues: q(job("active")), jobId: "gh-1" });
  assert.equal(shut.open, false);
  const listFails = await readJobInbox({ redis: redis({ multi: () => { throw new Error("m"); } }), queues: q(job("active")), jobId: "gh-1" });
  assert.equal(listFails.entries, null, "an unread list is null, never []");
  // The bound's timer is unref'd on purpose (a hung read must never hold the process open), and a promise that never
  // settles holds nothing either, so with no other handle alive the loop empties before the 20 ms bound fires and
  // node:test cancels the test as still pending (main's CI, four pushes). A ref'd timer keeps the loop up meanwhile.
  const keepAlive = setInterval(() => {}, 1000);
  try {
    assert.deepEqual(await readJobInbox({ redis: redis(), queues: [{ name: "q", getJob: () => new Promise(() => {}) }], jobId: "gh-1", timeoutMs: 20 }), { unreachable: true }, "a read that never answers is bounded");
  } finally {
    clearInterval(keepAlive);
  }
  assert.deepEqual(await readJobInbox({ redis: redis(), queues: q(job("active", { steer: 1 })), jobId: "gh-1" }), { found: true, steer: false });
});

test("steerAuditTarget: the job and the 32-hex message id, split on the last #; a long job id is cut, the message id kept", () => {
  const id = "a".repeat(32);
  assert.equal(steerAuditTarget("gh-1", id), `gh-1#${id}`);
  const long = "j".repeat(200);
  const t = steerAuditTarget(long, id);
  assert.equal(t, `${"j".repeat(166)}#${id}`);
  assert.equal(t.length, 199, "inside the audit row's 200-character cap");
});

test("a client's or a registry's error reaches no refusal unbounded: the planners' catch-alls scrub and cut it, and a registry that could not be read is named, never quoted", async () => {
  const words = `connect ECONNREFUSED 10.9.8.7:6379 \u001b]52;c;${"A".repeat(300)}\u0007`;
  const bounded = `connect ECONNREFUSED 10.9.8.7:6379  ]52;c;${"A".repeat(300)} `.slice(0, 200);
  const boom = () => {
    throw new Error(words);
  };
  const fakes = { url: "redis://x", parseConnectionFn: () => ({}), timeoutMs: 200 };
  const logsDir = tempDir("pd-737-bounded-words-");
  assert.deepEqual(await planRerun({ ...fakes, logsDir, jobId: "gh-1", redisFn: boom, queueFn: boom }), { refusal: `could not read the run or its job (${bounded}); nothing was queued`, unread: true });
  assert.deepEqual(await planParkedAnswer({ ...fakes, logsDir, jobId: "gh-1", text: "yes", by: "alice", triggersPath: join(logsDir, "triggers.json"), redisFn: boom, queueFn: boom }), { refusal: `could not read the parked run or its job (${bounded}); nothing was queued`, unread: true });
  // A read that threw is Valkey's refusal, 503 (issue #965), as a failed job's preview answers it.
  assert.deepEqual(await planSteer({ ...fakes, jobId: "gh-1", text: "x", by: "alice", redisFn: boom, queueFn: boom }), { refusal: `Nothing was sent: could not read the job or its inbox (${bounded})`, status: 503 });
  assert.deepEqual(await planSteerWithdraw({ ...fakes, jobId: "gh-1", id: "a".repeat(32), redisFn: boom, queueFn: boom }), { refusal: `could not read the job or its inbox (${bounded}); nothing was changed`, status: 503 });
  // The registry's read failed with a client's words: the sentence says so, without them.
  const blind = () => ({ on() {}, smembers: async () => { throw new Error(words); }, scan: async () => ["0", []], disconnect() {} });
  const empty = (_c, { name }) => ({ name, getJob: async () => undefined, close: async () => {} });
  assert.deepEqual(await planCancelQueued({ ...fakes, jobId: "gh-1", redisFn: blind, queueFn: empty }), { refusal: "no job gh-1 in 1 queue (the host registry could not be read; a host that is not registered may still hold it); nothing was changed", status: 404 });
  // Issue #1062: a registry that answered with one row not read in time was read in part, and is said so.
  const partial = () => ({ on() {}, smembers: async () => ["mini1", "mini2"], hgetall: (key) => (key === "host:h:mini2" ? new Promise(() => {}) : Promise.resolve({ name: "mini1", routes: "true" })), srem: async () => 0, scan: async () => ["0", []], disconnect() {} });
  assert.deepEqual(await planCancelQueued({ ...fakes, timeoutMs: 400, jobId: "gh-1", redisFn: partial, queueFn: empty }), { refusal: "no job gh-1 in 2 queues (the host registry was read in part; a host whose row was not read may still hold it); nothing was changed", status: 404 });
});

test("a re-run or an answer over a record that could not be read says which read failed and that nothing was queued, never that the run has no record", async () => {
  const { RUN_FILE_UNREADABLE, RUN_MIRROR_UNREAD, RUN_RECORD_UNREAD } = await import("../src/read-model.mjs");
  const { recordReadRefusal } = await import("../src/job-actions.mjs");
  const logsDir = tempDir("pd-737-planner-unread-");
  writeFileSync(join(logsDir, "triggers.json"), "[]");
  writeFileSync(join(logsDir, "gh-bad.json"), "{ half a reco");
  const down = () => ({ on() {}, async get() { throw new Error("ECONNRESET"); }, disconnect() {}, quit() {} });
  const empty = () => ({ on() {}, async get() { return null; }, disconnect() {}, quit() {} });
  const common = { url: "redis://unused", logsDir, triggersPath: join(logsDir, "triggers.json"), timeoutMs: 200 };
  // The mirror did not answer for a run this host has no file of; this host's file is there and is no record.
  for (const [jobId, redisFn, why] of [["gh-none", down, RUN_MIRROR_UNREAD], ["gh-bad", empty, RUN_FILE_UNREADABLE]]) {
    assert.equal((await planRerun({ ...common, jobId, redisFn })).refusal, `${why}, so ${jobId} cannot be re-run now; nothing was queued, try again`);
    assert.equal((await planParkedAnswer({ ...common, jobId, text: "yes", by: "ops", redisFn })).refusal, `${why}, so ${jobId} cannot be answered now; nothing was queued, try again`);
  }
  // Both read, neither holds it: the one answer that says no record.
  assert.equal((await planRerun({ ...common, jobId: "gh-gone", redisFn: empty })).refusal, "no run record for gh-gone on this host or in the fleet mirror");
  assert.equal((await planParkedAnswer({ ...common, jobId: "gh-gone", text: "yes", by: "ops", redisFn: empty })).refusal, "no run record for gh-gone on this host or in the fleet mirror");
  // The one rule both planners use: "no run record" only on the reader's missing; any other answer is a read that failed.
  assert.equal(recordReadRefusal({ missing: true }, "gh-1", "re-run"), "no run record for gh-1 on this host or in the fleet mirror");
  assert.equal(recordReadRefusal({ invalid: "a run id is letters" }, "gh-1", "re-run"), "a run id is letters");
  for (const read of [{}, null, { missing: false }, { unreadable: 7 }]) assert.equal(recordReadRefusal(read, "gh-1", "answered"), `${RUN_RECORD_UNREAD}, so gh-1 cannot be answered now; nothing was queued, try again`, JSON.stringify(read));
});

test("a parked answer's refusal for a run that is not parked names how it ended only in tokens: a reason or an outcome that is no token reaches no refusal", async () => {
  const logsDir = tempDir("pd-737-not-parked-");
  writeFileSync(join(logsDir, "triggers.json"), "[]");
  const empty = () => ({ on() {}, async get() { return null; }, disconnect() {}, quit() {} });
  const ended = (jobId, outcome, reason) => writeFileSync(join(logsDir, `${jobId}.json`), JSON.stringify({ jobId, kind: "github", target: "acme/web#1", outcome, reason, startedAt: "2026-10-14T11:59:00.000Z", endedAt: "2026-10-14T12:00:00.000Z" }));
  const refusal = async (jobId) => (await planParkedAnswer({ url: "redis://unused", logsDir, triggersPath: join(logsDir, "triggers.json"), jobId, text: "yes", by: "ops", redisFn: empty, timeoutMs: 200, now: () => Date.parse("2026-10-14T12:01:00.000Z") })).refusal;
  const FREE = ["GET /repos/acme/secret failed", "connect ECONNREFUSED 10.0.0.7:6379", "host\u202eevil", "Container-Lost"];
  for (const [i, reason] of FREE.entries()) {
    ended(`gh-r${i}`, "failed", reason);
    assert.equal(await refusal(`gh-r${i}`), `gh-r${i} is not parked (it ended failed), so there is no question to answer`, reason);
  }
  ended("gh-token", "failed", "container-lost");
  assert.equal(await refusal("gh-token"), "gh-token is not parked (it ended failed, container-lost), so there is no question to answer");
  ended("gh-odd", "<b>done</b>", null);
  assert.equal(await refusal("gh-odd"), "gh-odd is not parked (it ended unknown), so there is no question to answer");
});

// The audit cuts long answers: the result must survive even a maximum-length run id (#747).
test("failed-job and steering refusals keep the result before a long job id", async () => {
  const jobId = "j".repeat(200);
  const redisFn = () => ({ on() {}, smembers: async () => [], scan: async () => ["0", []], disconnect() {} });
  const job = { id: jobId, data: { kind: "github" }, attemptsMade: 1, finishedOn: 1, getState: async () => "waiting" };
  const queueFn = (_connection, { name }) => ({ name, getJob: async () => job, close: async () => {} });
  const fakes = { url: "redis://x", parseConnectionFn: () => ({}), redisFn, queueFn, timeoutMs: 200 };
  const failed = await retryFailedJob({ ...fakes, jobId, expect: { attemptsMade: 1, finishedOn: 1 } });
  assert.match(failed.invalid.slice(0, 200), /^Nothing was done:/);
  assert.ok(failed.invalid.endsWith(jobId));
  const steer = await planSteer({ ...fakes, jobId, text: "hello", by: "alice", now: () => 1000 });
  assert.match(steer.refusal.slice(0, 200), /^Nothing was sent:/);
  assert.ok(steer.refusal.endsWith(jobId));
  const missing = await retryFailedJob({ ...fakes, queueFn: (_c, { name }) => ({ name, getJob: async () => null, close: async () => {} }), jobId, expect: { attemptsMade: 1, finishedOn: 1 } });
  assert.match(missing.invalid.slice(0, 200), /^Nothing was done;/);
  assert.ok(missing.invalid.endsWith(jobId));
});

test("single and bulk failed retries preserve publication warnings without repeating the retry", async () => {
  let retries = 0;
  const job = { data: { kind: "github", repo: "acme/api" }, attemptsMade: 1, finishedOn: 1, getState: async () => "failed", retry: async () => { retries++; } };
  const fakes = {
    url: "redis://unused", now: () => 1000, parseConnectionFn: () => ({}), timeoutMs: 200,
    redisFn: () => ({ on() {}, smembers: async () => [], scan: async () => ["0", []], disconnect() {} }),
    queueFn: (_connection, { name }) => ({ name, getJob: async () => job, close: async () => {} }),
    touchStore: { begin: async (event) => ({ event, ok: true }), write: async () => ({ error: "touch-index-unavailable" }), abort: async () => ({ ok: true }) },
  };
  const one = await retryFailedJob({ ...fakes, jobId: "failed-one", expect: { attemptsMade: 1, finishedOn: 1 } });
  assert.equal(one.ok, true);
  assert.equal(one.touchWarning, "touch-tracking-incomplete");
  const many = await retryFailedJobs({ ...fakes, jobs: [{ jobId: "failed-two", attemptsMade: 1, finishedOn: 1 }] });
  assert.equal(many.results[0].touchWarning, "touch-tracking-incomplete");
  assert.equal(retries, 2, "each authorized retry happens once even when metric publication fails");
});

test("a console retry takes the failed job's model attempt expiry off, single and bulk, and only once the retry landed (#812)", async () => {
  // The failure gave the key its expiry; the retried job can then wait past it (a paused queue, a busy scope, a newer
  // release's hold) before the processor's selection writes the key again, and a key gone by then refuses the retry.
  const at = { now: Date.parse("2026-11-03T12:00:00.000Z") };
  const store = new Map();
  const valkey = {
    async pexpire(key, ms) { const e = store.get(key); if (!e) return 0; e.expireAt = at.now + ms; return 1; },
    async persist(key) { const e = store.get(key); if (!e || e.expireAt === null) return 0; e.expireAt = null; return 1; },
    pttl(key) { const e = store.get(key); return !e ? -2 : e.expireAt === null ? -1 : e.expireAt - at.now; },
  };
  const failed = (id, retry = async () => {}) => ({ id, queueName: "pi-jobs", data: { kind: "github", repo: "acme/api" }, attemptsMade: 2, finishedOn: 1, getState: async () => "failed", retry });
  const jobs = new Map([["gh-one", failed("gh-one")], ["gh-two", failed("gh-two")], ["gh-refused", failed("gh-refused", async () => { throw new Error("Missing key for job gh-refused. reprocessJob"); })]]);
  const attempt = (id) => modelAttemptKey(modelAttemptIdOf("pi-jobs", id));
  for (const id of jobs.keys()) {
    store.set(attempt(id), { value: "{}", expireAt: null });
    await finishModelAttempt(valkey, modelAttemptIdOf("pi-jobs", id));
  }
  at.now += MODEL_ATTEMPT_FINISHED_TTL_MS - 2 * 86_400_000;
  const fakes = {
    url: "redis://unused", parseConnectionFn: () => ({}), timeoutMs: 200,
    redisFn: () => ({ on() {}, smembers: async () => [], scan: async () => ["0", []], disconnect() {} }),
    queueFn: (_connection, { name }) => ({ name, client: Promise.resolve(valkey), getJob: async (id) => jobs.get(id) ?? null, close: async () => {} }),
    touchStore: { begin: async (event) => ({ event, ok: true }), write: async () => ({ ok: true }), abort: async () => ({ ok: true }) },
  };
  assert.equal((await retryFailedJob({ ...fakes, now: () => at.now, jobId: "gh-one", expect: { attemptsMade: 2, finishedOn: 1 } })).ok, true);
  assert.equal(valkey.pttl(attempt("gh-one")), -1);
  const many = await retryFailedJobs({ ...fakes, now: () => at.now, jobs: [{ jobId: "gh-two", attemptsMade: 2, finishedOn: 1 }, { jobId: "gh-refused", attemptsMade: 2, finishedOn: 1 }] });
  assert.equal(many.results[0].ok, true);
  assert.equal(valkey.pttl(attempt("gh-two")), -1);
  // A retry BullMQ refused leaves the job failed, and its key to the expiry its failure gave it.
  assert.match(many.results[1].unreachable, /Missing key/);
  assert.equal(valkey.pttl(attempt("gh-refused")), 2 * 86_400_000);
});


test("Fire now uses the served BullMQ scheduler, preserves the cron template, and shares dispatch_run's hourly counter (#750)", live, async () => {
  const v = await freshValkey();
  try {
    const now = () => Date.UTC(2026, 9, 20, 12, 0, 10);
    const folder = gitRepo("pd-750-fire-live-");
    mkdirSync(join(folder, ".pi", "skills", "fix"), { recursive: true });
    writeFileSync(join(folder, ".pi", "skills", "fix", "SKILL.md"), "---\nname: fix\ndescription: test\nai-trigger: allow\n---\nFix the fixture.\n");
    execFileSync("git", ["-C", folder, "add", ".pi"]);
    execFileSync("git", ["-C", folder, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "flow"]);
    const triggersPath = join(tempDir("pd-750-fire-config-"), "triggers.json");
    const trigger = { on: { type: "cron", id: "fire-live", pattern: "0 6 * * *" }, run: { kind: "local", folder, flow: "fix", task: "private task", maxTurns: 7, progress: true, steer: true, maxCostUsd: "1" } };
    writeFileSync(triggersPath, JSON.stringify({ triggers: [trigger] }));
    const queue = await v.q("pi-jobs@mini1");
    const options = { index: 0, url: URL12, triggersPath, env: { PI_WORKER_NAME: "mini1", PI_MAX_COST_USD: "2" }, grantsEnv: { VALKEY_URL: URL12, PI_DISPATCH_RUN_ROOTS: folder, PI_DISPATCH_RUN_PER_HOUR: "3" }, now };
    assert.match((await planTriggerFire(options)).refusal, /schedule is not in/);
    await queue.upsertJobScheduler("fire-live", { pattern: "0 6 * * *" }, { name: "local", data: { kind: "local", folder, flow: "fix" } });
    const { plan } = await planTriggerFire(options);
    assert.ok(plan);
    assert.equal((await v.redis.keys("dispatch-run:*" )).length, 0, "preview consumes no hourly allowance");
    assert.match((await enqueueTriggerFire(plan, { ...options, grantsEnv: {} })).refusal, /folder not under PI_DISPATCH_RUN_ROOTS/);
    writeFileSync(join(folder, "README"), "dirty\n");
    assert.match((await enqueueTriggerFire(plan, options)).refusal, /uncommitted changes/);
    execFileSync("git", ["-C", folder, "checkout", "--", "README"]);
    const skill = join(folder, ".pi", "skills", "fix", "SKILL.md");
    const commitSkill = () => {
      execFileSync("git", ["-C", folder, "add", ".pi"]);
      execFileSync("git", ["-C", folder, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "gate"]);
    };
    writeFileSync(skill, "---\nname: fix\ndescription: test\n---\nNo opt-in.\n");
    commitSkill();
    assert.match((await enqueueTriggerFire(plan, options)).refusal, /not AI-triggerable/);
    writeFileSync(skill, "---\nname: fix\ndescription: test\nai-trigger: allow\n---\nFix the fixture.\n");
    commitSkill();
    assert.equal((await v.redis.keys("dispatch-run:*")).length, 0, "determinate confirm refusals precede the rate write");
    const results = await Promise.all([enqueueTriggerFire(plan, options), enqueueTriggerFire(plan, options)]);
    assert.equal(results.filter((r) => r.ok).length, 1);
    assert.equal(results.filter((r) => r.deduplicated).length, 1);
    const made = results.find((r) => r.ok);
    const job = await queue.getJob(made.jobId);
    assert.equal(job.data.task, "private task");
    assert.equal(job.data.maxTurns, 7);
    assert.equal(job.data.steer, true);
    assert.equal(job.data.progress, true);
    assert.equal(job.data.trigger.id, "fire-live");
    await job.remove();
    assert.equal((await enqueueTriggerFire(plan, options)).deduplicated, true, "removing a job does not reopen the minute");
    // The refused duplicate consumed the third attempt, like dispatch_run's refused attempts; both
    // paths address the SAME rolling-hour counter, rather than giving Fire now its own allowance.
    const check = await checkDispatchRun({ folder, flow: "fix", env: options.grantsEnv, now });
    assert.match(check.refused, /hourly limit \(3\)/);
  } finally { await v.done(); }
});

test("a cron run is rebuilt from its trigger whatever its id's length; only an id outside the cron grammar needs its data", () => {
  // A record's cron id is read at any length (every release before issue #761 took one), so a run of a 177-character
  // id, which the triggers loader now refuses, still reads as its trigger's run: the planner then names the trigger.
  const long = "a".repeat(177);
  for (const jobId of [`repeat:${long}:1760000000000`, `manual:${long}:1760000000000`, "manual:nightly:1760000000001"]) {
    assert.equal(rerunRefusalOf({ jobId, kind: "local", outcome: "completed" }, Date.now(), null), null, jobId);
  }
  for (const jobId of ["repeat:a:b:1", "local-abc"]) assert.match(rerunRefusalOf({ jobId, kind: "local", outcome: "completed" }, Date.now(), null), /no longer holds/, jobId);
});

test("random Retry keeps the committed choice while a fresh local Re-run inherits the pool and gets new generation", async () => {
  const { commitModelSelection, finishModelSelection, identityForModelSelection, modelSelectionKey, readModelSelection } = await import("@edgehero/pi-dispatch/model-selection-state");
  const at = Date.UTC(2026, 10, 16, 12);
  const policy = { strategy: "random", candidates: ["openai/gpt-5.4", "anthropic/claude-haiku-4-5"] };
  const job = { id: "local-random", queueName: "pi-jobs", timestamp: at, data: { kind: "local", folder: "/project", flow: "work", modelSelection: policy, models: policy.candidates, maxCostUsd: "1", modelSelectionGeneration: "00000000-0000-4000-8000-000000000001" }, attemptsMade: 1, finishedOn: at, getState: async () => "failed", retry: async () => {} };
  const rows = new Map();
  const valkey = {
    async get(key) { return rows.get(key)?.raw ?? null; },
    async persist() { return 0; },
    async eval(_script, _n, key, expected, raw, ttl) {
      if ((rows.get(key)?.raw ?? "") !== expected) return 0;
      rows.set(key, { raw, expiry: ttl ? at + ttl : null });
      return 1;
    },
  };
  const id = identityForModelSelection(job);
  assert.equal((await commitModelSelection(valkey, id, { candidates: policy.candidates, ref: policy.candidates[1], now: () => at })).ok, true);
  assert.equal(await finishModelSelection(valkey, id, { attempt: 1 }), true);
  assert.ok(rows.get(modelSelectionKey(id)).expiry > at);
  const fakes = {
    url: "redis://unused", parseConnectionFn: () => ({}), timeoutMs: 200, now: () => at,
    redisFn: () => ({ on() {}, smembers: async () => [], scan: async () => ["0", []], disconnect() {} }),
    queueFn: (_connection, { name }) => ({ name, client: Promise.resolve(valkey), getJob: async () => job, close: async () => {} }),
    touchStore: { begin: async (event) => ({ event, ok: true }), write: async () => ({ ok: true }), abort: async () => ({ ok: true }) },
  };
  assert.equal((await retryFailedJob({ ...fakes, jobId: job.id, expect: { attemptsMade: 1, finishedOn: at } })).ok, true);
  assert.equal(rows.get(modelSelectionKey(id)).expiry, null);
  assert.equal((await readModelSelection(valkey, id)).ref, policy.candidates[1]);
  assert.equal((await readModelSelection(valkey, id)).phase, "selected");

  let stored;
  const freshQueue = { add: async (_name, data, opts) => { stored = { id: opts.jobId, data }; return stored; }, getJob: async () => stored, close: async () => {} };
  const fresh = await enqueueRerun({ kind: "local", jobId: job.id, queue: "pi-jobs", job: job.data }, { url: "redis://unused", queueFn: () => freshQueue, parseConnectionFn: () => ({}), localRepoProblemFn: () => null, gitDirtyFn: () => false, now: () => at });
  assert.equal(fresh.ok, true);
  assert.deepEqual(stored.data.modelSelection, policy);
  assert.deepEqual(stored.data.models, policy.candidates);
  assert.equal(stored.data.maxCostUsd, "1");
  assert.notEqual(stored.data.modelSelectionGeneration, job.data.modelSelectionGeneration);
  assert.equal(stored.data.provider, undefined);
  assert.equal(stored.data.model, undefined);
});

test("fresh local reruns keep fixed or random auxiliary grants, their ceiling and dollar cap", async () => {
  const at = Date.UTC(2026, 10, 20, 12);
  const auxiliaryModels = ["openrouter/google/gemini-4-neon"];
  const models = ["anthropic/claude-opus-5-5", ...auxiliaryModels];
  for (const selection of [{}, { modelSelection: { strategy: "random", candidates: [models[0]] } }]) {
    let stored;
    const queue = { add: async (_name, data, opts) => { stored = { id: opts.jobId, data }; return stored; }, getJob: async () => stored, close: async () => {} };
    const job = { kind: "local", folder: "/project", flow: "work", auxiliaryModels, models, maxCostUsd: "1", ...selection };
    const result = await enqueueRerun({ kind: "local", jobId: "local-auxiliary", queue: "pi-jobs", job }, { url: "redis://unused", queueFn: () => queue, parseConnectionFn: () => ({}), localRepoProblemFn: () => null, gitDirtyFn: () => false, now: () => at });
    assert.equal(result.ok, true);
    assert.deepEqual(stored.data.auxiliaryModels, auxiliaryModels);
    assert.deepEqual(stored.data.models, models);
    assert.equal(stored.data.maxCostUsd, "1");
    assert.deepEqual(stored.data.modelSelection, selection.modelSelection);
    assert.equal(stored.data.dataVersion, 11);
  }
});

// ---- issue #842: previews and confirms on a Valkey that is connected and stopped answering, on fakes -----------------

const neverAnswers = () => new Promise(() => {});
const lostAnswer = () => Object.assign(new Error("Command timed out"), { code: "ETIMEDOUT", valkeyMayStillRun: true });
/** `promise`'s answer and how long it took, or "hung" after `ms`. */
const timed = async (promise, ms = 3000) => {
  const t0 = Date.now();
  let timer;
  const res = await Promise.race([promise, new Promise((resolve) => (timer = setTimeout(resolve, ms, "hung")))]);
  clearTimeout(timer);
  return { res, ms: Date.now() - t0 };
};
/** A raw client whose fleet discovery finds an empty registry and no host queues; `over` adds or replaces reads. */
const quietClient = (over = {}) => ({ on() {}, async smembers() { return []; }, async scan() { return ["0", []]; }, disconnect() {}, ...over });
const MESSAGE = "0123456789abcdef0123456789abcdef";

test("a failed-job preview and both steer previews answer within their bound when the queue never answers, and wait for no close (#842)", async () => {
  const conns = [];
  const closes = [];
  const clients = [];
  const parseConnectionFn = (_url, options) => (conns.push(options), {});
  let dropped = 0;
  const queueFn = (_c, { name }) => ({ name, getJob: neverAnswers, getFailed: neverAnswers, close: () => (closes.push(name), neverAnswers()), disconnect() { dropped += 1; } });
  const redisFn = (_url, options) => (clients.push(options ?? null), quietClient());
  const common = { url: "redis://x", redisFn, queueFn, parseConnectionFn, planTimeoutMs: 60 };
  const failed = await timed(planFailedBulk(common));
  assert.deepEqual(failed.res, { unreachable: "timed out reading the failed jobs" });
  const steer = await timed(planSteer({ ...common, jobId: "gh-1", text: "look at the tests", by: "rob" }));
  assert.deepEqual(steer.res, { refusal: "Nothing was sent: the job or its inbox did not answer within 0.06 seconds", status: 503 });
  const withdraw = await timed(planSteerWithdraw({ ...common, jobId: "gh-1", id: MESSAGE }));
  assert.deepEqual(withdraw.res, { refusal: "the job or its inbox did not answer within 0.06 seconds; nothing was changed", status: 503 });
  for (const { ms } of [failed, steer, withdraw]) assert.ok(ms < 1500, `${ms} ms`);
  assert.deepEqual(closes, ["pi-jobs", "pi-jobs", "pi-jobs"], "each queue's close was started, and none was waited for");
  assert.deepEqual(conns, Array(3).fill({ failFast: true, commandTimeoutMs: 5000 }), "every queue is the console's bounded kind");
  // A close that is never answered leaves its socket open, so each queue's connection is dropped a second later.
  await new Promise((resolve) => setTimeout(resolve, 1200));
  assert.equal(dropped, 3);
  // The defaults: ten seconds for a list that may page thousands of jobs, the client's command bound for a steer's reads.
  assert.deepEqual([FAILED_PLAN_TIMEOUT_MS, STEER_PLAN_TIMEOUT_MS], [10_000, 5_000]);
});

test("a steer preview whose inbox read never answers ends at its bound too, on a client with a command bound of its own (#842)", async () => {
  const made = [];
  let dropped = 0;
  const job = (state) => ({ id: "gh-1", data: { steer: true }, getState: async () => state });
  const queueFn = () => ({ name: "pi-jobs", getJob: async () => job("active"), close: async () => {} });
  const redisFn = (_url, options) => {
    made.push(options ?? null);
    return quietClient({ exists: neverAnswers, hget: neverAnswers, disconnect() { dropped += 1; } });
  };
  const common = { url: "redis://x", redisFn, queueFn, parseConnectionFn: () => ({}), planTimeoutMs: 60 };
  const steer = await timed(planSteer({ ...common, jobId: "gh-1", text: "look at the tests", by: "rob" }));
  assert.deepEqual(steer.res, { refusal: "Nothing was sent: the job or its inbox did not answer within 0.06 seconds", status: 503 });
  const withdraw = await timed(planSteerWithdraw({ ...common, jobId: "gh-1", id: MESSAGE }));
  assert.deepEqual(withdraw.res, { refusal: "the job or its inbox did not answer within 0.06 seconds; nothing was changed", status: 503 });
  // The fleet discovery's client first, then the inbox's: bounded, with its offline queue, dropped at once.
  assert.deepEqual(made.filter((o) => o !== null), Array(2).fill({ commandTimeoutMs: 5000, disconnectTimeoutMs: 0 }));
  assert.ok(dropped >= 2, "and the inbox client is dropped, never left to a read that does not answer");
});

test("a queued job's cancel reads and writes through the console's bounded client, at its preview and at its confirm, and drops it when its own bound fires (#987)", async () => {
  // A job that never started, found on the shared queue; the cancel's own client answers nothing after that.
  const job = { id: "gh-1", name: "github", attemptsMade: 0, stalledCounter: 0, data: {}, getState: async () => "waiting" };
  const queueFn = (_c, { name }) => ({ name, getJob: async () => job, close: async () => {} });
  const run = async (cancel) => {
    const made = [];
    let dropped = 0;
    const redisFn = (_url, options) => {
      made.push(options ?? null);
      return quietClient({ hget: neverAnswers, hgetall: neverAnswers, disconnect() { dropped += 1; } });
    };
    const got = await timed(cancel({ url: "redis://x", jobId: "gh-1", redisFn, queueFn, parseConnectionFn: () => ({}), timeoutMs: 60 }));
    return { got, made, dropped: () => dropped };
  };
  const preview = await run((seams) => planCancelQueued(seams));
  assert.deepEqual(preview.got.res, { unreachable: "timed out reaching the queue" }, "its own timer answers, as before");
  const confirm = await run((seams) => cancelQueuedJob({ ...seams, expect: { queue: "pi-jobs", attemptsMade: 0, stalledCounter: 0 } }));
  assert.deepEqual(confirm.got.res, { unreachable: "timed out reaching the queue" });
  for (const { got, made, dropped } of [preview, confirm]) {
    assert.ok(got.ms < 1500, `${got.ms} ms`);
    // The fleet discovery's client first (a read under its own timer, on a client of its own), then the cancel's: each
    // command bound, with its offline queue, dropped at once on disconnect. It was a raw client with no bound.
    assert.deepEqual(made, [null, { commandTimeoutMs: 5000, disconnectTimeoutMs: 0 }]);
    assert.ok(dropped() >= 2, "both clients are dropped when the answer leaves");
  }
});

test("a steer confirm that was sent and not answered says may or may not, and one that was never sent says unreachable (#842)", async () => {
  const made = [];
  const client = (error) => (_url, options) => (made.push(options), quietClient({ eval: () => Promise.reject(error) }));
  const plan = { kind: "steer", jobId: "gh-1", queue: "pi-jobs", runId: "gh-1", id: MESSAGE, mode: "steer", source: "console", by: "rob", text: "look at the tests" };
  const back = { kind: "steer-withdraw", jobId: "gh-1", runId: "gh-1", id: MESSAGE, prior: "queued" };
  assert.deepEqual(steerUnconfirmed("sent", MESSAGE, "gh-1"), { invalid: `message ${MESSAGE} may or may not have been sent: Valkey took it and did not answer within the bound; the run's inbox shows it once Valkey answers (job gh-1)`, partial: true });
  assert.deepEqual(await enqueueSteer(plan, { url: "redis://x", redisFn: client(lostAnswer()) }), steerUnconfirmed("sent", MESSAGE, "gh-1"));
  assert.deepEqual(await withdrawSteerMessage(back, { url: "redis://x", redisFn: client(lostAnswer()) }), steerUnconfirmed("withdrawn", MESSAGE, "gh-1"));
  // Timed out in the client's own queue before it was sent (no mark): nothing reached Valkey, and it will not later.
  const unsent = Object.assign(new Error("Command timed out"), { code: "ETIMEDOUT" });
  assert.deepEqual(await enqueueSteer(plan, { url: "redis://x", redisFn: client(unsent) }), { unreachable: "Valkey said ETIMEDOUT" });
  assert.deepEqual(await withdrawSteerMessage(back, { url: "redis://x", redisFn: client(unsent) }), { unreachable: "Valkey said ETIMEDOUT" });
  assert.deepEqual(made, Array(4).fill({ commandTimeoutMs: 5000, disconnectTimeoutMs: 0 }), "each confirm's client bounds its commands");
});

test("a failed-job action whose answer is lost says which step lost it, stops there, and reports the rest not tried (#842)", async () => {
  const asked = [];
  const acted = [];
  const failedJob = (id, act) => ({ id, attemptsMade: 1, finishedOn: 5, data: { kind: "github" }, getState: async () => "failed", retry: async () => (acted.push(`retry ${id}`), act()), remove: async () => (acted.push(`remove ${id}`), act()) });
  const jobs = ["gh-a", "gh-b", "gh-c"].map((jobId) => ({ jobId, attemptsMade: 1, finishedOn: 5 }));
  const queueFn = (getJob) => () => ({ name: "pi-jobs", getJob: async (id) => (asked.push(id), getJob(id)), close: neverAnswers, disconnect() {} });
  const common = { url: "redis://x", redisFn: () => quietClient(), parseConnectionFn: () => ({}) };
  // The WRITE of the second job was sent and not answered: may or may not, and the third is never looked up.
  const lostWrite = queueFn((id) => failedJob(id, id === "gh-b" ? () => Promise.reject(lostAnswer()) : async () => {}));
  for (const [fn, what] of [[retryFailedJobs, "retry"], [removeFailedJobs, "removal"]]) {
    asked.length = 0;
    acted.length = 0;
    const got = await timed(fn({ ...common, jobs, queueFn: lostWrite }));
    assert.notEqual(got.res, "hung", "it does not wait for a close that is never answered");
    assert.deepEqual(got.res.results, [{ ok: true, jobId: "gh-a", queue: "pi-jobs" }, { jobId: "gh-b", ...failedActUnconfirmed(what, "gh-b") }, failedActNotTried("gh-c")]);
    assert.deepEqual(asked, ["gh-a", "gh-b"]);
    assert.deepEqual(acted, [`${what === "retry" ? "retry" : "remove"} gh-a`, `${what === "retry" ? "retry" : "remove"} gh-b`]);
  }
  assert.equal(failedActUnconfirmed("retry", "gh-b").invalid, "the retry may or may not have been made: Valkey took it and did not answer within the bound; look at the fleet once Valkey answers (job gh-b)");
  assert.equal(failedActNotTried("gh-c").invalid, "not tried: Valkey stopped answering at an earlier job of this action, so this one was left alone; nothing was changed for it (job gh-c)");
  // A READ before the write lost its answer (a read's error carries the client's mark too): nothing was changed for
  // that job, so it is unreachable, never "may or may not", and the list stops all the same.
  asked.length = 0;
  acted.length = 0;
  const lostRead = queueFn((id) => (id === "gh-a" ? Promise.reject(lostAnswer()) : failedJob(id, async () => {})));
  const read = (await timed(retryFailedJobs({ ...common, jobs, queueFn: lostRead }))).res;
  assert.deepEqual(read.results, [{ jobId: "gh-a", unreachable: "Command timed out" }, failedActNotTried("gh-b"), failedActNotTried("gh-c")]);
  assert.deepEqual([asked, acted], [["gh-a"], []]);
  // The single spelling: the one job's own answer.
  const one = (await timed(retryFailedJob({ ...common, jobId: "gh-b", expect: { attemptsMade: 1, finishedOn: 5 }, queueFn: lostWrite }))).res;
  assert.deepEqual(one, { jobId: "gh-b", ...failedActUnconfirmed("retry", "gh-b") });
  // Either sign of a lost answer stops the list: the client's mark alone, and its timeout's code alone.
  for (const lost of [Object.assign(new Error("Connection is closed."), { valkeyMayStillRun: true }), Object.assign(new Error("no answer"), { code: "ETIMEDOUT" })]) {
    asked.length = 0;
    const res = await retryFailedJobs({ ...common, jobs: [...jobs, { jobId: 7, attemptsMade: 1, finishedOn: 5 }], queueFn: queueFn((id) => (id === "gh-a" ? Promise.reject(lost) : failedJob(id, async () => {}))) });
    assert.deepEqual(res.results, [{ jobId: "gh-a", unreachable: lost.message }, failedActNotTried("gh-b"), failedActNotTried("gh-c"), failedActNotTried(null)], lost.message);
    assert.deepEqual(asked, ["gh-a"]);
  }
  assert.deepEqual(failedActNotTried(null).jobId, null, "a list entry with no usable id is still reported, with no id");
  // The job's STATE read lost its answer: nothing is known about the job, so nothing false is said about it ("it is
  // unknown now, not failed; it changed since the preview" was), it is not acted on, and the list stops.
  asked.length = 0;
  acted.length = 0;
  const lostState = queueFn((id) => ({ ...failedJob(id, async () => {}), getState: () => Promise.reject(lostAnswer()) }));
  const state = await retryFailedJobs({ ...common, jobs, queueFn: lostState });
  assert.deepEqual(state.results, [{ jobId: "gh-a", unreachable: "Command timed out" }, failedActNotTried("gh-b"), failedActNotTried("gh-c")]);
  assert.deepEqual([asked, acted], [["gh-a"], []]);
  // The reads before the write have a bound of their own: a queue that is not connected answers nothing for over half a
  // minute, nothing has been sent, so the confirm says so and stops. A read that answers after the bound acts on nothing.
  asked.length = 0;
  acted.length = 0;
  const slow = queueFn((id) => new Promise((resolve) => setTimeout(() => resolve(failedJob(id, async () => {})), 150)));
  for (const fn of [retryFailedJobs, removeFailedJobs]) {
    const late = await timed(fn({ ...common, jobs, queueFn: slow, readTimeoutMs: 40 }));
    assert.deepEqual(late.res.results, [{ jobId: "gh-a", unreachable: "the job did not answer within 0.04 seconds" }, failedActNotTried("gh-b"), failedActNotTried("gh-c")]);
    assert.ok(late.ms < 1000, `${late.ms} ms: it waits for no close either`);
  }
  assert.deepEqual(await retryFailedJob({ ...common, jobId: "gh-a", expect: { attemptsMade: 1, finishedOn: 5 }, queueFn: slow, readTimeoutMs: 40 }), { jobId: "gh-a", unreachable: "the job did not answer within 0.04 seconds" });
  assert.deepEqual(await removeFailedJob({ ...common, jobId: "gh-a", expect: { attemptsMade: 1, finishedOn: 5 }, queueFn: slow, readTimeoutMs: 40 }), { jobId: "gh-a", unreachable: "the job did not answer within 0.04 seconds" });
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.deepEqual(acted, [], "the job a late read then found was never retried or removed");
  assert.equal(CONFIRM_READ_TIMEOUT_MS, 6_000, "past the client's 5 s, so a read that was sent ends by its own error");
  // An error that is no lost answer (BullMQ's refusal of a job that moved) is still that job's result, and the list goes on.
  const refusing = queueFn((id) => failedJob(id, id === "gh-a" ? () => Promise.reject(new Error("Job gh-a is not in the failed state")) : async () => {}));
  assert.deepEqual((await retryFailedJobs({ ...common, jobs, queueFn: refusing })).results.map((r) => r.ok === true), [false, true, true]);
});

test("the retry preview's job data is read as one step: a hundred jobs on a queue that never answers cost one bound, not a hundred (#842)", async () => {
  const closes = [];
  let dropped = 0;
  const conns = [];
  const queueFn = (_c, { name }) => ({ name, getJob: (id) => (id === "gh-0" ? Promise.resolve({ data: { kind: "local" } }) : neverAnswers()), close: () => (closes.push(name), neverAnswers()), disconnect() { dropped += 1; } });
  const jobs = Array.from({ length: 100 }, (_, i) => ({ jobId: `gh-${i}`, queue: i % 2 ? "pi-jobs@a" : "pi-jobs" }));
  const got = await timed(readJobsData({ url: "redis://x", jobs, queueFn, parseConnectionFn: (_u, o) => (conns.push(o), {}), timeoutMs: 80 }));
  assert.notEqual(got.res, "hung");
  assert.ok(got.ms < 1500, `${got.ms} ms`);
  assert.equal(got.res.size, 100);
  assert.deepEqual(got.res.get("gh-0"), { kind: "local" }, "what answered in time is kept");
  assert.equal([...got.res.values()].filter((d) => d === null).length, 99, "what did not is null, as a job that is gone is");
  assert.deepEqual(closes.sort(), ["pi-jobs", "pi-jobs@a"], "each queue's close was started and not waited for");
  assert.deepEqual(conns, Array(2).fill({ failFast: true, commandTimeoutMs: 5000 }));
  await new Promise((resolve) => setTimeout(resolve, 1100));
  assert.equal(dropped, 2, "and its connection dropped once the close had not been answered");
});

test("a preview whose read answers after its bound releases what that read then opened (#842)", async () => {
  // The fleet discovery answers only after the preview's bound has fired; the queue is opened after that, by a read
  // nobody waits for any more, and must still be closed.
  const closes = [];
  const dropped = { n: 0 };
  const lateRegistry = () => quietClient({ smembers: () => new Promise((resolve) => setTimeout(() => resolve([]), 120)), exists: async () => 1, hget: async () => null, disconnect() { dropped.n += 1; } });
  const job = { id: "gh-1", data: { steer: true }, getState: async () => "active" };
  const queueFn = (_c, { name }) => ({ name, getJob: async () => job, getFailed: async () => [], getFailedCount: async () => 0, close: async () => closes.push(name) });
  const common = { url: "redis://x", redisFn: lateRegistry, queueFn, parseConnectionFn: () => ({}), planTimeoutMs: 40 };
  assert.deepEqual(await planFailedBulk(common), { unreachable: "timed out reading the failed jobs" });
  assert.deepEqual(closes, [], "no queue was open yet when the bound fired: the discovery had not answered");
  assert.equal((await planSteer({ ...common, jobId: "gh-1", text: "look at the tests", by: "rob" })).refusal, "Nothing was sent: the job or its inbox did not answer within 0.04 seconds");
  assert.equal((await planSteerWithdraw({ ...common, jobId: "gh-1", id: MESSAGE })).refusal, "the job or its inbox did not answer within 0.04 seconds; nothing was changed");
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.deepEqual(closes, ["pi-jobs", "pi-jobs", "pi-jobs"], "each late read's queue was closed once it settled");
  // Each steer preview's inbox client, made by the late read, is dropped too (the discovery clients drop themselves).
  assert.ok(dropped.n >= 5, `${dropped.n} clients dropped`);
});

test("the retry preview's job data: a read that answers after the bound writes nothing into the answer already given (#842)", async () => {
  const queueFn = (_c, { name }) => ({ name, getJob: () => new Promise((resolve) => setTimeout(() => resolve({ data: { kind: "local" } }), 120)), close: async () => {} });
  const got = await readJobsData({ url: "redis://x", jobs: [{ jobId: "gh-1", queue: "pi-jobs" }], queueFn, parseConnectionFn: () => ({}), timeoutMs: 30 });
  assert.equal(got.get("gh-1"), null);
  await new Promise((resolve) => setTimeout(resolve, 250));
  assert.equal(got.get("gh-1"), null, "the map the caller holds does not change under it");
});

test("a failed job not found in a fleet that could not be read whole is not said to have changed: unreachable, and the list stops (#842)", async () => {
  // The job sits on a host queue; the registry (or the keyspace scan) could not be read, so only the shared queue is asked.
  const asked = [];
  const queueFn = (_c, { name }) => ({ name, getJob: async (id) => (asked.push(`${name} ${id}`), undefined), close: async () => {} });
  const jobs = ["m-1", "m-2", "m-3"].map((jobId) => ({ jobId, attemptsMade: 1, finishedOn: 5 }));
  const blindRegistry = () => quietClient({ smembers: async () => { throw new Error("registry down"); } });
  const shortScan = () => quietClient({ scan: async () => { throw new Error("scan cut"); } });
  for (const [what, redisFn] of [["a registry that could not be read", blindRegistry], ["a keyspace scan that did not finish", shortScan]]) {
    asked.length = 0;
    for (const fn of [retryFailedJobs, removeFailedJobs]) {
      const res = await fn({ url: "redis://x", jobs, redisFn, queueFn, parseConnectionFn: () => ({}) });
      assert.deepEqual(res.results, [{ jobId: "m-1", unreachable: "the deployment's queues could not all be read, so the job was not looked for in every queue" }, failedActNotTried("m-2"), failedActNotTried("m-3")], what);
      assert.ok(!JSON.stringify(res).includes("changed since the preview"), "nothing was read of these jobs, so nothing is said of them");
    }
    assert.deepEqual(asked, ["pi-jobs m-1", "pi-jobs m-1"], `${what}: one lookup per action, then the list stops`);
  }
  // A fleet that was read whole still says a job no queue holds changed since the preview, as before.
  const whole = await retryFailedJobs({ url: "redis://x", jobs, redisFn: () => quietClient(), queueFn, parseConnectionFn: () => ({}) });
  assert.deepEqual(whole.results.map((r) => /changed since the preview/.test(r.invalid ?? "")), [true, true, true]);
});

test("a failed-job confirm's read that answers after its bound: what it then opens is closed, its rejection goes nowhere, and a lost answer before the write is never the write's (#842)", async () => {
  const unhandled = [];
  const note = (err) => unhandled.push(err);
  process.on("unhandledRejection", note);
  try {
    // Two fleet queues. The first lookup answers "not here" after the bound, so the late read goes on to open the second.
    const opened = [];
    const closed = [];
    const hostRegistry = () => quietClient({ smembers: async () => ["mini1"], hgetall: async () => ({ name: "mini1", beatAt: String(Date.now()), routes: "true" }), srem: async () => 0 });
    const slowMiss = (_c, { name }) => (opened.push(name), { name, getJob: () => new Promise((resolve) => setTimeout(() => resolve(undefined), 120)), close: async () => closed.push(name) });
    const jobs = [{ jobId: "gh-a", attemptsMade: 1, finishedOn: 5 }];
    const late = await retryFailedJobs({ url: "redis://x", jobs, redisFn: hostRegistry, queueFn: slowMiss, parseConnectionFn: () => ({}), readTimeoutMs: 40 });
    assert.deepEqual(late.results, [{ jobId: "gh-a", unreachable: "the job did not answer within 0.04 seconds" }]);
    await new Promise((resolve) => setTimeout(resolve, 400));
    assert.deepEqual(opened, ["pi-jobs", "pi-jobs@mini1"], "the late read opened the second queue after the answer");
    assert.deepEqual(closed.sort(), ["pi-jobs", "pi-jobs@mini1"], "and both were closed");
    // A late read that REJECTS is nobody's to handle.
    const slowFail = () => ({ name: "pi-jobs", getJob: () => new Promise((_resolve, reject) => setTimeout(() => reject(new Error("Connection is closed.")), 100)), close: async () => {} });
    await retryFailedJobs({ url: "redis://x", jobs, redisFn: () => quietClient(), queueFn: slowFail, parseConnectionFn: () => ({}), readTimeoutMs: 30 });
    await new Promise((resolve) => setTimeout(resolve, 250));
    assert.deepEqual(unhandled, []);
    // The touch store's own write before the retry lost its answer (its error carries the client's mark): the retry
    // itself was never sent, so this is unreachable, never "the retry may or may not have been made".
    let retried = 0;
    const job = { id: "gh-a", attemptsMade: 1, finishedOn: 5, data: { kind: "github" }, getState: async () => "failed", retry: async () => (retried += 1) };
    const touchStore = { begin: () => Promise.reject(lostAnswer()), write: async () => ({ ok: true }), abort: async () => {} };
    const before = await retryFailedJob({ url: "redis://x", jobId: "gh-a", expect: { attemptsMade: 1, finishedOn: 5 }, redisFn: () => quietClient(), queueFn: () => ({ name: "pi-jobs", getJob: async () => job, close: async () => {} }), parseConnectionFn: () => ({}), touchStore });
    assert.deepEqual([before, retried], [{ jobId: "gh-a", unreachable: "Command timed out" }, 0]);
  } finally {
    process.off("unhandledRejection", note);
  }
});

test("a fresh local re-run keeps the subscription allowance the job carried, with or without a random pool, stamped 12 (#1008)", async () => {
  const at = Date.UTC(2026, 10, 22, 12);
  for (const extra of [{}, { modelSelection: { strategy: "random", candidates: ["anthropic/claude-opus-5-5"] }, models: ["anthropic/claude-opus-5-5"], maxCostUsd: "1" }]) {
    let stored;
    const queue = { add: async (_name, data, opts) => { stored = { id: opts.jobId, data }; return stored; }, getJob: async () => stored, close: async () => {} };
    const job = { kind: "local", folder: "/project", flow: "work", maxSubscriptionUsd: "12.50", ...extra };
    const result = await enqueueRerun({ kind: "local", jobId: "local-allowance", queue: "pi-jobs", job }, { url: "redis://unused", queueFn: () => queue, parseConnectionFn: () => ({}), localRepoProblemFn: () => null, gitDirtyFn: () => false, now: () => at });
    assert.equal(result.ok, true);
    assert.equal(stored.data.maxSubscriptionUsd, "12.50", "no deployment value stands behind it, so a re-run without it would have no limit");
    assert.equal(stored.data.dataVersion, 12);
  }
});

test("planRerun of a forge run whose trigger sets run.maxSubscriptionUsd: the receiver's job field for field, and the preview names the allowance (#1008)", live, async () => {
  const v = await freshValkey();
  const dir = tempDir("pd-1008-rerun-");
  const logsDir = join(dir, "logs");
  const triggersPath = join(dir, "triggers.json");
  try {
    const run = { kind: "github", flow: "fix", maxCostUsd: "1.5", maxSubscriptionUsd: "12.50" };
    writeFileSync(triggersPath, JSON.stringify({ version: 11, triggers: [{ on: { type: "label", any: ["pi"] }, run }] }));
    const shared = await v.q("pi-jobs");
    const original = { repo: "org/repo", target: { type: "issue", number: 7, title: "T", body: "B" }, flow: "fix", maxCostUsd: "1.5", maxSubscriptionUsd: "12.50", trigger: { event: "issues", action: "labeled", deliveryId: "orig-1008", sender: { id: 9 }, matched: { index: 0, type: "label", label: "pi" } } };
    const { jobId } = await enqueueForgeJob(shared, "github", original);
    assert.equal((await shared.getJob(jobId)).data.dataVersion, 12, "the stored job asks for a worker that reads the allowance");
    writeRecord(logsDir, { jobId, kind: "github", target: "org/repo#7", outcome: "failed", reason: "subscription-allowance" });
    const planned = await planEnded(v, { url: URL12, logsDir, jobId, triggersPath, env: {}, random: (n) => Buffer.alloc(n, 0xcd) });
    assert.equal(planned.plan.kind, "forge", JSON.stringify(planned));
    const cfg = {};
    assert.deepEqual(reloadTriggers({ PI_TRIGGERS_FILE: triggersPath }, cfg), { ok: true });
    const fresh = withAskedLogins(cfg.triggers, filter("issues", { action: "labeled", sender: { id: 9 }, repository: { full_name: "org/repo" }, issue: { number: 7, title: "T", body: "B", labels: [{ name: "pi" }] } }, cfg, 1, "orig-1008").job);
    assert.equal(fresh.maxSubscriptionUsd, "12.50", "the premise: the receiver carries it");
    assert.deepEqual(planned.plan.job, { ...fresh, trigger: { ...fresh.trigger, deliveryId: "console-cdcdcdcdcdcdcdcd" } }, "field for field the receiver's job");
    assert.equal(planned.plan.runFields.maxSubscriptionUsd, "12.50", "what the preview shows of the run it starts");
  } finally {
    await v.done();
  }
});

test("a preview's read is marked as Valkey out of reach only for what is known to be Valkey's silence: a store's own timer, a client's timeout, a refused or closed connection, the marks (#987)", async (t) => {
  const { valkeyRead, valkeySilence } = await import("../src/job-actions.mjs");
  const { makeQuestionGroupStore } = await import("@edgehero/pi-dispatch/question-groups");
  const { makeZeroTouchFixStore } = await import("@edgehero/pi-dispatch/zero-touch-fixes");
  const { makeAnswerDraftStore } = await import("@edgehero/pi-dispatch/answerer");
  const thrown = (reading) => valkeyRead(reading).then((value) => ({ value }), (error) => ({ error }));
  const coded = (message, code) => Object.assign(new Error(message), { code });
  // Known to be Valkey's silence: thrown on as a new error with the mark, its words and its code, and no other mark.
  const silent = [
    ["a command the client's bound ended", coded("Command timed out", "ETIMEDOUT")],
    ["the same with no code", new Error("Command timed out")],
    ["a command that was sent and lost", lostAnswer()],
    ["a refused connection", coded("connect ECONNREFUSED 127.0.0.1:1", "ECONNREFUSED")],
    ["a connection that was reset", coded("read ECONNRESET", "ECONNRESET")],
    ["a write on a broken connection", coded("write EPIPE", "EPIPE")],
    ["a connection that closed under the command", new Error("Connection is closed.")],
    ["a client with no connection and no offline queue", new Error("Stream isn't writeable and enableOfflineQueue options is false")],
    ["a client whose retries ran out", Object.assign(new Error("Reached the max retries per request limit (which is 1)."), { name: "MaxRetriesPerRequestError" })],
    ["the question store's timer", new Error("question-store-timeout")],
    ["the fix store's timer", new Error("fix-store-timeout")],
    ["the answer store's timer", new Error("answer-store-timeout")],
    // A connect that never reached the Valkey that VALKEY_URL names: the same silence, by its code.
    ["a name that does not resolve", coded("getaddrinfo ENOTFOUND valkey.invalid", "ENOTFOUND")],
    ["a name that does not resolve for the moment", coded("getaddrinfo EAI_AGAIN valkey.invalid", "EAI_AGAIN")],
    ["a host with no route to it", coded("connect EHOSTUNREACH 10.255.255.1:6379", "EHOSTUNREACH")],
    ["a network with no route to it", coded("connect ENETUNREACH 10.255.255.1:6379", "ENETUNREACH")],
    ["a host that is down", coded("connect EHOSTDOWN 10.255.255.1:6379", "EHOSTDOWN")],
    ["a connection given up", coded("connect ECONNABORTED", "ECONNABORTED")],
    ["a TLS handshake against a Valkey that speaks none", coded("write EPROTO", "EPROTO")],
    ["the same by Node's own code", coded("wrong version number", "ERR_SSL_WRONG_VERSION_NUMBER")],
    ["a certificate for another name", coded("Hostname/IP does not match certificate's altnames", "ERR_TLS_CERT_ALTNAME_INVALID")],
    ["a certificate nobody signed", coded("self-signed certificate", "DEPTH_ZERO_SELF_SIGNED_CERT")],
    ["a certificate that ran out", coded("certificate has expired", "CERT_HAS_EXPIRED")],
  ];
  for (const [what, error] of silent) {
    assert.equal(valkeySilence(error), true, what);
    const got = await thrown(Promise.reject(error));
    assert.notEqual(got.error, error, what);
    assert.deepEqual([got.error.valkeyNotSent, got.error.valkeyMayStillRun, got.error.message, got.error.code], [true, undefined, error.message, error.code], what);
  }
  // Already marked: the same error, as it is.
  const marked = Object.assign(new Error("Valkey did not connect within 6 seconds"), { valkeyNotSent: true });
  assert.equal((await thrown(Promise.reject(marked))).error, marked);
  // The two marks decide by themselves: an error that carries one and no listed code, name or word. Each was pinned
  // only beside a code or a word that is listed too, so dropping the mark from the list changed nothing a test saw.
  const unsent = Object.assign(new Error("the write was not started"), { valkeyNotSent: true });
  const lostBare = Object.assign(new Error("the answer never came"), { valkeyMayStillRun: true });
  assert.deepEqual([valkeySilence(unsent), valkeySilence(lostBare)], [true, true]);
  assert.equal((await thrown(Promise.reject(unsent))).error, unsent);
  const reread = (await thrown(Promise.reject(lostBare))).error;
  assert.deepEqual([reread === lostBare, reread.valkeyNotSent, reread.valkeyMayStillRun, reread.message], [false, true, undefined, "the answer never came"]);
  // Everything else a read can reject with is handed on as it is, the same value: none of it says Valkey was silent. It
  // was all marked but Valkey's reply and four classes of the language's errors, which the next caller would inherit.
  const other = [
    ["a row that is not a record", new Error("the stored row is not a record")],
    ["a file that is not there", coded("ENOENT: no such file or directory, open 'triggers.json'", "ENOENT")],
    ["a configuration that does not load", coded("triggers file: unknown field", "CONFIG")],
    ["Valkey's own reply", Object.assign(new Error("WRONGTYPE Operation against a key holding the wrong kind of value"), { name: "ReplyError" })],
    ["a refusal this project raised", Object.assign(new Error("Valkey has no database 9"), { valkeyRefused: true })],
    ["a fault of the code", new TypeError("x is not a function")],
    ["a range fault", new RangeError("Invalid count value")],
    ["a URI fault", new URIError("URI malformed")],
    ["several failures at once", new AggregateError([new Error("a"), new Error("b")], "all promises were rejected")],
    ["a timeout that is nobody's store", new Error("timeout")],
    ["a code that only looks like TLS", coded("not a handshake", "ERR_SSLISH")],
    ["a certificate fault this list does not name", coded("certificate revoked", "CERT_REVOKED")],
    ["words no client in this tree throws", new Error("Connection is in closing state")],
    ["a rejected string", "nope"],
    ["a rejection with nothing", undefined],
    ["a rejected null", null],
  ];
  for (const [what, error] of other) {
    assert.equal(valkeySilence(error), false, what);
    assert.equal((await thrown(Promise.reject(error))).error, error, what);
  }
  // An answer is an answer.
  assert.deepEqual(await thrown(Promise.resolve({ ok: 1 })), { value: { ok: 1 } });
  // Each store is held to its word: its own timer, on a client that never answers, rejects with what is marked. The fix
  // store's timer is fixed at 2 seconds, so the clock is the test's.
  const never = () => new Promise(() => {});
  const silentClient = { get: never, zrevrangebyscore: never };
  for (const [what, read] of [
    ["question-store-timeout", () => makeQuestionGroupStore({ redis: silentClient, timeoutMs: 20 }).readMeta("gh-1")],
    ["answer-store-timeout", () => makeAnswerDraftStore({ redis: silentClient, timeoutMs: 20 }).privateDraft("gh-1")],
  ]) {
    const got = await thrown(read());
    assert.deepEqual([got.error?.message, got.error?.valkeyNotSent], [what, true], what);
  }
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const fix = thrown(makeZeroTouchFixStore({ redis: silentClient }).read("f".repeat(32)));
  t.mock.timers.tick(2000);
  assert.deepEqual([(await fix).error?.message, (await fix).error?.valkeyNotSent], ["fix-store-timeout", true]);
});

// Issue #1072: a paid enqueue says nothing was queued of an add its client refused with `STREAM_NOT_WRITABLE`, which
// is only true while ioredis raises those words for a command it never wrote. Read here from the installed copy, which
// the lockfile pins: a bump that moves the refusal after the write, or raises the words anywhere else, fails this
// before a confirm can say nothing was queued of an add that left.
test("ioredis refuses with STREAM_NOT_WRITABLE only a command it did not write, at the pinned version (#1072)", async () => {
  const { readFileSync } = await import("node:fs");
  const { createRequire } = await import("node:module");
  const { STREAM_NOT_WRITABLE } = await import("../src/job-actions.mjs");
  const require = createRequire(import.meta.url);
  const pkg = require.resolve("ioredis/package.json");
  assert.equal(JSON.parse(readFileSync(pkg, "utf8")).version, "5.11.1", "re-read built/Redis.js's sendCommand at the new version before moving this pin");
  const source = readFileSync(new URL("built/Redis.js", `file://${pkg}`), "utf8");
  const quoted = `"${STREAM_NOT_WRITABLE}"`;
  assert.equal(source.split(quoted).length - 1, 1, "raised in one place");
  const start = source.indexOf("    sendCommand(command, stream) {");
  const end = source.indexOf("\n    }\n", start);
  assert.ok(start > 0 && end > start, "sendCommand is where it was");
  const body = source.slice(start, end);
  // The branch for a stream that cannot be written: refused, and returned, before the branch that writes.
  const refusal = body.search(/if \(!writable\) \{\s+if \(!this\.options\.enableOfflineQueue\) \{\s+command\.reject\(new Error\("Stream isn't writeable and enableOfflineQueue options is false"\)\);\s+return command\.promise;\s+\}/);
  assert.ok(refusal > 0, "the refusal returns at once inside the not-writable branch");
  const firstWrite = body.search(/\.write\(command\.toWritable/);
  assert.ok(firstWrite > refusal, "every write comes after it, in the branch for a stream that can be written");
  assert.equal((body.slice(0, refusal).match(/\.write\(/g) ?? []).length, 0, "nothing is written before it");
  // And nowhere else in the client's own files.
  const { readdirSync } = await import("node:fs");
  const built = new URL("built/", `file://${pkg}`);
  const elsewhere = readdirSync(built, { recursive: true }).filter((f) => f.endsWith(".js") && f !== "Redis.js" && !f.startsWith("cluster")).filter((f) => readFileSync(new URL(f, built), "utf8").includes(quoted));
  assert.deepEqual(elsewhere, []);
});

test("planRerun with Run after (issue #1126): a cron re-run fires its trigger held to the date, and reads the trigger again then", live, async () => {
  const v = await freshValkey();
  const dir = tempDir("pd-1126-rerun-c-");
  const logsDir = join(dir, "logs");
  const triggersPath = join(dir, "triggers.json");
  const at = Date.parse("2026-10-15T12:34:56Z");
  const after = at + 2 * 86_400_000;
  try {
    const folder = gitRepo("pd-1126-cron-");
    writeFileSync(triggersPath, JSON.stringify({ triggers: [{ on: { type: "cron", id: "nightly", pattern: "0 3 * * *" }, run: { kind: "local", folder, flow: "audit", task: "t" } }] }));
    writeRecord(logsDir, { jobId: "repeat:nightly:1760500000000", kind: "local", target: "local:x", outcome: "completed" });
    const planned = await planEnded(v, { url: URL12, logsDir, jobId: "repeat:nightly:1760500000000", triggersPath, env: {}, now: () => at, after });
    assert.equal(planned.plan.kind, "cron");
    assert.deepEqual(planned.plan.deferredStart, { at: after, source: "console" });
    const ok = await enqueueRerun(planned.plan, { url: URL12, now: () => at });
    assert.equal(ok.ok, true, JSON.stringify(ok));
    const queued = await (await v.q("pi-jobs")).getJob(ok.jobId);
    assert.deepEqual(queued.data.deferredStart, { at: after, source: "console" }, "held to the date, never run now");
    assert.equal(queued.data.trigger.id, "nightly", "the trigger the date reads again");
  } finally {
    await v.done();
  }
});

test("planRerun with Run after (issue #1126): a forge re-run carries the date in its job and its own window; a folder run refuses one", live, async () => {
  const v = await freshValkey();
  const dir = tempDir("pd-1126-rerun-");
  const logsDir = join(dir, "logs");
  const triggersPath = join(dir, "triggers.json");
  const at = Date.UTC(2026, 9, 30, 12);
  try {
    // A trigger without locks, so the stamp below is the date's own (#1126), not the locks' 19 (#1394).
    forgeTriggers(triggersPath, [{ on: { type: "label", any: ["pi"] }, run: { ...LABEL_RUN, locks: undefined } }]);
    const shared = await v.q("pi-jobs");
    const original = { repo: "org/repo", target: { type: "issue", number: 7, title: "T", body: "B" }, flow: "fix", trigger: { event: "issues", action: "labeled", deliveryId: "orig-1126", sender: { id: 9 }, matched: { index: 0, type: "label", label: "pi" } } };
    const { jobId } = await enqueueForgeJob(shared, "github", original);
    writeRecord(logsDir, { jobId, kind: "github", target: "org/repo#7", outcome: "failed", reason: "exit-1" });
    const after = at + 2 * 86_400_000;
    const planned = await planEnded(v, { url: URL12, logsDir, jobId, triggersPath, now: () => at, random: (n) => Buffer.alloc(n, 0xcd), after });
    assert.deepEqual(planned.plan.job.deferredStart, { at: after, source: "console" });
    assert.equal(JSON.stringify(planned.plan.job.trigger).includes("deferredStart"), false);
    // Its own window: the original's (same target and flow, minutes ago) does not swallow a dated re-run.
    const ok = await enqueueRerun(planned.plan, { url: URL12, now: () => at });
    assert.equal(ok.ok, true, JSON.stringify(ok));
    const queued = await shared.getJob(ok.jobId);
    assert.deepEqual(queued.data.deferredStart, { at: after, source: "console" });
    assert.equal(queued.data.dataVersion, 14);
    assert.match((await enqueueRerun(planned.plan, { url: URL12, now: () => after + 1 })).refusal, /The Run after moment has passed since the preview/);
    const folder = gitRepo("pd-1126-repo-");
    await shared.add("local", { kind: "local", folder, flow: "fix", task: "do it" }, { jobId: "local-1126" });
    writeRecord(logsDir, { jobId: "local-1126", kind: "local", target: "local:x", outcome: "completed" });
    assert.match((await planEnded(v, { url: URL12, logsDir, jobId: "local-1126", now: () => at, after })).refusal, /is a folder run, and Run after holds only a forge or cron re-run/);
  } finally {
    await v.done();
  }
});

// ---- taking an answer back (issue #1357) ----

/**
 * Issue #1357 (`REQ-ANSWER-WITHDRAW`): taking an answer back before its run starts, against a LIVE Valkey, the pinned
 * BullMQ and the worker's own stores and pickup code, on this file's own database.
 *
 * What is proved: a withdrawn approval approved nothing and is decided again, differently, within the queue's ten-minute
 * window; a question, its deadline and a reply held for another run are byte for byte what they were; and a worker that
 * takes the job while the person presses Withdraw wins, whether it holds the job, wrote the decision and put the job back
 * in line, or finished. The clock is injected everywhere a deadline is judged.
 */


const WITHDRAW_T0 = Date.parse("2026-12-13T10:00:00Z");
const withdrawNow = () => WITHDRAW_T0 + 3_600_000;
const WITHDRAW_REQ = "a".repeat(64);
const WITHDRAW_ITEM = { kind: "github", repo: "org/repo", target: { type: "issue", number: ISSUE.number } };
const WITHDRAW_GATES = { gates: ["budget-raise"], gateTimeout: 3, maxCostUsd: 2, gateBudgetRaiseUsd: 3.5 };

/** A flushed database, the two queues a deployment of one named host has, and a parked run on issue 7. */
async function answerScene({ reason, approval = null, question = null, run }) {
  const redis = makeRedisClient(URL12);
  await redis.flushdb();
  const queues = {};
  for (const name of ["pi-jobs", "pi-jobs@worker"]) {
    queues[name] = makeQueue(parseConnection(URL12, { failFast: true }), { name });
    await until(async () => (await redis.exists(`bull:${name}:meta`)) === 1);
  }
  const dir = tempDir("pd-1357-withdraw-");
  const logsDir = join(dir, "logs");
  const triggersPath = join(dir, "triggers.json");
  writeFileSync(triggersPath, JSON.stringify({ triggers: [{ on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix", resume: true, ...run } }] }));
  const { jobId } = await enqueueForgeJob(queues["pi-jobs"], "github", { repo: WITHDRAW_ITEM.repo, target: { type: "issue", ...ISSUE }, flow: "fix", resume: true, trigger: { event: "issue_comment", action: "created", deliveryId: "orig", sender: { id: 5 }, matched: { index: 0, type: "comment", phrase: "@pi" }, comment: { body: "@pi fix", author_association: "OWNER" } }, ...run });
  // The parked run's own job is over: its data is kept, its window closed, as a park leaves both.
  const job = await queues["pi-jobs"].getJob(jobId);
  await queues["pi-jobs"].removeDeduplicationKey(job.deduplicationId);
  await redis.lrem("bull:pi-jobs:wait", 0, jobId);
  mkdirSync(logsDir, { recursive: true });
  writeFileSync(join(logsDir, `${sanitizeJobId(jobId)}.json`), JSON.stringify({ jobId, kind: "github", target: "org/repo#7", outcome: "completed", reason, ...(approval ? { approval } : {}), ...(question ? { question } : {}), endedAt: new Date(WITHDRAW_T0).toISOString() }));
  return {
    redis, queues, jobId, logsDir, triggersPath,
    answer: (over) => planParkedAnswer({ url: URL12, now: withdrawNow, logsDir, jobId, text: "", by: "alice", triggersPath, runsFn: async () => [], ...over }),
    send: async (planned) => {
      assert.ok(planned.plan, JSON.stringify(planned));
      const sent = await (planned.plan.kind === "question-answer" ? enqueueQuestionAnswer : enqueueParkedAnswer)(planned.plan, { url: URL12 });
      assert.equal(sent.ok, true, JSON.stringify(sent));
      return { jobId: sent.jobIds[0], queue: sent.queue };
    },
    plan: (sent) => planAnswerWithdraw({ url: URL12, now: withdrawNow, ...sent }),
    async done() {
      for (const q of Object.values(queues)) await q.close().catch(() => {});
      redis.disconnect();
    },
  };
}

/** A pending approval on the issue, with a deadline, published as the worker's park does. */
async function pending(s, over = {}) {
  const store = makeApprovalStore({ redis: s.redis, now: withdrawNow });
  const request = { requestId: WITHDRAW_REQ, runId: s.jobId, ...WITHDRAW_ITEM, action: "budget-raise", toolCallId: "call-1", configDigest: "digest", sessionKey: "session", host: "worker", hostQueue: "pi-jobs@worker", createdAt: WITHDRAW_T0, expiresAt: WITHDRAW_T0 + 3 * 86_400_000, resumeJob: { kind: "github", repo: WITHDRAW_ITEM.repo, target: WITHDRAW_ITEM.target, flow: "fix", ...WITHDRAW_GATES, resume: true }, summary: "Raise the limit to finish 14 flaky tests?", ...over };
  assert.equal((await store.publish(request)).ok, true);
  // What the pickup does with a reply, the worker's own code: it decides, then claims.
  const runtime = makeApprovalRuntime({ store, checkPolicy: () => ({ ok: true, digest: "digest" }), now: withdrawNow, host: "worker" });
  const keys = [`run:approval:request:${WITHDRAW_REQ}`, approvalTargetKey(WITHDRAW_ITEM)];
  const held = async () => ({ raw: await Promise.all(keys.map((k) => s.redis.get(k))), due: await Promise.all([APPROVAL_DUE_KEY, approvalDueKey("worker")].map((k) => s.redis.zscore(k, WITHDRAW_REQ))), ttl: await s.redis.pttl(keys[0]) });
  return { store, runtime, held, pickup: async ({ jobId, queue }) => runtime.before({ ...(await s.queues[queue].getJob(jobId)).data, id: jobId }) };
}

const approvalScene = async () => {
  const s = await answerScene({ reason: "awaiting-approval", approval: { requestId: WITHDRAW_REQ, action: "budget-raise" }, run: WITHDRAW_GATES });
  return { s, a: await pending(s) };
};

test("a withdrawn approval approved nothing: the request, its deadline and its item are as they were, and it is decided again, the other way", live, async () => {
  const { s, a } = await approvalScene();
  try {
    const before = await a.held();
    const sent = await s.send(await s.answer({ text: "/approve" }));
    assert.equal(sent.queue, "pi-jobs@worker", "the approval's own host takes it");
    assert.deepEqual(await a.held(), before, "a queued approval has decided nothing yet");
    // While it waits a second answer is refused, so Withdraw is the one way to change it.
    assert.match((await s.answer({ text: "/decline" })).refusal, /is being answered/);
    const planned = await s.plan(sent);
    assert.deepEqual([planned.plan.what, planned.plan.said.decision, planned.plan.by, planned.plan.target, planned.plan.waits, planned.plan.drafted], ["approval", "approved", "alice", "org/repo#7", true, null], JSON.stringify(planned));
    const got = await withdrawAnswer(planned.plan, { url: URL12, now: withdrawNow });
    assert.equal(got.ok, true, JSON.stringify(got));
    assert.equal(await s.queues["pi-jobs@worker"].getJob(sent.jobId), undefined, "its job is gone");
    assert.deepEqual(await a.held(), before, "the stored request is byte for byte what it was, deadline and expiry indexes included");
    assert.equal((await a.store.read(WITHDRAW_REQ)).request.decision, undefined, "no decision was ever written");
    // Again at once, within the ten minutes in which the queue takes a second answer on one issue for a duplicate.
    const again = await s.send(await s.answer({ text: "/decline too much" }));
    const taken = await a.pickup(again);
    assert.deepEqual([taken.ok, taken.decision.decision, taken.decision.text, "budgetCapUsd" in taken], [true, "declined", "too much", false], "the second answer is the one the worker takes, and no raise is granted");
  } finally {
    await s.done();
  }
});

test("a decline, a question back and a named choice are taken back the same way, each deciding nothing", live, async () => {
  for (const [over, said] of [
    [{ text: "/decline not now" }, { decision: "declined", label: null, words: "not now" }],
    [{ text: "/decline" }, { decision: "declined", label: null, words: null }],
    [{ text: "Why 14?" }, { decision: "question", label: null, words: "Why 14?" }],
    [{ choice: "ship" }, { decision: "question", label: "Ship what works", words: null }],
  ]) {
    const s = await answerScene({ reason: "awaiting-approval", approval: { requestId: WITHDRAW_REQ, action: "budget-raise" }, run: WITHDRAW_GATES });
    const a = await pending(s, { request: { choices: [{ key: "ship", label: "Ship what works" }] } });
    try {
      const before = await a.held();
      const planned = await s.plan(await s.send(await s.answer(over)));
      assert.deepEqual(planned.plan.said, { ...said, action: "budget-raise" });
      assert.equal((await withdrawAnswer(planned.plan, { url: URL12, now: withdrawNow })).ok, true);
      assert.deepEqual(await a.held(), before);
      assert.ok((await s.answer({ text: "/approve" })).plan, "and it can be approved after all");
    } finally {
      await s.done();
    }
  }
});

test("a request whose run has left the run history: no answer goes from here, and a person ends it, judged again at the Confirm (issue #1309)", live, async () => {
  const { s, a } = await approvalScene();
  try {
    const file = join(s.logsDir, `${sanitizeJobId(s.jobId)}.json`);
    const record = readFileSync(file, "utf8");
    const end = () => planApprovalEnd({ url: URL12, requestId: WITHDRAW_REQ, triggersPath: s.triggersPath, logsDir: s.logsDir, now: withdrawNow });
    // As the worker parked it: the digest of the trigger as its file holds it, by the worker's own check, so the request still follows it.
    const resumeJob = (await s.queues["pi-jobs"].getJob(s.jobId)).data;
    const { ok, digest } = await approvalPolicyOf(makeCheckApprovalPolicy({ triggersPath: s.triggersPath, parseTriggers, fs: nodeFs }))(resumeJob);
    assert.equal(ok, true);
    const key = `run:approval:request:${WITHDRAW_REQ}`;
    await s.redis.set(key, JSON.stringify({ ...JSON.parse(await s.redis.get(key)), configDigest: digest, resumeJob }));
    assert.match((await end()).refusal, /still follows its trigger/, "while its run is there it is approved or declined");
    rmSync(file);
    assert.match((await s.answer({ text: "/approve" })).refusal, /no run record for/);
    // Minutes old, its run's record may still be on its way: not gone, so it is not ended.
    const askedAt = (age) => s.redis.get(key).then((raw) => s.redis.set(key, JSON.stringify({ ...JSON.parse(raw), createdAt: withdrawNow() - age })));
    await askedAt(RUN_GONE_AFTER_MS - 1);
    assert.match((await end()).refusal, /still follows its trigger/);
    await askedAt(RUN_GONE_AFTER_MS);
    // And a record that is there and cannot be read is not gone either.
    writeFileSync(file, "{");
    assert.match((await end()).refusal, /still follows its trigger/);
    rmSync(file);
    const planned = await end();
    assert.ok(planned.plan, JSON.stringify(planned));
    assert.equal(planned.plan.runGone, true);
    // Its history unread by the Confirm: nothing is ended on a guess.
    writeFileSync(file, "{");
    assert.match((await endApproval(planned.plan, { url: URL12, by: "alice", triggersPath: s.triggersPath, logsDir: s.logsDir, now: withdrawNow })).invalid, /still follows its trigger/);
    // Back by the Confirm, its record answers as any other, so nothing is ended.
    writeFileSync(file, record);
    assert.match((await endApproval(planned.plan, { url: URL12, by: "alice", triggersPath: s.triggersPath, logsDir: s.logsDir, now: withdrawNow })).invalid, /still follows its trigger/);
    assert.equal((await a.store.read(WITHDRAW_REQ)).request.state, "pending");
    rmSync(file);
    const ended = await endApproval(planned.plan, { url: URL12, by: "alice", triggersPath: s.triggersPath, logsDir: s.logsDir, now: withdrawNow });
    assert.equal(ended.ok, true, JSON.stringify(ended));
    const after = (await a.store.read(WITHDRAW_REQ)).request;
    assert.deepEqual([after.state, after.decision.decision, after.decision.actor.kind], ["finished", "declined", "system"], "nothing was approved");
    assert.equal((await a.store.find(WITHDRAW_ITEM)).request, null, "and its item is free");
  } finally {
    await s.done();
  }
});

test("a withdrawn approval still expires at its own deadline", live, async () => {
  const { s, a } = await approvalScene();
  try {
    assert.equal((await withdrawAnswer((await s.plan(await s.send(await s.answer({ text: "/approve" })))).plan, { url: URL12, now: withdrawNow })).ok, true);
    const late = makeApprovalStore({ redis: s.redis, now: () => WITHDRAW_T0 + 3 * 86_400_000 });
    assert.deepEqual((await late.due(10, "worker")).requestIds, [WITHDRAW_REQ]);
    const expired = await late.expire(WITHDRAW_REQ);
    assert.deepEqual([expired.request.state, expired.request.decision.decision, expired.request.decision.actor.kind], ["decided", "declined", "system"]);
    assert.ok(a);
  } finally {
    await s.done();
  }
});

test("the worker starts the job while the person presses Withdraw: the worker's take wins, nothing is changed, and the person reads that pi has it", live, async () => {
  const { s, a } = await approvalScene();
  const { Worker } = await import("bullmq");
  let worker = null;
  let release = () => {};
  try {
    const sent = await s.send(await s.answer({ text: "/approve" }));
    const { plan } = await s.plan(sent);
    assert.deepEqual(plan.said, { decision: "approved", label: null, words: null, action: "budget-raise", raiseUsd: 3.5 }, "previewed while it still waited");
    // The worker's side: it holds the job, has decided, and runs on until the test lets go.
    const running = new Promise((resolve) => { release = resolve; });
    worker = new Worker(sent.queue, async (job) => { await a.runtime.before({ ...job.data, id: job.id }); await running; }, { connection: parseConnection(URL12) });
    await until(async () => (await a.store.read(WITHDRAW_REQ)).request.state === "claimed");
    assert.deepEqual(await withdrawAnswer(plan, { url: URL12, now: withdrawNow }), { invalid: ANSWER_WITHDRAW_REFUSALS.taken });
    const after = await s.plan(sent);
    assert.deepEqual(after, { refusal: ANSWER_WITHDRAW_REFUSALS.taken, status: 409, why: "taken", answer: { what: "approval", by: "alice", target: "org/repo#7", at: (await s.queues[sent.queue].getJob(sent.jobId)).timestamp, said: plan.said } }, "and no preview of it is offered any more, only whose answer pi has and what it said");
    assert.equal(await (await s.queues[sent.queue].getJob(sent.jobId)).getState(), "active", "its run goes on");
    assert.equal((await a.store.read(WITHDRAW_REQ)).request.decision.decision, "approved", "with the decision it took");
    release();
    await until(async () => (await (await s.queues[sent.queue].getJob(sent.jobId)).getState()) === "completed");
    assert.deepEqual(await withdrawAnswer(plan, { url: URL12, now: withdrawNow }), { invalid: ANSWER_WITHDRAW_REFUSALS.taken }, "nor after it ended");
  } finally {
    release();
    await worker?.close();
    await s.done();
  }
});

test("a pickup that decided the approval and put the job back in line: the queue shows it waiting with no attempt made, and Withdraw refuses all the same", live, async () => {
  const { s, a } = await approvalScene();
  try {
    const sent = await s.send(await s.answer({ text: "/approve" }));
    const { plan } = await s.plan(sent);
    // A pickup decides and claims before every later gate; one of those may hold the job (a machine that cannot serve it)
    // and return it to the queue, with no attempt counted.
    assert.equal((await a.pickup(sent)).ok, true);
    const job = await s.queues[sent.queue].getJob(sent.jobId);
    assert.deepEqual([await job.getState(), job.attemptsMade], ["waiting", 0], "by the queue alone it never started");
    const before = await a.held();
    assert.equal((await s.plan(sent)).refusal, ANSWER_WITHDRAW_REFUSALS.taken);
    assert.deepEqual(await withdrawAnswer(plan, { url: URL12, now: withdrawNow }), { invalid: ANSWER_WITHDRAW_REFUSALS.taken }, "nor by a preview made before it was taken");
    assert.ok(await s.queues[sent.queue].getJob(sent.jobId), "its job stays: only Cancel ends it, and the request with it");
    assert.deepEqual(await a.held(), before);
  } finally {
    await s.done();
  }
});

test("an answer that decided nothing is never said to be pi's: the deadline passed first, another answer was first, its job was refused, or another person took it back already", live, async () => {
  // The deadline: its answer is picked up after the sweep declined the request.
  {
    const { s, a } = await approvalScene();
    try {
      const sent = await s.send(await s.answer({ text: "/approve" }));
      const { plan } = await s.plan(sent);
      const late = makeApprovalStore({ redis: s.redis, now: () => WITHDRAW_T0 + 3 * 86_400_000 });
      assert.equal((await late.expire(WITHDRAW_REQ)).ok, true);
      const got = await s.plan(sent);
      assert.deepEqual([got.why, got.refusal, got.answer.by], ["late", ANSWER_WITHDRAW_REFUSALS.late, "alice"]);
      assert.deepEqual(await withdrawAnswer(plan, { url: URL12, now: withdrawNow }), { invalid: ANSWER_WITHDRAW_REFUSALS.late }, "nor through a preview made before");
      assert.ok(a);
    } finally {
      await s.done();
    }
  }
  // A decline on the forge, taken before it: its own job decided, not this one.
  {
    const { s, a } = await approvalScene();
    try {
      const sent = await s.send(await s.answer({ text: "/approve" }));
      const { plan } = await s.plan(sent);
      assert.equal((await a.store.decide({ requestId: WITHDRAW_REQ, decisionId: "gh-forge-decline", decision: "declined", actor: { kind: "forge", id: "9" } })).ok, true);
      for (const claimed of [false, true]) {
        if (claimed) assert.equal((await a.store.claim({ requestId: WITHDRAW_REQ, jobId: "gh-forge-decline" })).ok, true);
        assert.equal((await s.plan(sent)).why, "first");
        assert.deepEqual(await withdrawAnswer(plan, { url: URL12, now: withdrawNow }), { invalid: ANSWER_WITHDRAW_REFUSALS.first });
      }
      assert.equal((await a.store.cancel({ requestId: WITHDRAW_REQ, jobId: "gh-forge-decline" })).ok, true);
      assert.equal((await s.plan(sent)).why, "first", "also once that one is done");
    } finally {
      await s.done();
    }
  }
  // A council's decision (issue #1240), which a later release writes: first too, and no reader here calls it a person's or lost.
  {
    const { s } = await approvalScene();
    const fleet = createFleetReader({ valkeyUrl: URL12, logsDir: s.logsDir, triggersPath: s.triggersPath, schedulerStallMax: 2 }, { nowFn: withdrawNow, readOnly: true });
    try {
      const sent = await s.send(await s.answer({ text: "/approve" }));
      const key = `run:approval:request:${WITHDRAW_REQ}`;
      const raw = JSON.parse(await s.redis.get(key));
      await s.redis.set(key, JSON.stringify({ ...raw, state: "decided", decision: { decisionId: "council-1", decision: "approved", actor: { kind: "council", id: "c".repeat(64) }, text: "", at: withdrawNow() } }));
      const got = await s.plan(sent);
      assert.deepEqual([got.why, got.refusal], ["first", ANSWER_WITHDRAW_REFUSALS.first]);
      assert.doesNotMatch(got.refusal, /person/);
      assert.equal((await fleet.parkedAnswerCheck(s.jobId, { approval: true, requestId: WITHDRAW_REQ })).lost, undefined, "its id names no job that could be gone");
      assert.equal((await s.answer({ text: "/decline" })).refusal, APPROVAL_NOT_PENDING, "nor does an answer's refusal say so");
      assert.deepEqual((await fleet.snapshot()).approvalsEnded ?? [], [], "and its task's story says no person ended it");
    } finally {
      await fleet.dispose();
      await s.done();
    }
  }
  // Two people press Withdraw: the second's job is gone, which is all that is known of it.
  {
    const { s } = await approvalScene();
    try {
      const sent = await s.send(await s.answer({ text: "/approve" }));
      const [one, two] = [(await s.plan(sent)).plan, (await s.plan(sent)).plan];
      assert.equal((await withdrawAnswer(one, { url: URL12, now: withdrawNow })).ok, true);
      assert.deepEqual(await withdrawAnswer(two, { url: URL12, now: withdrawNow }), { invalid: ANSWER_WITHDRAW_REFUSALS.gone });
    } finally {
      await s.done();
    }
  }
  // A worker that refused the job without deciding (its host is not the request's): the job ended, and the request still asks.
  {
    const { s } = await approvalScene();
    const { Worker } = await import("bullmq");
    let worker = null;
    try {
      const sent = await s.send(await s.answer({ text: "/approve" }));
      const { plan } = await s.plan(sent);
      worker = new Worker(sent.queue, async () => ({ outcome: "policy" }), { connection: parseConnection(URL12) });
      await until(async () => (await (await s.queues[sent.queue].getJob(sent.jobId)).getState()) === "completed");
      assert.equal((await s.plan(sent)).why, "gone");
      assert.deepEqual(await withdrawAnswer(plan, { url: URL12, now: withdrawNow }), { invalid: ANSWER_WITHDRAW_REFUSALS.gone });
    } finally {
      await worker?.close();
      await s.done();
    }
  }
});

/** A question pi asked in a saved conversation, as its park records it. */
async function asked(s, over = {}) {
  const store = makeQuestionStore({ redis: s.redis, now: withdrawNow });
  const got = await store.publish({ ...WITHDRAW_ITEM, flow: "fix", key: "limit", cue: "decision", options: "free-text", mode: "resume", runId: s.jobId, at: WITHDRAW_T0, text: "Per key or per account?", triggerIndex: 0, configDigest: "d".repeat(64), host: "worker", sessionKey: "session", queue: "pi-jobs", ...over });
  assert.equal(got.ok, true, JSON.stringify(got));
  writeFileSync(join(s.logsDir, `${sanitizeJobId(s.jobId)}.json`), JSON.stringify({ jobId: s.jobId, kind: "github", target: "org/repo#7", outcome: "completed", reason: "awaiting-input", question: { id: got.record.id, generation: got.record.generation, role: "ask", mode: "resume", cue: "decision" }, endedAt: new Date(WITHDRAW_T0).toISOString() }));
  return { store, id: got.record.id };
}

/** Every key of a question and of held replies, with its value and time to live, so "unchanged" means all of it. */
async function kept(redis, patterns) {
  const keys = (await Promise.all(patterns.map((p) => redis.keys(p)))).flat().sort();
  return Promise.all(keys.map(async (k) => [k, await redis.dump(k).then((v) => v?.toString("latin1")), (await redis.pexpiretime?.(k)) ?? null]));
}

test("a withdrawn answer leaves the question open with its deadline, and a reply held for another run where it is; it is answered again at once", live, async () => {
  const s = await answerScene({ reason: "awaiting-input", run: { awaitInput: true } });
  try {
    const q = await asked(s);
    const heldRun = "gh-other";
    assert.equal((await registerAwaitLive({ redis: s.redis, runId: heldRun, targetKey: awaitTargetKeyOf({ ...WITHDRAW_ITEM, target: { type: "issue", number: 8 } }), host: "worker", now: withdrawNow })).error, undefined);
    const reply = await holdReply({ redis: s.redis, runId: heldRun, entry: { id: "c".repeat(32), at: withdrawNow(), route: "dedup", fallback: { kind: "github", fields: { repo: WITHDRAW_ITEM.repo } } }, now: withdrawNow });
    assert.equal(reply.error, undefined, JSON.stringify(reply));
    const before = await kept(s.redis, ["*question*", "run:held:*"]);
    assert.ok(before.length >= 3, `the question's and the held reply's keys are there: ${before.map(([k]) => k)}`);
    const answer = await s.answer({ text: "Per account" });
    // Issue #1568: what it settles, for the project to keep, and the same question named again by the withdraw.
    assert.deepEqual([answer.settles.item, answer.settles.entries.map((e) => [e.id, e.answer])], ["github:org/repo#7", [[`${q.id.slice(0, 16)}-1`, "Per account"]]]);
    assert.equal(answer.settles.run, (await q.store.read(q.id)).record.askedRunId, "and the run that asked, for a standing answer made of it");
    const sent = await s.send(answer);
    const planned = await s.plan(sent);
    assert.deepEqual([planned.plan.what, planned.plan.said, planned.plan.waits], ["answer", { decision: null, label: null, words: "Per account" }, true], JSON.stringify(planned));
    assert.deepEqual(planned.plan.settles, { kind: "github", repo: "org/repo", id: q.id, generation: 1 });
    assert.equal((await withdrawAnswer(planned.plan, { url: URL12, now: withdrawNow })).ok, true);
    assert.deepEqual(await kept(s.redis, ["*question*", "run:held:*"]), before);
    const record = (await q.store.read(q.id)).record;
    assert.deepEqual([record.state, record.answer, record.askCount], ["open", undefined, 1]);
    assert.ok(record.expiresAt > WITHDRAW_T0, "with the day it would expire");
    const again = await s.send(await s.answer({ text: "Per API key" }));
    assert.equal((await s.queues[again.queue].getJob(again.jobId)).data.trigger.comment.body, "Per API key");
    // Whether it asks again is its own record's to say, never another question's on the same issue.
    assert.equal((await q.store.publish({ ...WITHDRAW_ITEM, flow: "review", key: "other", cue: "input", options: "free-text", mode: "resume", runId: "gh-forked", at: withdrawNow(), host: "worker", sessionKey: "another" })).ok, true);
    assert.equal((await s.plan(again)).plan.waits, true);
    assert.equal((await q.store.withdraw({ id: q.id, cause: "operator", by: "a".repeat(64), generation: 1 })).ok, true);
    assert.equal((await s.plan(again)).plan.waits, false);
  } finally {
    await s.done();
  }
});

test("issue #1436: cancelling an answer to a question another flow asked names that question and ends it, from the console, the panel and pi-dispatch cancel, and no other on the item", live, async () => {
  const { runCancel } = await import("../../worker/src/cancel-cli.mjs");
  const { sessionKeyFor } = await import("@edgehero/pi-dispatch/session-key");
  const { ACTIONS } = await import("../src/console/actions.mjs");
  const ctx = { a: { paths: { valkeyUrl: URL12 }, rm: { planCancelQueued }, fleet: null } };
  const doors = {
    console: async (sent, plan) => (await cancelQueuedJob({ url: URL12, jobId: sent.jobId, expect: { queue: plan.queue, attemptsMade: 0, stalledCounter: 0 } })).question,
    panel: async (sent, plan, s) => {
      await s.redis.hset(`wait:job:${sent.jobId}`, "since", String(withdrawNow()));
      await s.redis.sadd("wait:held", sent.jobId);
      return (await cancelHeldJob({ url: URL12, jobId: sent.jobId })).question;
    },
    "pi-dispatch cancel": async (sent) => {
      const out = [];
      assert.equal(await runCancel(sent.jobId, URL12, { write: (c) => out.push(c), errWrite: (c) => out.push(c), refusalFn: async () => null, readLiveHostsFn: async () => ({ hosts: [] }) }), 0, out.join(""));
      return out.join("").includes("the question it answers ended with it") ? "ended" : undefined;
    },
  };
  for (const [door, cancel] of Object.entries(doors)) {
    // Asked by `triage`, answered through a comment trigger that runs `fix`, which asked one of its own on the issue before.
    const s = await answerScene({ reason: "awaiting-input", run: { awaitInput: true } });
    try {
      const session = sessionKeyFor(WITHDRAW_ITEM);
      const own = makeQuestionStore({ redis: s.redis, now: () => WITHDRAW_T0 - 60_000 });
      const other = await own.publish({ ...WITHDRAW_ITEM, flow: "fix", key: "which", cue: "input", options: "free-text", mode: "resume", runId: "gh-older", at: WITHDRAW_T0 - 60_000, host: "worker", sessionKey: session });
      assert.equal(other.ok, true, JSON.stringify(other));
      const q = await asked(s, { flow: "triage", sessionKey: session });
      const state = async (id) => (await q.store.read(id)).record.state;
      const sent = await s.send(await s.answer({ text: "Per account" }));
      const job = await s.queues[sent.queue].getJob(sent.jobId);
      assert.deepEqual([job.data.flow, job.data.console], ["fix", { by: "alice", question: { id: q.id, generation: 1 } }], door);
      const { plan } = await planCancelQueued({ url: URL12, jobId: sent.jobId, queue: sent.queue });
      assert.deepEqual([plan.question, plan.questionAsked], ["endsOpen", { flow: "triage", runId: s.jobId }], door);
      const preview = await ACTIONS.find((a) => a.name === "cancel-queued").preview({ jobId: sent.jobId, queue: sent.queue }, ctx);
      assert.equal(preview.summary.at(-1), `The question triage asked in ${s.jobId} ends with it, and nobody is asked again. To answer it again instead, withdraw the answer on its task's page.`);
      assert.equal(await cancel(sent, plan, s), "ended", door);
      assert.deepEqual([await state(q.id), await state(other.record.id)], ["withdrawn", "open"], door);
    } finally {
      await s.done();
    }
  }
});

test("issue #1470: an answer in line stays this question's when a run asks it again in the same words: it is taken back, cancelled and withdrawn as before, and no longer once the words changed", live, async () => {
  const s = await answerScene({ reason: "awaiting-input", run: { awaitInput: true } });
  try {
    const digest = questionConfigDigest({ type: "comment", kind: "github", flow: "review", mode: "fresh" });
    const over = { flow: "review", mode: "fresh", options: "approve-decline", configDigest: digest, continueJob: { kind: "github", repo: WITHDRAW_ITEM.repo, target: { type: "issue", ...ISSUE }, flow: "review", awaitInput: true, trigger: { deliveryId: "orig", sender: { id: 5 }, matched: { index: 0, type: "comment" } } } };
    const q = await asked(s, over);
    const sent = await s.send(await planQuestionAnswer({ url: URL12, id: q.id, generation: 1, decision: "approve", by: "alice", now: withdrawNow }));
    const again = async (text) => {
      const { ok, record } = await q.store.read(q.id);
      assert.equal(ok, true);
      return q.store.publish({ ...WITHDRAW_ITEM, key: record.key, cue: record.cue, ...over, text: text ?? record.text, runId: `gh-again-${record.generation}`, at: WITHDRAW_T0 - 10_000 + record.generation });
    };
    assert.equal((await again()).record?.generation, 2);
    assert.ok((await s.plan(sent)).plan, "the same question, asked by a later run");
    assert.equal((await planCancelQueued({ url: URL12, ...sent })).plan.question, "endsOpen");
    assert.ok((await planQuestionWithdraw({ url: URL12, id: q.id, generation: 1, logsDir: s.logsDir, now: withdrawNow })).plan);
    assert.equal((await again("Another question?")).record?.generation, 3);
    assert.equal((await s.plan(sent)).plan, undefined);
    assert.equal((await planCancelQueued({ url: URL12, ...sent })).plan.question ?? null, null);
    assert.match((await planQuestionWithdraw({ url: URL12, id: q.id, generation: 1, logsDir: s.logsDir, now: withdrawNow })).refusal, /asked again since/);
  } finally {
    await s.done();
  }
});

test("an answer to a question asked without a saved conversation is taken back until the worker binds it, and never after", live, async () => {
  const s = await answerScene({ reason: "awaiting-input", run: { awaitInput: true } });
  try {
    const digest = questionConfigDigest({ type: "comment", kind: "github", flow: "review", mode: "fresh" });
    const q = await asked(s, { flow: "review", mode: "fresh", options: "approve-decline", configDigest: digest, continueJob: { kind: "github", repo: WITHDRAW_ITEM.repo, target: { type: "issue", ...ISSUE }, flow: "review", awaitInput: true, trigger: { deliveryId: "orig", sender: { id: 5 }, matched: { index: 0, type: "comment" } } } });
    const ask = (decision) => planQuestionAnswer({ url: URL12, id: q.id, generation: 1, decision, by: "alice", now: withdrawNow });
    const before = await kept(s.redis, ["*question*"]);
    const first = await s.plan(await s.send(await ask("approve")));
    assert.deepEqual([first.plan.what, first.plan.questionId, first.plan.generation], ["question", q.id, 1], JSON.stringify(first));
    assert.equal((await withdrawAnswer(first.plan, { url: URL12, now: withdrawNow })).ok, true);
    assert.deepEqual(await kept(s.redis, ["*question*"]), before, "nothing was bound, and it is open with its deadline");
    const sent = await s.send(await ask("decline"));
    const second = await s.plan(sent);
    const queued = [];
    const runtime = makeQuestionRuntime({ store: q.store, now: withdrawNow, checkPolicy: () => ({ ok: true }), enqueueContinuation: async (record) => { queued.push(record.id); return { jobId: "gh-question" }; } });
    const job = await s.queues[sent.queue].getJob(sent.jobId);
    assert.ok((await runtime.before({ ...job.data, id: sent.jobId })).answered, "the worker binds it");
    assert.deepEqual(await withdrawAnswer(second.plan, { url: URL12, now: withdrawNow }), { invalid: ANSWER_WITHDRAW_REFUSALS.taken });
    assert.deepEqual(queued, [q.id], "its new run is in line");
  } finally {
    await s.done();
  }
});

test("an answer to a question asked without a conversation that a worker binds in the moment its job is removed stands, and says its new run is in line", live, async () => {
  const s = await answerScene({ reason: "awaiting-input", run: { awaitInput: true } });
  try {
    const digest = questionConfigDigest({ type: "comment", kind: "github", flow: "review", mode: "fresh" });
    const q = await asked(s, { flow: "review", mode: "fresh", options: "choice", choices: [{ key: "fix", label: "Fix it now" }, { key: "skip", label: "Leave it" }], configDigest: digest, continueJob: { kind: "github", repo: WITHDRAW_ITEM.repo, target: { type: "issue", ...ISSUE }, flow: "review", awaitInput: true, trigger: { deliveryId: "orig", sender: { id: 5 }, matched: { index: 0, type: "comment" } } } });
    const planned = await planQuestionAnswer({ url: URL12, id: q.id, generation: 1, decision: "choice", choice: "fix", by: "alice", now: withdrawNow });
    assert.equal(planned.ask, "Per key or per account?", "what it answers, beside the plan");
    const sent = await s.send(planned);
    const { plan } = await s.plan(sent);
    assert.deepEqual(plan.said, { decision: null, label: "Fix it now", words: null });
    const queued = [];
    const runtime = makeQuestionRuntime({ store: q.store, now: withdrawNow, checkPolicy: () => ({ ok: true }), enqueueContinuation: async (record) => { queued.push(record.id); return { jobId: "gh-question" }; } });
    const job = await s.queues[sent.queue].getJob(sent.jobId);
    const removeQueuedJobFn = async (args) => { assert.equal(await args.guard(args.job), null); assert.ok((await runtime.before({ ...job.data, id: sent.jobId })).answered); return removeQueuedJob({ ...args, guard: null }); };
    assert.deepEqual(await withdrawAnswer(plan, { url: URL12, now: withdrawNow, removeQueuedJobFn }), { invalid: ANSWER_WITHDRAW_REFUSALS.tornQuestion, partial: true });
    assert.deepEqual(queued, [q.id], "its new run was queued by that pickup");
    // And one another person's answer was first to: bound by its own job, it is theirs.
    assert.equal((await q.store.read(q.id)).record.answer.decisionId, sent.jobId);
    const second = await enqueueQuestionAnswer({ ...planned.plan, job: { ...planned.plan.job, trigger: { ...planned.plan.job.trigger, deliveryId: "console-00000000000000ff" } } }, { url: URL12 });
    assert.equal((await s.plan({ jobId: second.jobIds[0], queue: second.queue })).why, "first");
  } finally {
    await s.done();
  }
});

test("the preview keeps the whole question while the prior answer quote stays on one bounded line", live, async () => {
  const s = await answerScene({ reason: "awaiting-input", run: { awaitInput: true } });
  try {
    await asked(s, { options: "choice", choices: [{ key: "per-key", label: "Per API key" }, { key: "per-account", label: "Per account" }], text: `Per key,\n\n  or per account? ${"x".repeat(200)}` });
    const chosen = await s.answer({ text: undefined, choice: "per-key" });
    assert.deepEqual(chosen.plan.said, { decision: null, label: "Per API key", words: null });
    assert.equal(chosen.ask, `Per key,\n\n  or per account? ${"x".repeat(200)}`, "the preview keeps the final clause and the original line breaks");
    const own = await s.answer({ text: `Per account,\r\nplease. ${"y".repeat(300)}` });
    assert.equal([...own.plan.said.words].length, 140);
    assert.ok(own.plan.said.words.startsWith("Per account, please. yyy"));
    assert.ok(!JSON.stringify(own.plan).includes("or per account?"), "the question's text is in no plan");
  } finally {
    await s.done();
  }
});

test("only an answer given at a console is taken back here: a forge reply, any other job and one that is gone are refused, and nothing is touched", live, async () => {
  const s = await answerScene({ reason: "awaiting-input", run: { awaitInput: true } });
  try {
    const reply = await enqueueForgeJob(s.queues["pi-jobs"], "github", { repo: WITHDRAW_ITEM.repo, target: { type: "issue", ...ISSUE }, flow: "fix", resume: true, parkedReply: true, trigger: { event: "issue_comment", action: "created", deliveryId: "reply-1", sender: { id: 5 }, matched: { index: 0, type: "comment", phrase: "@pi" }, comment: { body: "use main", author_association: "OWNER" } } });
    assert.deepEqual(await s.plan({ jobId: reply.jobId, queue: "pi-jobs" }), { refusal: ANSWER_WITHDRAW_REFUSALS.notAnswer, status: 409 });
    assert.ok(await s.queues["pi-jobs"].getJob(reply.jobId), "the reply still waits");
    assert.deepEqual(await s.plan({ jobId: "gh-nowhere", queue: null }), { refusal: ANSWER_WITHDRAW_REFUSALS.gone, status: 409 });
    assert.equal((await s.plan({ jobId: "no spaces allowed", queue: null })).status, 400);
    for (const plan of [null, { kind: "parked-answer" }, { kind: "answer-withdraw", jobId: "gh-1", what: "anything" }]) assert.deepEqual(await withdrawAnswer(plan, { url: URL12, now: withdrawNow }), { refusal: "not an answer-withdraw plan" });
  } finally {
    await s.done();
  }
});

test("a store that does not answer leaves the answer where it is", live, async () => {
  const { s } = await approvalScene();
  try {
    const sent = await s.send(await s.answer({ text: "/approve" }));
    const { plan } = await s.plan(sent);
    // Every read of the approval fails; the queue answers.
    const redisFn = (url) => { const r = makeRedisClient(url); const get = r.get.bind(r); r.get = (key, ...rest) => (String(key).startsWith("run:approval:") ? Promise.reject(new Error("down")) : get(key, ...rest)); return r; };
    assert.equal((await planAnswerWithdraw({ url: URL12, now: withdrawNow, ...sent, redisFn })).refusal, ANSWER_WITHDRAW_REFUSALS.unread);
    assert.deepEqual(await withdrawAnswer(plan, { url: URL12, now: withdrawNow, redisFn }), { invalid: ANSWER_WITHDRAW_REFUSALS.unread });
    assert.ok(await s.queues[sent.queue].getJob(sent.jobId));
  } finally {
    await s.done();
  }
});

test("a decision the worker writes in the very moment the job is removed is never said to have been taken back", live, async () => {
  const { s, a } = await approvalScene();
  try {
    const sent = await s.send(await s.answer({ text: "/approve" }));
    const { plan } = await s.plan(sent);
    // Between the last look and the removal: a pickup that decided, claimed and put the job back.
    const removeQueuedJobFn = async (args) => { assert.equal(await args.guard(args.job), null, "the last look still reads it as waiting"); assert.equal((await a.pickup(sent)).ok, true); return removeQueuedJob({ ...args, guard: null }); };
    assert.deepEqual(await withdrawAnswer(plan, { url: URL12, now: withdrawNow, removeQueuedJobFn }), { invalid: ANSWER_WITHDRAW_REFUSALS.tornApproval, partial: true });
    assert.deepEqual([(await a.store.read(WITHDRAW_REQ)).request.state, (await a.store.find(WITHDRAW_ITEM)).request], ["finished", null], "and its request ended with the job, so the task can be started again as the sentence says");
  } finally {
    await s.done();
  }
});

test("an approval is judged on the terms pi asked under: its amounts are the asking job's, and once its trigger's moved no decision is planned or offered, as the worker takes none", live, async () => {
  const { s, a } = await approvalScene();
  const fleet = createFleetReader({ valkeyUrl: URL12, logsDir: s.logsDir, triggersPath: s.triggersPath }, { nowFn: withdrawNow });
  try {
    const before = await a.held();
    assert.deepEqual(await fleet.parkedAnswerCheck(s.jobId), { ok: true, limitMicros: 2_000_000, raiseMicros: 3_500_000 });
    const doc = JSON.parse(readFileSync(s.triggersPath, "utf8"));
    const policy = makeCheckApprovalPolicy({ triggersPath: s.triggersPath, parseTriggers });
    const asking = { ...(await s.queues["pi-jobs"].getJob(s.jobId)).data };
    assert.equal(policy(asking).ok, true);
    for (const change of [{ gateBudgetRaiseUsd: 9 }, { maxCostUsd: 1 }, { gateTimeout: 30 }, { gates: ["budget-raise", "deploy:staging"] }]) {
      writeFileSync(s.triggersPath, JSON.stringify({ triggers: [{ ...doc.triggers[0], run: { ...doc.triggers[0].run, ...change } }] }));
      const what = JSON.stringify(change);
      assert.deepEqual(policy(asking), { refused: "approval-policy-changed" }, `${what}: the worker's own answer`);
      for (const text of ["/approve", "/decline", "why?"]) assert.deepEqual(await s.answer({ text }), { refusal: APPROVAL_POLICY_MOVED }, `${what} ${text}`);
      assert.deepEqual(await fleet.parkedAnswerCheck(s.jobId), { refusal: APPROVAL_POLICY_MOVED }, `${what}: and no amount of today's beside it`);
    }
    assert.deepEqual(await a.held(), before, "nothing was sent that would have ended the request");
    writeFileSync(s.triggersPath, JSON.stringify(doc));
    assert.ok((await s.answer({ text: "/approve" })).plan, "put back, it is decided as before");
  } finally {
    await fleet.dispose();
    await s.done();
  }
});

test("an approval whose answer's job is gone waits for a person again: it is listed, its check names the request to end, and ending it frees the task; one whose job exists is none of these", live, async () => {
  const { s, a } = await approvalScene();
  const read = async (fn) => { const fleet = createFleetReader({ valkeyUrl: URL12, logsDir: s.logsDir, triggersPath: s.triggersPath, schedulerStallMax: 2 }, { nowFn: withdrawNow, readOnly: true }); try { return await fn(fleet); } finally { await fleet.dispose(); } };
  const asking = () => read(async (fleet) => (await fleet.snapshot()).parked.filter((p) => p.jobId === s.jobId).length);
  const plan = () => planApprovalEnd({ url: URL12, requestId: WITHDRAW_REQ, triggersPath: s.triggersPath, now: withdrawNow });
  // The run that could do the work again: refused while the request stands, whatever became of its answer.
  const again = () => a.runtime.before({ id: "gh-again", ...WITHDRAW_ITEM, flow: "fix", resume: true, ...WITHDRAW_GATES, trigger: { matched: { index: 0, type: "label", label: "pi" } } });
  try {
    assert.equal(await asking(), 1);
    const sent = await s.send(await s.answer({ text: "/approve" }));
    assert.equal((await a.pickup(sent)).ok, true);
    // Taken, and its job still there: it carries the answer out, so nobody ends it and no check names it.
    assert.match((await plan()).refusal, /a decision on this request is being carried out; nothing was changed/);
    const during = await read((fleet) => fleet.parkedAnswerCheck(s.jobId, { approval: true, requestId: WITHDRAW_REQ }));
    assert.deepEqual([during.refusal, during.ends, during.lost], [APPROVAL_NOT_PENDING, undefined, undefined]);
    assert.deepEqual(await s.answer({ text: "/approve" }), { refusal: APPROVAL_NOT_PENDING });
    assert.deepEqual(await endApproval({ kind: "approval-end", requestId: WITHDRAW_REQ }, { url: URL12, by: "alice", triggersPath: s.triggersPath, now: withdrawNow }), { invalid: (await plan()).refusal });
    // What a cancel leaves when Valkey stops answering after the removal: no job, and a request only that job could finish.
    await (await s.queues[sent.queue].getJob(sent.jobId)).remove();
    assert.equal((await a.store.read(WITHDRAW_REQ)).request.state, "claimed");
    assert.deepEqual(await again(), { refused: "approval-pending" });
    writeRecord(s.logsDir, { jobId: "gh-again", kind: "github", target: "org/repo#7", outcome: "policy", reason: "approval-pending", endedAt: new Date(withdrawNow() - 60_000).toISOString() });
    assert.equal(await asking(), 1, "a person is waited on, whatever was refused over it since");
    assert.deepEqual(await read((fleet) => fleet.parkedAnswerCheck(s.jobId, { approval: true, requestId: WITHDRAW_REQ })), { refusal: APPROVAL_JOB_GONE, ends: WITHDRAW_REQ, lost: true });
    assert.deepEqual(await s.answer({ text: "/approve" }), { refusal: APPROVAL_JOB_GONE }, "an answer is told why, here and in the panel");
    const got = await plan();
    assert.deepEqual(got.plan, { kind: "approval-end", requestId: WITHDRAW_REQ, jobId: s.jobId, forge: "github", target: "org/repo#7", action: "budget-raise", lost: true });
    assert.deepEqual(await endApproval(got.plan, { url: URL12, by: "alice", triggersPath: s.triggersPath, now: withdrawNow }), { ok: true });
    const ended = (await a.store.read(WITHDRAW_REQ)).request;
    assert.deepEqual([ended.state, ended.decision.decision, ended.endedAt], ["finished", "approved", withdrawNow()]);
    assert.equal(await asking(), 0, "and then no more");
    assert.deepEqual(await read(async (fleet) => (await fleet.snapshot()).approvalsEnded), [{ jobId: s.jobId, kind: "github", target: "org/repo#7", at: withdrawNow(), released: true }], "its task's story");
    assert.equal((await again()).ok, true, "the task can run again");
    assert.match((await plan()).refusal, /has already ended/);
  } finally {
    await s.done();
  }
});

test("the reader a task's page asks says whether an answer can be taken back, whose it is once it cannot, and nothing of a forge reply", live, async () => {
  const { s, a } = await approvalScene();
  let clock = withdrawNow();
  const fleet = createFleetReader({ valkeyUrl: URL12, logsDir: s.logsDir, triggersPath: s.triggersPath }, { nowFn: () => clock });
  try {
    const sent = await s.send(await s.answer({ text: "/approve" }));
    assert.deepEqual([(await fleet.answerBackCheck(sent.jobId, sent.queue)).plan.said.decision], ["approved"]);
    assert.equal((await a.pickup(sent)).ok, true);
    assert.ok((await fleet.answerBackCheck(sent.jobId, sent.queue)).plan, "kept a moment");
    clock += 4_000;
    const taken = await fleet.answerBackCheck(sent.jobId, sent.queue);
    assert.deepEqual([taken.refusal, taken.why, taken.answer.by, taken.answer.said.raiseUsd, taken.raiseMicros, taken.auditSeq], [ANSWER_WITHDRAW_REFUSALS.taken, "taken", "alice", 3.5, 3_500_000, null]);
    // The row its confirm wrote, once the console names it; kept for the newest answers, and never of anything but a job and a row.
    fleet.answerRecorded(sent.jobId, 45);
    fleet.answerRecorded(sent.jobId, "46");
    fleet.answerRecorded(null, 47);
    assert.equal((await fleet.answerBackCheck(sent.jobId, sent.queue)).auditSeq, 45);
    const reply = await enqueueForgeJob(s.queues["pi-jobs"], "github", { repo: "org/repo", target: { type: "issue", ...ISSUE, number: 9 }, flow: "fix", resume: true, parkedReply: true, trigger: { event: "issue_comment", action: "created", deliveryId: "reply-9", sender: { id: 5 }, matched: { index: 0, type: "comment", phrase: "@pi" }, comment: { body: "use main", author_association: "OWNER" } } });
    assert.deepEqual(await fleet.answerBackCheck(reply.jobId), { forge: true });
  } finally {
    await fleet.dispose();
    await s.done();
  }
});

test("a draft whose answer is taken back counts as dropped and no longer as sent, once, and only that draft", live, async () => {
  const v = await freshValkey();
  try {
    const store = makeAnswerDraftStore({ redis: v.redis, now: withdrawNow });
    const sources = [{ kind: "repository", id: "b".repeat(64), name: "docs/A.md", revision: "a".repeat(40), url: "https://github.com/org/repo/blob/main/docs/A.md" }];
    const digest = answerConfigDigest({ question: "Which?", draft: "This one.", sources });
    const meta = { v: 1, runId: "gh-q", ruleId: "docs", draftRunId: "gh-d", status: "pending", at: WITHDRAW_T0, draftExists: false, sources: [], category: "convention", confidence: 0.9, answerableConfidence: 0.9 };
    assert.equal(await store.capture({ runId: "gh-q" }, meta), true);
    assert.equal(await store.saveDraft("gh-q", { question: "Which?", draft: "This one.", sources, digest }), true, "the draft is kept");
    assert.equal(await store.takeBack("gh-q", { draftRunId: "gh-d", draftDigest: digest }), false, "one not sent is not taken back");
    assert.equal(await store.markSent("gh-q", { by: "alice", draftRunId: "gh-d", draftDigest: digest, disposition: "as-drafted" }), true);
    assert.equal(await store.takeBack("gh-q", { draftRunId: "gh-other", draftDigest: digest }), false);
    assert.equal(await store.takeBack("gh-q", { draftRunId: "gh-d", draftDigest: digest }), true);
    const row = await store.readMeta("gh-q");
    assert.deepEqual([row.status, row.draftExists, row.by, row.sentAt, row.disposition], ["dropped", false, undefined, undefined, undefined]);
    assert.equal(await store.takeBack("gh-q", { draftRunId: "gh-d", draftDigest: digest }), false);
  } finally {
    await v.done();
  }
});

test("planRerun refuses a run that still goes on, by the queue or by its progress where the queue could not be read, and says what it could not read (issue #1360)", async () => {
  const ENDED = NOW_1360 - 5 * 60_000;
  const record = { jobId: "local-goes", kind: "local", outcome: "failed", reason: "exit-1", startedAt: new Date(ENDED - 60_000).toISOString(), endedAt: new Date(ENDED).toISOString() };
  const snapshot = (over) => JSON.stringify({ ...makeProgress({ jobId: "local-goes", now: () => ENDED + 60_000 }).snapshot(), ...over });
  const plan = async ({ id: jobId = "local-goes", over = {}, states, progress = null, rowUnread = false }) => {
    const logsDir = tempDir("pd-1360-goes-on-");
    writeRecord(logsDir, { ...record, jobId, ...over });
    const read = [];
    const redisFn = () => ({ on() {}, async get(key) { read.push(key); if (rowUnread && key !== "run:progress:local-goes") throw new Error("no answer"); return key === "run:progress:local-goes" ? progress : null; }, hget: async () => null, smembers: async () => [], scan: async () => ["0", []], disconnect() {}, quit() {} });
    const queueFn = (_connection, { name }) => ({ name, getJob: async (id) => (Object.hasOwn(states, id) ? { id, data: { kind: "local", folder: "/srv/site", flow: "tidy", task: "t" }, getState: async () => states[id] } : null), getJobs: async () => [], close: async () => {} });
    const got = await planRerun({ url: "redis://unused", logsDir, jobId, redisFn, queueFn, parseConnectionFn: () => ({}), timeoutMs: 200, localRepoProblemFn: () => null, gitDirtyFn: async () => false, now: () => NOW_1360 });
    return { ...got, asked: read.includes("run:progress:local-goes") };
  };
  const rest = "so nothing new starts from it now: it can be run again or forked once that has ended";
  const recovering = { reason: "recovery-enqueued" };
  const refused = [
    [{ states: { "local-goes": "active" } }, `local-goes is at work again, ${rest}`],
    [{ states: { "local-goes": "delayed" } }, `local-goes is in line again, ${rest}`],
    [{ over: recovering, states: { "local-goes": "failed", "local-goes.r2": "active" } }, `local-goes goes on as local-goes.r2, which is at work, ${rest}`],
    [{ over: recovering, states: { "local-goes": "failed", "local-goes.r1": "waiting" } }, `local-goes goes on as local-goes.r1, which is in line, ${rest}`],
    // Whether its machine lost it was not read: its recovery works all the same, and so does what its record says of the machine.
    [{ over: recovering, states: { "local-goes": "failed", "local-goes.r2": "active" }, rowUnread: true }, `local-goes goes on as local-goes.r2, which is at work, ${rest}`],
    [{ over: { hostWait: "disk-full" }, states: { "local-goes": "failed" }, rowUnread: true }, `local-goes waits for its machine and runs once more by itself, ${rest}, or once you cancel it`],
    // The first recovery failed too, and the second is under the first run's id, not under its own.
    [{ id: "local-goes.r1", over: { ...recovering, recoveryOf: "local-goes" }, states: { "local-goes": "failed", "local-goes.r1": "failed", "local-goes.r2": "waiting" } }, `local-goes.r1 goes on as local-goes.r2, which is in line, ${rest}`],
    [{ states: { "local-goes": "unknown" }, progress: snapshot() }, `a later try of local-goes began and has not said that it ended, ${rest}`],
    [{ over: recovering, states: { "local-goes": "failed", "local-goes.r1": "unknown" }, progress: snapshot() }, `a later try of local-goes began and has not said that it ended, ${rest}`],
  ];
  for (const [world, says] of refused) assert.equal((await plan(world)).refusal, says);
  // Read, and over; or a recovery that ended, with a key a dead worker left behind: the queue's word stands, and the key is not asked.
  for (const world of [{ states: { "local-goes": "failed" }, progress: snapshot() }, { over: recovering, states: { "local-goes": "failed", "local-goes.r1": "failed" }, progress: snapshot() }]) {
    const got = await plan(world);
    assert.deepEqual([got.refusal, got.plan?.kind, got.goesOnUnread, got.asked], [undefined, "local", undefined, false], JSON.stringify(got));
  }
  // Not read, and no later try is known: nothing is refused, and the preview is told so.
  for (const progress of [null, snapshot({ ended: true, outcome: "completed" }), snapshot({ startedAt: ENDED - 30_000 }), "not a snapshot"]) {
    const got = await plan({ states: { "local-goes": "unknown" }, progress });
    assert.deepEqual([got.refusal, got.plan?.kind, got.goesOnUnread], [undefined, "local", true], `${progress}`);
  }
  for (const over of [{}, recovering]) {
    const got = await plan({ over, states: { "local-goes": "failed" }, rowUnread: true });
    assert.deepEqual([got.refusal, got.plan?.kind, got.goesOnUnread], [undefined, "local", true], JSON.stringify(over));
  }
});

test("an answer is planned again at its confirm: what it starts must be what was previewed, its next run's cap and model as well (issue #1360)", async () => {
  const id = "a".repeat(64);
  const plan = (over = {}) => ({ kind: "question-answer", id, generation: 1, forge: "github", queue: "pi-jobs", askedRunId: "gh-asked", target: { type: "issue", number: 7 }, deliveryId: "console-0123456789abcdef", reserve: null,
    job: { repo: "o/r", target: { type: "issue", number: 7 }, questionAnswer: { id, generation: 1 }, replyReceivedAt: 1, trigger: { type: "comment", deliveryId: "console-0123456789abcdef" } }, runFields: { flow: "fix", model: "openai/gpt-x", maxCostUsd: 1.5 }, ...over });
  const added = [];
  const confirm = (fresh) => enqueueQuestionAnswer(plan(), { url: "redis://unused", again: async () => fresh, parseConnectionFn: () => ({}), queueFn: () => { added.push(1); throw new Error("reached the queue"); } }).catch((error) => ({ reached: error.message }));
  for (const runFields of [{ flow: "fix", model: "openai/gpt-x", maxCostUsd: 50 }, { flow: "fix", model: "openai/gpt-y", maxCostUsd: 1.5 }, undefined]) {
    assert.match((await confirm({ plan: plan({ runFields }) })).invalid, /^what this answer starts changed since the preview/, JSON.stringify(runFields));
  }
  assert.match((await confirm({ plan: plan({ job: { ...plan().job, repo: "o/other" } }) })).invalid, /changed since the preview/);
  assert.equal((await confirm({ refusal: "this question was withdrawn" })).invalid, "this question was withdrawn");
  assert.deepEqual(added, [], "none of these reached the queue");
  // The same start under a delivery id and a moment of its own goes on.
  const same = await confirm({ plan: plan({ deliveryId: "console-fedcba9876543210", job: { ...plan().job, replyReceivedAt: 9, trigger: { type: "comment", deliveryId: "console-fedcba9876543210" } } }) });
  assert.equal(same.invalid, undefined, JSON.stringify(same));
  assert.equal(added.length, 1);
});
