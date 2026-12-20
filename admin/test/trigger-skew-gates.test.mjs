import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { approvalConfigDigest, makeParkedApprovalJudge } from "@edgehero/pi-dispatch/pickup-file-gates";
import { mergePolicyDigest } from "@edgehero/pi-dispatch/merge-policy";
import { parseTriggers, TRIGGERS_FILE_VERSION } from "@edgehero/pi-dispatch/triggers";
import { countParkedApprovals, readApprovalDeadlines, readTriggerSkew } from "../src/read-model.mjs";

/**
 * Issue #1141: the trigger skew read asks every check of the worker's pickup that reads the triggers file, in its order:
 * after the question check, the approval check, the one-shot's, the merge permission's and the private endpoints' grant.
 * Each refusal the file causes is a row by the worker's own reason; any other end at a check is no row; a job a check
 * cannot judge makes the read incomplete. Then the count of the parked approvals a change cancels.
 */

const AT = Date.UTC(2026, 10, 29, 12);
const GATES = ["deploy:staging"];
const GATED = { on: { type: "label", any: ["pi:gate"] }, run: { kind: "forgejo", flow: "deploy", resume: true, gates: [...GATES], maxCostUsd: 1 } };
const MERGE = { on: { type: "label", any: ["pi:merge"] }, run: { kind: "github", flow: "land", mayMerge: true } };
const ONCE = { on: { type: "issue", action: ["closed"], number: 42, once: true }, run: { kind: "github", flow: "follow-up" } };
const PRIVATE = { on: { type: "label", any: ["pi:hil"] }, run: { kind: "github", flow: "bench", privateEndpoints: ["dev-board"] } };
// A reply's own trigger is checked too, so a gated rule's replies come from a comment rule with the same policy.
const GATED_COMMENT = { on: { type: "comment", phrase: "@pi" }, run: { kind: "forgejo", flow: "deploy", resume: true, gates: [...GATES], maxCostUsd: 1 } };
const LIVE = [GATED, MERGE, ONCE, PRIVATE, GATED_COMMENT];
const text = (triggers) => JSON.stringify({ version: TRIGGERS_FILE_VERSION, triggers });
const withEntry = (index, change) => LIVE.map((entry, i) => (i === index ? change(structuredClone(entry)) : entry));
const fileFs = (triggers) => ({ readFileSync: () => text(triggers) });
const loaded = (index) => parseTriggers(text(LIVE), "/t")[index];

const gatedJob = (over = {}) => ({ kind: "forgejo", repo: "acme/web", target: { type: "issue", number: 5 }, flow: "deploy", resume: true, awaitInput: true, gates: [...GATES], maxCostUsd: 1, trigger: { event: "issues", action: "labeled", deliveryId: "fj-5", sender: { id: 7 }, matched: { index: 0, type: "label", label: "pi:gate" } }, body: "PRIVATE BODY", ...over });
const mergeJob = () => ({ kind: "github", repo: "acme/web", target: { type: "pull_request", number: 6 }, flow: "land", mayMerge: true, mayMergePolicy: mergePolicyDigest(loaded(1)), trigger: { event: "pull_request", action: "labeled", deliveryId: "pr-6", matched: { index: 1, type: "label", label: "pi:merge" } } });
const onceJob = () => ({ kind: "github", repo: "acme/web", target: { type: "issue", number: 42 }, flow: "follow-up", trigger: { event: "issues", action: "closed", deliveryId: "close-42", matched: { index: 2, type: "issue", action: "closed", once: true } } });
const privateJob = () => ({ kind: "github", repo: "acme/web", target: { type: "issue", number: 8 }, flow: "bench", privateEndpoints: ["dev-board"], trigger: { event: "issues", action: "labeled", deliveryId: "hil-8", matched: { index: 3, type: "label", label: "pi:hil" } } });
const noRequest = { find: async () => ({ ok: true, request: null }), read: async () => ({ ok: true, request: null }) };
const read = (fs, index, jobs, opts = {}) => readTriggerSkew({ index, waiting: { rows: Object.keys(jobs).map((jobId) => ({ queue: "pi-jobs", jobId })) }, triggersPath: "/t", fs, allowedModels: null, approvalStore: noRequest, lookupJob: async (_q, id) => ({ data: jobs[id], timestamp: AT }), ...opts });
const row = (jobId, reason) => ({ jobId, queue: "pi-jobs", reason });

test("a gated trigger's cap edit names its queued jobs by the approval check's reason, and nothing else of them", async () => {
  const changed = await read(fileFs(withEntry(0, (e) => ({ ...e, run: { ...e.run, maxCostUsd: 2 } }))), 0, { "fj-5": gatedJob() });
  assert.deepEqual(changed, { rows: [row("fj-5", "approval-policy-changed")], queued: [{ jobId: "fj-5", queue: "pi-jobs" }], incomplete: false });
  assert.doesNotMatch(JSON.stringify(changed), /PRIVATE|deploy/);
  // A model is not in the approval digest: the job runs.
  assert.deepEqual((await read(fileFs(withEntry(0, (e) => ({ ...e, run: { ...e.run, provider: "openai", model: "gpt-b" } }))), 0, { "fj-5": gatedJob() })).rows, []);
  // No approval store: a job the approval check reads is not judged, and the read says so.
  const unread = await read(fileFs(LIVE), 0, { "fj-5": gatedJob() }, { approvalStore: null });
  assert.deepEqual([unread.rows, unread.incomplete], [[], true]);
  // A resumed job on an item whose pending request it does not name ends at the approval check, for no reason of the file's.
  const pending = { requestId: "r".repeat(64), host: "host-1", sessionDigest: "d".repeat(64), state: "pending", action: GATES[0], configDigest: approvalConfigDigest(loaded(0).run), resumeJob: gatedJob() };
  const held = { find: async () => ({ ok: true, request: pending }), read: async () => ({ ok: true, request: pending }) };
  assert.deepEqual(await read(fileFs(withEntry(0, (e) => ({ ...e, run: { ...e.run, mcp: ["docs"] } }))), 0, { "fj-5": gatedJob() }, { approvalStore: held }), { rows: [], queued: [{ jobId: "fj-5", queue: "pi-jobs" }], incomplete: false });
});

test("any edit of a trigger that may merge names its queued jobs by the merge check's reason, before the skew check's", async () => {
  for (const change of [{ maxCostUsd: 2 }, { flow: "triage" }, { mcp: ["docs"] }, { provider: "openai", model: "gpt-b" }]) {
    assert.deepEqual((await read(fileFs(withEntry(1, (e) => ({ ...e, run: { ...e.run, ...change } }))), 1, { "gh-6": mergeJob() })).rows, [row("gh-6", "merge-policy-changed")], JSON.stringify(change));
  }
  assert.deepEqual((await read(fileFs(LIVE), 1, { "gh-6": mergeJob() })).rows, []);
});

test("a one-shot another job spent and a withdrawn private endpoint are named by their checks' reasons on the file as it stands", async () => {
  const spent = withEntry(2, (e) => ({ ...e, on: { ...e.on, disarmed: { at: "2026-11-29T12:00:00.000Z", jobId: "gh-someone-else" } } }));
  assert.deepEqual((await read(fileFs(spent), 2, { "gh-close-42": onceJob() })).rows, [row("gh-close-42", "once-already-spent")]);
  // Its own earlier attempt spent it: the queue job's id excuses it, as the worker passes it.
  const own = withEntry(2, (e) => ({ ...e, on: { ...e.on, disarmed: { at: "2026-11-29T12:00:00.000Z", jobId: "gh-close-42" } } }));
  assert.deepEqual((await read(fileFs(own), 2, { "gh-close-42": onceJob() })).rows, []);
  const withdrawn = withEntry(3, (e) => ({ ...e, run: { kind: "github", flow: "bench" } }));
  assert.deepEqual((await read(fileFs(withdrawn), 3, { "gh-hil-8": privateJob() })).rows, [row("gh-hil-8", "private-endpoint-withdrawn")]);
  assert.deepEqual((await read(fileFs(LIVE), 3, { "gh-hil-8": privateJob() })).rows, []);
});

/** A trigger's parked runs in the window, as the run records hold them: each names its request. */
const parkedRun = (n, over = {}) => ({ jobId: `fj-park-${n}`, kind: "forgejo", outcome: "completed", reason: "awaiting-approval", triggerIndex: 0, triggerType: "label", approval: { requestId: String(n).padStart(64, "0"), action: GATES[0] }, ...over });
const parked = (n, over = {}) => ({ requestId: String(n).padStart(64, "0"), state: "pending", host: "host-1", action: GATES[0], configDigest: approvalConfigDigest(loaded(0).run), resumeJob: gatedJob({ target: { type: "issue", number: n } }), ...over });
const storeOf = (requests) => ({ read: async (id) => (requests[id] instanceof Error ? { error: "ECONNRESET" } : requests[id] === "invalid" ? { refused: "state-invalid" } : { ok: true, request: requests[id] ?? null }) });
const byId = (...requests) => Object.fromEntries(requests.map((r) => [r.requestId, r]));

test("the parked approvals a change cancels are counted by the worker's own check: whole off the deadline index, a floor off the parked runs, never none for a failed read", async () => {
  const judge = makeParkedApprovalJudge({ triggersPath: "/t", liveFs: fileFs(LIVE), proposedFs: fileFs(withEntry(0, (e) => ({ ...e, run: { ...e.run, maxCostUsd: 2 } }))) });
  const runs = [parkedRun(1), parkedRun(2), parkedRun(3), parkedRun(4, { triggerIndex: 1 }), parkedRun(5, { reason: "awaiting-input" })];
  const requests = byId(parked(1), parked(2), parked(3, { state: "finished" }));
  const ids = (...n) => n.map((i) => String(i).padStart(64, "0"));
  // No deadline: the parked runs the console read are the only list, and a run record goes long before its request, so
  // the count is the runs' and never whole.
  assert.deepEqual(await countParkedApprovals({ runs, index: 0, store: storeOf(requests), judgeRequest: judge }), { count: 2, complete: false, kept: true });
  assert.deepEqual(await countParkedApprovals({ runs: [], index: 0, store: storeOf(requests), judgeRequest: judge }), { count: 0, complete: false, kept: true }, "a pending request whose run record is gone is not seen, and the count does not say whole");
  // A deadline: every request the entry keeps sits in the deadline index, so the index read whole is the whole count.
  assert.deepEqual(await countParkedApprovals({ runs: [], deadlines: { ids: ids(1, 2, 3), whole: true }, index: 0, store: storeOf(requests), judgeRequest: judge }), { count: 2, complete: true });
  assert.deepEqual(await countParkedApprovals({ runs, deadlines: { ids: ids(1), whole: true }, index: 0, store: storeOf(requests), judgeRequest: judge }), { count: 2, complete: true }, "the runs' and the index's, once each");
  assert.deepEqual(await countParkedApprovals({ runs: [], deadlines: { ids: ids(1, 2), whole: false }, index: 0, store: storeOf(requests), judgeRequest: judge }), { count: 2, complete: false }, "an index cut or not read");
  const whole = { ids: ids(1, 2, 3), whole: true };
  assert.deepEqual(await countParkedApprovals({ runs, deadlines: whole, index: 0, store: storeOf(requests), judgeRequest: judge, limit: 1 }), { count: 1, complete: false }, "more named than read");
  assert.deepEqual(await countParkedApprovals({ runs, deadlines: whole, index: 0, store: storeOf({ ...requests, [parked(2).requestId]: "invalid" }), judgeRequest: judge }), { count: 1, complete: false }, "a request this build cannot read");
  assert.deepEqual(await countParkedApprovals({ runs, deadlines: whole, index: 0, store: storeOf({ ...requests, [parked(2).requestId]: new Error("down") }), judgeRequest: judge }), { unreachable: true });
  // Another trigger's request named under this index, and one the file as it stands already cancels, are not this change's.
  const moved = byId(parked(1, { resumeJob: gatedJob({ trigger: { ...gatedJob().trigger, matched: { index: 1, type: "label", label: "pi:gate" } } }) }), parked(2, { configDigest: "0".repeat(64) }));
  assert.deepEqual(await countParkedApprovals({ runs, deadlines: whole, index: 0, store: storeOf(moved), judgeRequest: judge }), { count: 0, complete: true });
  assert.deepEqual(await countParkedApprovals({ runs, deadlines: whole, index: 0, store: storeOf(requests), judgeRequest: async () => "unknown" }), { count: 0, complete: false });
  assert.deepEqual(await countParkedApprovals({ runs: null, index: 0, store: storeOf(requests), judgeRequest: judge }), { unreachable: true });
});

test("the deadline index is read by its own bound, and says whole only where it holds no more", async () => {
  const index = (total) => ({ zrange: async (key, start, stop) => { assert.equal(key, "run:approval:due"); return Array.from({ length: Math.min(total, stop - start + 1) }, (_, i) => String(i).padStart(64, "0")); }, zcard: async () => total });
  assert.deepEqual(await readApprovalDeadlines(index(2), 3), { ids: [String(0).padStart(64, "0"), String(1).padStart(64, "0")], whole: true });
  assert.equal((await readApprovalDeadlines(index(4), 3)).whole, false);
  assert.equal((await readApprovalDeadlines(index(4), 3)).ids.length, 3);
});

test("a reply to an approval its trigger parked is that trigger's job in line, queued under a comment rule, and is named by its edit", async () => {
  const request = parked(5, { sessionDigest: "d".repeat(64) });
  const held = { find: async () => ({ ok: true, request }), read: async (id) => ({ ok: true, request: id === request.requestId ? request : null }) };
  const reply = gatedJob({ approvalRequestId: request.requestId, trigger: { event: "issue_comment", action: "created", deliveryId: "fj-c-5", sender: { id: 42 }, matched: { index: 4, type: "comment", phrase: "@pi" }, comment: { body: "@pi /approve" } } });
  const capped = fileFs(withEntry(0, (e) => ({ ...e, run: { ...e.run, maxCostUsd: 2 } })));
  assert.deepEqual(await read(capped, 0, { "fj-c-5": reply }, { approvalStore: held }), { rows: [row("fj-c-5", "approval-policy-changed")], queued: [{ jobId: "fj-c-5", queue: "pi-jobs" }], incomplete: false });
  // Its comment rule's own read names it too, by its own matched index; another trigger's read does not.
  assert.deepEqual((await read(capped, 4, { "fj-c-5": reply }, { approvalStore: held })).rows, [row("fj-c-5", "approval-policy-changed")]);
  assert.deepEqual(await read(capped, 1, { "fj-c-5": reply }, { approvalStore: held }), { rows: [], queued: [], incomplete: false });
  // A request that cannot be read leaves whose job it is unknown: the read is incomplete, and names nothing.
  for (const approvalStore of [null, { find: held.find, read: async () => ({ error: "ECONNRESET" }) }]) {
    const got = await read(capped, 0, { "fj-c-5": reply }, { approvalStore });
    assert.deepEqual([got.rows, got.queued, got.incomplete], [[], [], true]);
  }  // A delete's read by the entry (issue #1359 row 4) finds the reply by the job its request resumes, this entry's; another
  // automation's Delete does not take it, and a request it cannot read leaves the read incomplete.
  assert.deepEqual((await read(capped, 0, { "fj-c-5": reply }, { approvalStore: held, byEntry: true })).queued, [{ jobId: "fj-c-5", queue: "pi-jobs" }]);
  assert.deepEqual((await read(capped, 1, { "fj-c-5": reply }, { approvalStore: held, byEntry: true })).queued, []);
  assert.equal((await read(capped, 0, { "fj-c-5": reply }, { approvalStore: { find: held.find, read: async () => ({ error: "ECONNRESET" }) }, byEntry: true })).incomplete, true);
});

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("trigger skew gate tests REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set; the read-only proof needs real Valkey";

test("the skew read and the parked-approval count only read the approval store: its keys, their bytes and expiry, are as they were", { skip }, async () => {
  const { makeRedisClient } = await import("@edgehero/pi-dispatch/connection");
  const { approvalTargetKey, makeApprovalStore } = await import("@edgehero/pi-dispatch/approval-state");
  const { approvalRequestId } = await import("@edgehero/pi-dispatch/approval-policy");
  const redis = makeRedisClient(url);
  redis.on("error", () => {});
  const store = makeApprovalStore({ redis, now: () => AT });
  const repo = `acme/readonly-${randomBytes(4).toString("hex")}`;
  const keys = [];
  // The store has no prefix of its own, so the proof reads the keys this test made, by name.
  const snapshot = async () => Promise.all(keys.map(async (key) => [key, (await redis.dumpBuffer(key))?.toString("hex") ?? null, await redis.call("PEXPIRETIME", key), Math.sign(await redis.pttl(key))]));
  try {
    const resumeJob = gatedJob({ repo, target: { type: "issue", number: 501 } });
    const runId = `fj-park-${repo.slice(-8)}`;
    const published = await store.publish({ requestId: approvalRequestId(runId, "call-1"), runId, kind: "forgejo", repo, target: { type: "issue", number: 501 }, action: GATES[0], toolCallId: "call-1", configDigest: approvalConfigDigest(loaded(0).run), sessionKey: "session-1", host: "host-1", sessionDigest: "d".repeat(64), createdAt: AT, resumeJob });
    assert.ok(published.ok, JSON.stringify(published));
    keys.push(`run:approval:request:${published.request.requestId}`, approvalTargetKey(published.request));
    const before = await snapshot();
    assert.ok(before.every(([, dump]) => dump !== null), "both keys exist");
    const reply = gatedJob({ repo, target: { type: "issue", number: 501 }, approvalRequestId: published.request.requestId, trigger: { event: "issue_comment", action: "created", deliveryId: "fj-c-501", sender: { id: 42 }, matched: { index: 4, type: "comment", phrase: "@pi" }, comment: { body: "@pi /approve" } } });
    const capped = fileFs(withEntry(0, (e) => ({ ...e, run: { ...e.run, maxCostUsd: 2 } })));
    const got = await read(capped, 0, { "fj-5": gatedJob({ repo }) }, { approvalStore: store });
    assert.deepEqual(got.rows, [row("fj-5", "approval-policy-changed")]);
    // The edited trigger's own read (index 0) names the reply its comment rule queued, by the request that trigger parked.
    const replied = await read(capped, 0, { "fj-c-501": reply }, { approvalStore: store });
    assert.deepEqual(replied.rows, [row("fj-c-501", "approval-policy-changed")], "the reply a cap edit of its parked job's trigger cancels");
    assert.deepEqual((await read(fileFs(LIVE), 0, { "fj-c-501": reply }, { approvalStore: store })).rows, [], "the control: it decides and runs");
    const judge = makeParkedApprovalJudge({ triggersPath: "/t", liveFs: fileFs(LIVE), proposedFs: capped });
    assert.deepEqual(await countParkedApprovals({ runs: [parkedRun(0, { approval: { requestId: published.request.requestId, action: GATES[0] } })], index: 0, store, judgeRequest: judge }), { count: 1, complete: false, kept: true });
    assert.deepEqual(await snapshot(), before);
    assert.equal((await store.read(published.request.requestId)).request.state, "pending");
  } finally {
    if (keys.length) await redis.del(...keys);
    await redis.quit();
  }
});

