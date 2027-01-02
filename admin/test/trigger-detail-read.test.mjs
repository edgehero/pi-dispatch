import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "./helpers/temp-dir.mjs";
import { readTriggers, readTriggersWithInstructions, readTriggersWithStalls, triggerDetailOf, readModelsEnv, readTriggerEditor, readTriggerSkew, configLocationsOf } from "../src/read-model.mjs";
import { stateOf } from "../src/console/live.mjs";
import { deploymentLimits } from "../src/console/panels/automation-edit.mjs";
import { stallKey } from "@edgehero/pi-dispatch/scheduler-stall-guard";
import { githubTriggerTransports } from "@edgehero/pi-dispatch/config";
import { loadReceiverConfig } from "../../receiver/src/config.mjs";
import { loadPollerConfig } from "../../receiver/src/poller-config.mjs";
import { FORGE_NONE_HINT, FORGE_OFFER_HINT, FORGE_RESTART_NOTE, triggerAdd } from "../src/console/panels/trigger.mjs";

const AT = Date.UTC(2026, 9, 30, 12);
const fileFs = (triggers) => ({ readFileSync: () => JSON.stringify({ triggers }) });

test("trigger display carries explicit configuration and keeps task and instruction text in separate operator maps", () => {
  const fs = fileFs([null, { on: { type: "pull_request", action: ["review_submitted"], reviewState: ["approved"] }, run: { kind: "github", flow: "review", task: "PRIVATE TASK", instructions: "PRIVATE INSTRUCTIONS", repository: "acme/web", awaitInput: true, github: false, progress: false, statusComment: true, recover: true, steer: false, waitFor: [{ profile: "ready", ignored: "PRIVATE" }, { after: "2026-11-01T00:00:00Z" }] } }]);
  const got = readTriggersWithInstructions({ triggersPath: "/t", fs, includeTasks: true });
  assert.deepEqual(got.tasks, { 1: "PRIVATE TASK" });
  assert.deepEqual(got.instructions, { 1: "PRIVATE INSTRUCTIONS" });
  const row = got.view.triggers[0];
  assert.equal(row.index, 1);
  assert.equal(row.task, true);
  assert.equal(row.instructions, true);
  assert.equal(row.repository, "acme/web");
  assert.deepEqual(row.reviewState, ["approved"]);
  assert.deepEqual(row.waitFor, [{ profile: "ready" }, { after: "2026-11-01T00:00:00Z" }]);
  for (const [key, value] of Object.entries({ awaitInput: true, github: false, progress: false, statusComment: true, recover: true, steer: false })) assert.equal(row[key], value);
  assert.doesNotMatch(JSON.stringify(got.view), /PRIVATE/);
  const empty = readTriggers({ triggersPath: "/t", fs: fileFs([{ on: { type: "comment" }, run: { flow: "fix" } }]) }).triggers[0];
  for (const key of ["task", "repository", "reviewState", "waitFor", "awaitInput", "github", "progress", "statusComment", "recover", "steer"]) assert.equal(Object.hasOwn(empty, key), false, key);
  for (const role of ["viewer", "operator"]) assert.doesNotMatch(JSON.stringify(stateOf({ triggers: got.view, triggerInstructions: got.instructions, triggerTasks: got.tasks }, role, { now: AT })), /PRIVATE/);
});

test("cron tool display reads named counters without scanning and distinguishes zero from an unread counter", async () => {
  const fs = fileFs([{ on: { type: "cron", id: "daily" }, run: {} }, { on: { type: "label" }, run: {} }, { on: { type: "cron", id: "weekly" }, run: {} }]);
  let closed = 0;
  const got = await readTriggersWithStalls({ triggersPath: "/t", url: "redis://fake", fs, redisFn: () => ({ mget: async (...keys) => { assert.deepEqual(keys, [stallKey("daily"), stallKey("weekly")]); return [null, "2"]; }, disconnect: () => closed++ }) });
  assert.equal(got.triggers[0].stalls, 0);
  assert.equal(Object.hasOwn(got.triggers[1], "stalls"), false);
  assert.equal(got.triggers[2].stalls, 2);
  assert.equal(closed, 1);
  const failed = await readTriggersWithStalls({ triggersPath: "/t", fs, redisFn: () => { throw Error("secret connection value"); } });
  assert.equal(failed.triggers[0].stalls, null);
  assert.doesNotMatch(JSON.stringify(failed), /secret connection/);
  await readTriggersWithStalls({ triggersPath: "/t", fs: fileFs([]), redisFn: () => { throw Error("must not connect"); } });
});

const rec = (id, hours, extra = {}) => ({ jobId: id, triggerIndex: 2, triggerType: "label", startedAt: new Date(AT - hours * 3600_000).toISOString(), endedAt: new Date(AT - hours * 3600_000).toISOString(), outcome: "completed", tokens: { cost: 0.25, metered: true, input: 1, output: 1, total: 2, calls: 1 }, provider: "provider", model: "model", ...extra });

test("detail counts only this trigger inside the day, uses wide history, orders five runs and preserves unknowns", () => {
  const runs = Array.from({ length: 7 }, (_, i) => rec(`j${i}`, i));
  runs.push(rec("old", 25), rec("future", -1), rec("wrong-type", 1, { triggerType: "comment" }), rec("wrong-index", 1, { triggerIndex: 3 }));
  const snapshot = { readAt: AT, triggers: { triggers: [{ index: 2, type: "label", replicas: 3 }] }, recordDetails: new Map(runs.map((r) => [r.jobId, r])), runs: [], defaultBackend: "openshell", sandboxRetentionHours: 0, waiting: { rows: [{ jobId: "queued", trigger: 2 }, { jobId: "other", trigger: 3 }] } };
  const got = triggerDetailOf(snapshot, 2, { now: AT });
  assert.equal(got.count24h, 7);
  assert.equal(got.cost24h, 1.75);
  assert.equal(got.costIncomplete, false);
  assert.deepEqual(got.lastRuns.map((r) => r.jobId), ["j0", "j1", "j2", "j3", "j4"]);
  assert.deepEqual(got.queued.map((r) => r.jobId), ["queued"]);
  assert.equal(got.sandbox.backend, "openshell");
  assert.equal(got.sandbox.serves.recovery, "no");
  assert.equal(got.sandbox.serves.sandboxShell, "no");
  assert.equal(got.sandbox.retentionHours, 0);
  assert.equal(got.sandbox.replicas, 3);
  assert.equal(got.skewed, null);
  assert.equal(triggerDetailOf(snapshot, 99), null);
  assert.equal(triggerDetailOf({ ...snapshot, waiting: { unreachable: true } }, 2).queued, null);
});

test("cron detail matches the scheduler id, not a neighbouring row, and uses the teardown threshold", () => {
  const trigger = { index: 0, type: "cron", id: "daily" };
  const got = triggerDetailOf({ readAt: AT, triggers: { triggers: [trigger] }, runs: [rec("manual:daily:123", 1, { triggerIndex: null, kind: "local" }), rec("repeat:daily:456", 2, { triggerIndex: null, kind: "local" }), rec("manual:other:123", 1, { triggerIndex: null, kind: "local" }), rec("repeat:daily:789", 3, { triggerIndex: null, kind: "github" })], schedulers: [{ key: "daily", next: AT + 1000, overdueMs: null }], schedulerStalls: { daily: 2 }, schedulerStallMax: 2 }, 0);
  assert.equal(got.count24h, 2);
  assert.equal(got.cron.next, AT + 1000);
  assert.equal(got.cron.stalls, 2);
  assert.equal(got.cron.stallLimit, 3);
});

test("editor suggestions expose tier names and blessed capabilities without secret values", () => {
  const got = readTriggerEditor({ folder: "/repo", paths: { settingsFile: "/settings", globalPiDir: "/pi" }, env: { PI_BACKENDS: "openshell,local", WEBHOOK_SECRET: "PRIVATE_SECRET", GITLAB_TOKEN: "PRIVATE_TOKEN", FORGEJO_WEBHOOK_SECRET: "PRIVATE_SECRET" }, fs: { readFileSync: () => "{}" }, folderSkillsFn: () => ({ skills: [{ name: "fix" }, { name: "helper", isSub: true }] }), overlaySkillsFn: () => ({ skills: [{ name: "review" }] }), stagedSkillsFn: () => ({ skills: [{ name: "test" }] }) });
  assert.deepEqual(got.forges, ["github", "forgejo"]);
  assert.deepEqual(got.flows, [{ name: "fix", tier: "repository" }, { name: "review", tier: "overlay" }, { name: "test", tier: "packages" }]);
  assert.equal(got.defaults.maxTurns, 30);
  assert.equal(got.defaults.backend, "openshell");
  assert.equal(got.backends[0].serves.sandboxShell, "no");
  assert.doesNotMatch(JSON.stringify(got), /PRIVATE/);
});

test("skew warning uses the worker's identity guard and returns only matching refused jobs", async () => {
  const fs = fileFs([{ on: { type: "label" }, run: { kind: "github", flow: "fix", models: ["provider/model"], steer: true } }]);
  const job = (over = {}) => ({ kind: "github", flow: "fix", trigger: { matched: { index: 0, type: "label" } }, ...over });
  const jobs = { stale: job(), present: job({ models: ["provider/model"], steer: true }), changed: job({ flow: "other" }), other: job({ trigger: { matched: { index: 1, type: "label" } } }) };
  const waiting = { rows: Object.keys(jobs).map((jobId) => ({ queue: "q", jobId })) };
  const got = await readTriggerSkew({ index: 0, waiting, triggersPath: "/t", fs, lookupJob: async (_q, id) => ({ data: { ...jobs[id], body: "PRIVATE BODY" } }) });
  assert.deepEqual(got.rows, [{ jobId: "stale", queue: "q", field: "models" }]);
  assert.deepEqual(got.queued.map((r) => r.jobId), ["changed", "present", "stale"]);
  assert.equal(got.incomplete, false);
  assert.doesNotMatch(JSON.stringify(got), /PRIVATE/);
  const failed = await readTriggerSkew({ index: 0, waiting, triggersPath: "/t", fs, lookupJob: async () => { throw Error("private"); } });
  assert.deepEqual(failed, { rows: [], queued: [], incomplete: true });
});


test("skew warning counts a GitLab merge request a label matched and a comment routed to another flow (issue #933)", async () => {
  const fs = fileFs([
    { on: { type: "pull_request", action: ["update"], any: ["pi:go"] }, run: { kind: "gitlab", flow: "work", maxCostUsd: 2 } },
    { on: { type: "pull_request", action: ["opened"] }, run: { kind: "github", flow: "review" } },
    { on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix", maxCostUsd: 2 } },
  ]);
  const read = (index, data) => readTriggerSkew({ index, waiting: { rows: [{ queue: "q", jobId: "j" }] }, triggersPath: "/t", fs, lookupJob: async () => ({ data }) });
  const mr = await read(0, { kind: "gitlab", flow: "work", target: { type: "pull_request" }, trigger: { matched: { index: 0, type: "label", label: "pi:go" } } });
  assert.deepEqual(mr.rows, [{ jobId: "j", queue: "q", field: "maxCostUsd" }]);
  const routed = await read(2, { kind: "github", flow: "review", trigger: { matched: { index: 2, type: "comment", phrase: "@pi" } } });
  assert.deepEqual(routed.rows, [{ jobId: "j", queue: "q", field: "maxCostUsd" }]);
});

// Issue #1078: the pool check beside the skew check, each answer the worker's own.
const POOL = { strategy: "random", candidates: ["google/gemini-2.5-flash", "openai/gpt-5.4"] };
const poolFs = (triggers, version = 6) => ({ readFileSync: () => JSON.stringify({ version, triggers }) });
const poolEntry = (on = { type: "label", any: ["pi:go"] }, run = {}) => ({ on, run: { kind: "github", flow: "work", models: [...POOL.candidates], modelSelection: POOL, ...run } });
const poolJob = (over = {}) => ({ kind: "github", flow: "work", models: [...POOL.candidates], modelSelection: POOL, trigger: { matched: { index: 0, type: "label", label: "pi:go" } }, body: "PRIVATE BODY", ...over });
const readPool = (fs, jobs, opts = {}) => readTriggerSkew({ index: 0, waiting: { rows: Object.keys(jobs).map((jobId) => ({ queue: "q", jobId })) }, triggersPath: "/t", fs, lookupJob: async (_q, id) => ({ data: jobs[id] }), allowedModels: null, ...opts });
const POOL_REFUSED = "model-selection-policy-changed";

test("a delete's read names a job no entry matches and judges it by no gate: the entry at its number is not its own (#1359)", async () => {
  // The row its number names holds another label, whose pool the job's would fail: by the row it reads as refused, by the entry
  // it is no automation's, so no gate's word is said of it.
  const other = poolFs([poolEntry({ type: "label", any: ["pi:other"] }, { modelSelection: { ...POOL, candidates: [POOL.candidates[0]] } })]);
  assert.deepEqual((await readPool(other, { j: poolJob() })).rows, [{ jobId: "j", queue: "q", reason: POOL_REFUSED }], "the control: the read by row");
  assert.deepEqual(await readPool(other, { j: poolJob() }, { byEntry: true }), { rows: [], queued: [{ jobId: "j", queue: "q", own: false, orphan: true }], incomplete: false });
});

test("a pool the file or the deployment no longer allows names its job by the pool check's reason, and nothing else of it", async () => {
  // The file's pool lost a candidate: only the id, the queue and the reason leave the read.
  const dropped = await readPool(poolFs([poolEntry(undefined, { modelSelection: { ...POOL, candidates: [POOL.candidates[0]] } })]), { j: poolJob() });
  assert.deepEqual(dropped, { rows: [{ jobId: "j", queue: "q", reason: POOL_REFUSED }], queued: [{ jobId: "j", queue: "q" }], incomplete: false });
  assert.doesNotMatch(JSON.stringify(dropped), /PRIVATE|work|haiku/);
  // No run.models: the deployment's list, as the worker reads it, is the ceiling.
  const noList = poolFs([poolEntry(undefined, { models: undefined })]);
  assert.deepEqual((await readPool(noList, { j: poolJob() }, { allowedModels: [...POOL.candidates] })).rows, []);
  assert.deepEqual((await readPool(noList, { j: poolJob() }, { allowedModels: [POOL.candidates[1]] })).rows, [{ jobId: "j", queue: "q", reason: POOL_REFUSED }]);
  assert.deepEqual((await readPool(noList, { j: poolJob() }, { allowedModels: null })).rows, [{ jobId: "j", queue: "q", reason: POOL_REFUSED }], "a pool grants no authority of its own");
});

test("a deployment list that could not be read judges no job with a pool and says the read is incomplete, while a fixed job is still judged", async () => {
  // The fixed job was queued before the trigger had its pool: the skew check names the field it lacks.
  const fs = poolFs([poolEntry(undefined, { models: undefined })]);
  const got = await readPool(fs, { pool: poolJob(), fixed: poolJob({ modelSelection: undefined }) }, { allowedModels: undefined });
  assert.deepEqual(got.rows, [{ jobId: "fixed", queue: "q", field: "modelSelection" }]);
  assert.equal(got.incomplete, true);
});

test("a job no trigger queued, a CLI job or an outbox child, is no trigger's: neither check names it, on a forge trigger or a schedule", async () => {
  const schedule = { on: { type: "cron", id: "nightly", pattern: "0 0 * * *" }, run: { kind: "local", folder: "/p", flow: "work", task: "task", models: [...POOL.candidates], modelSelection: { ...POOL, candidates: [POOL.candidates[0]] } } };
  const fs = poolFs([schedule, poolEntry(undefined, { modelSelection: { ...POOL, candidates: [POOL.candidates[0]] } })]);
  const jobs = { cli: { kind: "local", folder: "/p", flow: "work", task: "task", models: [...POOL.candidates], modelSelection: POOL }, child: { kind: "local", folder: "/p", flow: "work", modelSelection: POOL, parentJobId: "parent" } };
  for (const index of [0, 1]) assert.deepEqual(await readPool(fs, jobs, { index }), { rows: [], queued: [], incomplete: false }, String(index));
  // The schedule's own job, by its id, is the pool check's.
  const own = await readPool(fs, { ...jobs, cron: { ...jobs.cli, trigger: { id: "nightly", pattern: "0 0 * * *" } } });
  assert.deepEqual(own.rows, [{ jobId: "cron", queue: "q", reason: POOL_REFUSED }]);
  assert.deepEqual(own.queued.map((r) => r.jobId), ["cron"]);
});

test("a one-shot's own retry keeps its pool's authority after its disarm, and another job of it does not", async () => {
  const once = poolEntry({ type: "issue", action: ["closed"], number: 1, once: true, disarmed: { at: "2026-11-16T00:00:00.000Z", jobId: "gh-own" } });
  const job = poolJob({ trigger: { matched: { index: 0, type: "issue", action: "closed" } } });
  const got = await readPool(poolFs([once]), { "gh-own": job, "gh-other": job });
  assert.deepEqual(got.rows, [{ jobId: "gh-other", queue: "q", reason: POOL_REFUSED }]);
  assert.equal(got.incomplete, false);
});

test("a pool check that throws or meets a newer file names no job and makes the read incomplete, never a clean line", async () => {
  const text = JSON.stringify({ version: 6, triggers: [poolEntry(undefined, { modelSelection: { ...POOL, candidates: [POOL.candidates[0]] } })] });
  // The read's own parse is the first read and the pool check, asked first, is the second: a transient error there.
  let reads = 0;
  const flaky = { readFileSync: () => { reads += 1; if (reads === 2) throw Object.assign(new Error("private path"), { code: "EIO" }); return text; } };
  assert.deepEqual(await readPool(flaky, { j: poolJob() }), { rows: [], queued: [{ jobId: "j", queue: "q" }], incomplete: true });
  // A newer release's file: the pool check holds the job, and the skew check never answers for it. A schedule's job is the
  // case only the pool check can say this of, since the skew check answers `ok` for a job with no matched index first.
  const newer = await readPool(poolFs([poolEntry(undefined, { modelSelection: { ...POOL, candidates: [POOL.candidates[0]] } })], 99), { j: poolJob() });
  assert.deepEqual([newer.rows, newer.incomplete], [[], true]);
  const schedule = { on: { type: "cron", id: "nightly", pattern: "0 0 * * *" }, run: { kind: "local", folder: "/p", flow: "work", task: "task", models: [...POOL.candidates], modelSelection: POOL } };
  const cronJob = { kind: "local", folder: "/p", flow: "work", task: "task", models: [...POOL.candidates], modelSelection: POOL, trigger: { id: "nightly", pattern: "0 0 * * *" } };
  assert.deepEqual(await readPool(poolFs([schedule]), { c: cronJob }), { rows: [], queued: [{ jobId: "c", queue: "q" }], incomplete: false }, "the control: the same file at a version this build reads");
  assert.deepEqual(await readPool(poolFs([schedule], 99), { c: cronJob }), { rows: [], queued: [{ jobId: "c", queue: "q" }], incomplete: true });
  // And a job with no pool, which the pool check passes unread: the skew check's own `{ newer: true }` is no answer either way.
  assert.deepEqual(await readPool(poolFs([poolEntry()], 99), { f: poolJob({ modelSelection: undefined }) }), { rows: [], queued: [{ jobId: "f", queue: "q" }], incomplete: true });
});

test("detail metered spend excludes plan-covered and unmetered runs and names the incomplete coverage", () => {
  const runs = [rec("paid", 1), rec("plan", 2, { provider: "plan-provider" }), rec("unknown", 3, { tokens: null })];
  const got = triggerDetailOf({ readAt: AT, triggers: { triggers: [{ index: 2, type: "label" }] }, runs }, 2, { subscriptions: [{ id: "plan", provider: "plan-provider", models: ["*"] }] });
  assert.equal(got.cost24h, 0.25);
  assert.equal(got.count24h, 3);
  assert.equal(got.costIncomplete, true);
});

test("skew read bounds its queue lookups and never calls an unread file a clean queue", async () => {
  let calls = 0;
  const waiting = { rows: Array.from({ length: 201 }, (_, i) => ({ queue: "q", jobId: `j${i}` })) };
  const got = await readTriggerSkew({ index: 0, waiting, triggersPath: "/t", fs: fileFs([]), lookupJob: async () => { calls++; return { data: {} }; } });
  assert.equal(calls, 200);
  assert.equal(got.incomplete, true);
  const missing = await readTriggerSkew({ index: 0, waiting, triggersPath: "/t", fs: { readFileSync: () => { throw Error("unreadable"); } }, lookupJob: () => { throw Error("must not read jobs"); } });
  assert.deepEqual(missing, { rows: [], incomplete: true });
});


test("repository suggestions use known local cron folders and disclose the bounded cut", () => {
  const triggers = Array.from({ length: 18 }, (_, index) => ({ on: { type: "cron", id: `c${index}` }, run: { folder: `/repo/${index}` } }));
  const visited = [];
  const got = readTriggerEditor({ paths: { settingsFile: "/settings", triggersPath: "/automation/triggers" }, fs: { readFileSync: (path) => path === "/settings" ? "{}" : JSON.stringify({ triggers }) }, folderSkillsFn: ({ folder }) => { visited.push(folder); return { skills: [{ name: "fix" }] }; }, overlaySkillsFn: () => ({ skills: [] }), stagedSkillsFn: () => ({ skills: [] }) });
  assert.equal(visited.length, 16);
  assert.deepEqual(visited, Array.from({ length: 16 }, (_, i) => `/repo/${i}`));
  assert.equal(got.flows.length, 16);
  assert.deepEqual(got.flowProblems, [{ tier: "repository", unavailable: false, truncated: true }]);
});


test("repository suggestions say the tier is not whole when the triggers file that names their folders could not be read", () => {
  const failed = (code) => ({ readFileSync: (path) => { if (path === "/settings") return "{}"; throw Object.assign(new Error(code), { code }); } });
  const read = (code) => readTriggerEditor({ paths: { settingsFile: "/settings", triggersPath: "/automation/triggers" }, fs: failed(code), folder: "/repo/one", folderSkillsFn: () => ({ skills: [{ name: "fix" }] }), overlaySkillsFn: () => ({ skills: [] }), stagedSkillsFn: () => ({ skills: [] }), deploymentDir: null });
  assert.deepEqual(read("EACCES").flowProblems, [{ tier: "repository", unavailable: true, truncated: false }]);
  assert.deepEqual(read("ENOENT").flowProblems, [], "the control: no file names no other folder");
});

test("manual console editor resolves endpoint presence and deployment defaults from trusted .env without taking capability grants", () => {
  const deploymentDir = tempDir("trigger-editor-env-");
  writeFileSync(join(deploymentDir, ".env"), "WEBHOOK_SECRET=PRIVATE_GH\nFORGEJO_WEBHOOK_SECRET=PRIVATE_FJ\nPI_MAX_TURNS=17\nPI_RUN_PROGRESS=0\nPI_BACKENDS=openshell\nPI_DISPATCH_RUN_ROOTS=/untrusted/grant\nPI_DISPATCH_RUN_PER_HOUR=999\n", { mode: 0o600 });
  const env = {};
  const got = readTriggerEditor({ deploymentDir, env, paths: { settingsFile: join(deploymentDir, "settings.json"), triggersPath: join(deploymentDir, "triggers.json") } });
  assert.deepEqual(got.forges, ["github", "forgejo"]);
  assert.equal(got.defaults.maxTurns, 17);
  assert.equal(got.defaults.backend, "local", "the file cannot bless a venue");
  assert.equal(got.defaults.progress, false, "global progress machinery does not opt a trigger into phases");
  assert.equal(got.defaults.statusComment, false, "status comments are per-trigger opt in");
  assert.equal(got.progressAvailable, false);
  assert.deepEqual(env, {}, "the original environment and grants are untouched");
  assert.doesNotMatch(JSON.stringify(got), /PRIVATE|untrusted\/grant|999/);
  assert.equal(got.forgeProblem, null);
});

test("the editor's read carries the limits every run has here, and none where the settings or the .env were not read whole (#1710)", () => {
  const deploymentDir = tempDir("trigger-editor-limits-"), settingsFile = join(deploymentDir, "settings.json"), envFile = join(deploymentDir, ".env");
  const read = () => readTriggerEditor({ deploymentDir, env: {}, paths: { settingsFile, triggersPath: join(deploymentDir, "triggers.json") } }).limits;
  writeFileSync(envFile, "PI_JOB_IDLE_MINUTES=20\nPI_JOB_MAX_MINUTES=90\nPI_MAX_COST_USD=8.00\nPI_DAILY_CAP=200\n", { mode: 0o600 });
  assert.deepEqual(read(), { idleMinutes: 20, stallMinutes: null, maxMinutes: 90, capUsd: "8.00", dayJobs: 200, dayTokens: null, dayUsd: null });
  writeFileSync(settingsFile, JSON.stringify({ maxCostUsd: "3.00" }));
  assert.equal(read().capUsd, "3.00", "the settings file stands over the .env, as the worker reads them");
  writeFileSync(settingsFile, "{ not json");
  assert.equal(read(), undefined);
  writeFileSync(settingsFile, "{}");
  writeFileSync(envFile, "PI_MAX_COST_USD=$(cat /srv/cap)\n", { mode: 0o600 });
  assert.equal(read(), undefined, "a line the service reads differently is no limit anyone can say");
  // What the worker refuses to start on is no amount, and never the same as none set.
  for (const raw of ["0", "08", "0.0000001", "99999999999", "abc", ".5", "1e1"]) {
    writeFileSync(envFile, `PI_MAX_COST_USD=${raw}\n`, { mode: 0o600 });
    const editor = readTriggerEditor({ deploymentDir, env: {}, paths: { settingsFile, triggersPath: join(deploymentDir, "triggers.json") } });
    assert.equal(editor.limits.capUsd, undefined, raw);
    assert.equal(deploymentLimits({ data: { triggerEditor: editor } }).capKnown, false, raw);
  }
  writeFileSync(envFile, "PI_MAX_COST_USD=8.00\nPI_MAX_TURNS=80\n", { mode: 0o600 });
  assert.equal(deploymentLimits({ data: { triggerEditor: { limits: read() } } }).capKnown, true);
  writeFileSync(envFile, "PI_MAX_COST_USD=8.00\nPI_MAX_TURNS=abc\n", { mode: 0o600 });
  assert.equal(read(), undefined, "turns that are no number are never the 30 of a deployment that sets none");
  writeFileSync(settingsFile, JSON.stringify({ maxTurns: 12 }));
  assert.equal(read().capUsd, "8.00", "the settings file's own turns stand over them");
  writeFileSync(settingsFile, "{}");
  writeFileSync(envFile, "PI_MAX_COST_USD=8.00\nPI_MAX_TURNS=80\n", { mode: 0o600 });
  // The service runs the file's 8.00: this shell's 50.00 is never said in its place.
  const beside = (env) => readTriggerEditor({ deploymentDir, env, paths: { settingsFile, triggersPath: join(deploymentDir, "triggers.json") } }).limits;
  assert.deepEqual([beside({ PI_MAX_COST_USD: "50.00" }), beside({ PI_MAX_COST_USD: "8.00" })?.capUsd, beside({ PI_MODEL: "another" })?.capUsd], [undefined, "8.00", "8.00"]);
  chmodSync(envFile, 0o666);
  assert.equal(read(), undefined, "a file others can write says no limit");
  chmodSync(envFile, 0o600);
});

test("the editor offers GitHub where a GitHub trigger written now would reach a job, by the receiver's own loaders (#879)", () => {
  // The question the editor asks is the receiver's, one rule later: with this .env and the new GitHub rule written, does
  // `serve` start serving GitHub, or does the operator's word send GitHub through a poller that starts? Asked of the real
  // loaders, never of a copy of their rules, for every setting, with and without the secret and an explicit source.
  const rule = { on: { type: "label", any: ["pi:fix"] }, run: { kind: "github", flow: "fix" } };
  const withRule = { fileExists: () => true, readFile: () => JSON.stringify({ triggers: [rule] }) };
  const editor = (env) => readTriggerEditor({ env, paths: { settingsFile: "/settings" }, fs: { readFileSync: () => "{}" }, folderSkillsFn: () => ({ skills: [] }), overlaySkillsFn: () => ({ skills: [] }), stagedSkillsFn: () => ({ skills: [] }) });
  for (const ingest of [undefined, "", "webhook", "poll", "both"]) {
    for (const secret of [undefined, "", "  ", "set"]) {
      for (const source of [undefined, "gh"]) {
        const env = { ...(ingest === undefined ? {} : { GITHUB_INGEST: ingest }), ...(secret === undefined ? {} : { WEBHOOK_SECRET: secret }), ...(source ? { GITHUB_AUTH_SOURCE: source } : {}) };
        let webhook = false;
        try { webhook = loadReceiverConfig(env, withRule).servesGithub === true; } catch {}
        let poll = false;
        try { poll = (ingest === "poll" || ingest === "both") && Array.isArray(loadPollerConfig({ ...env, POLL_REPOS: "acme/web" }, withRule).repos); } catch {}
        const what = JSON.stringify(env);
        assert.deepEqual(githubTriggerTransports(env), [...(webhook ? ["webhook"] : []), ...(poll ? ["poll"] : [])], what);
        assert.equal(editor(env).forges.includes("github"), webhook || poll, what);
      }
    }
  }
  // The #879 deployment: GitHub polled, no secret, GitLab by webhook. It is offered both, where it was offered GitLab alone.
  assert.deepEqual(editor({ GITHUB_INGEST: "poll", GITHUB_AUTH_SOURCE: "app", GITLAB_WEBHOOK_SECRET: "PRIVATE_GL" }).forges, ["github", "gitlab"]);
  // A word every receiver command refuses offers no GitHub trigger, and the editor says why instead of "no webhook".
  const refused = editor({ GITHUB_INGEST: "pol", WEBHOOK_SECRET: "PRIVATE_GH" });
  assert.deepEqual(refused.forges, []);
  assert.match(refused.forgeProblem, /GITHUB_INGEST in the deployment's \.env is not webhook, poll or both/);
  assert.doesNotMatch(JSON.stringify(refused), /PRIVATE|pol"/);
  assert.throws(() => githubTriggerTransports({ GITHUB_INGEST: "pol" }), /GITHUB_INGEST must be/);
  // The field's words say a forge is offered where its events arrive, which the old "configured webhooks" no longer was.
  assert.match(FORGE_OFFER_HINT, /by a configured webhook, or GitHub by polling/);
  // What it knows is the .env's keys, so it speaks of configuration and never of deliveries (issue #962).
  assert.match(FORGE_NONE_HINT, /^No forge is configured here\./);
  assert.doesNotMatch(FORGE_NONE_HINT, /events reach/);
});

test("a GitHub trigger that would arm the receiver's GitHub route says to restart the receiver, by the receiver's own rule (#879)", () => {
  // The receiver arms GitHub when it starts and a reload cannot (reloadTriggers): on a fresh scaffold, with `up`'s secret
  // and no GitHub rule yet, the first GitHub trigger is reloaded and answered 404 until a restart. The editor asks the
  // receiver's question of the file and the .env (`githubServedByServe`) and says so before the add.
  const githubRule = { on: { type: "label", any: ["pi:fix"] }, run: { kind: "github", flow: "fix" } };
  const gitlabRule = { on: { type: "label", any: ["pi:fix"] }, run: { kind: "gitlab", flow: "fix" } };
  const editor = (env, triggers, readable = true) => readTriggerEditor({ env, paths: { settingsFile: "/settings", triggersPath: "/automation/triggers" }, fs: { readFileSync: (path) => { if (path === "/settings") return "{}"; if (!readable) throw Object.assign(new Error("EACCES"), { code: "EACCES" }); return JSON.stringify({ triggers }); } }, folderSkillsFn: () => ({ skills: [] }), overlaySkillsFn: () => ({ skills: [] }), stagedSkillsFn: () => ({ skills: [] }) });
  const fresh = editor({ WEBHOOK_SECRET: "s" }, [gitlabRule]);
  assert.equal(fresh.githubRestart, true, "no GitHub rule, no source, no setting: the receiver started without `/`");
  assert.deepEqual(fresh.forges, ["github"]);
  for (const [what, env, triggers] of [
    ["a GitHub rule already arms it", { WEBHOOK_SECRET: "s" }, [githubRule]],
    ["an explicit source arms it", { WEBHOOK_SECRET: "s", GITHUB_AUTH_SOURCE: "gh" }, [gitlabRule]],
    ["GITHUB_INGEST=webhook arms it", { WEBHOOK_SECRET: "s", GITHUB_INGEST: "webhook" }, []],
    ["GITHUB_INGEST=both arms it", { WEBHOOK_SECRET: "s", GITHUB_INGEST: "both" }, []],
    ["the poller serves it", { GITHUB_INGEST: "poll" }, []],
    ["no webhook can carry it", {}, []],
  ]) assert.equal(editor(env, triggers).githubRestart, false, what);
  assert.equal(editor({ WEBHOOK_SECRET: "s" }, [], false).githubRestart, false, "an unread file cannot say whether a GitHub rule exists");
  // The note is drawn beside the offer, and only then.
  const draw = (triggerEditor) => String(triggerAdd({ role: "operator", data: { triggerEditor }, query: {} }));
  assert.ok(draw({ ...fresh }).includes("A first GitHub trigger takes GitHub webhooks only after a restart"), "the note is in the forge field's hint");
  assert.ok(!draw({ ...fresh, githubRestart: false }).includes("A first GitHub trigger"));
  assert.match(FORGE_RESTART_NOTE, /restart the receiver once it is added/);
});

test("the editor reads GITHUB_INGEST from the deployment .env like its other forge facts (#879)", () => {
  const deploymentDir = tempDir("trigger-editor-ingest-");
  writeFileSync(join(deploymentDir, ".env"), "GITHUB_INGEST=poll\nGITHUB_AUTH_SOURCE=app\n", { mode: 0o600 });
  const got = readTriggerEditor({ deploymentDir, env: {}, paths: { settingsFile: join(deploymentDir, "settings.json"), triggersPath: join(deploymentDir, "triggers.json") } });
  assert.deepEqual(got.forges, ["github"]);
  assert.equal(got.forgeProblem, null);
});

test("configuration file labels expose only final folders and precisely identify settings outside the deployment", () => {
  const home = "/Users/private-user";
  const standard = configLocationsOf({ home, deploymentDir: "/srv/dispatch", paths: { settingsFile: `${home}/.pi-dispatch/settings.json`, triggersPath: "./triggers.json" } });
  assert.deepEqual(standard, { settings: "~/.pi-dispatch/settings.json", triggers: ".../dispatch/triggers.json", settingsOutsideDeployment: true });
  const inside = configLocationsOf({ home, deploymentDir: "/srv/dispatch", paths: { settingsFile: "/srv/dispatch/settings.json", triggersPath: `${home}/triggers.json` } });
  assert.deepEqual(inside, { settings: ".../dispatch/settings.json", triggers: "~/triggers.json", settingsOutsideDeployment: false });
  const sibling = configLocationsOf({ home, deploymentDir: "/srv/dispatch", paths: { settingsFile: "/srv/dispatch-other/custom.json" } });
  assert.equal(sibling.settingsOutsideDeployment, true, "sibling prefix is outside");
  assert.doesNotMatch(JSON.stringify([standard, inside, sibling]), /private-user|\/Users\/|\/srv\//);
});

test("the trigger field inventory is the loader's normalized run contract, including shared model and approval fields", async () => {
  const { readFileSync } = await import("node:fs");
  const { EDIT_FIELDS, HAND_FIELDS } = await import("../src/console/panels/trigger.mjs");
  const { CARD_FIELDS } = await import("../src/trigger-edit-core.mjs");
  const source = readFileSync(new URL("../../worker/src/triggers.mjs", import.meta.url), "utf8");
  // Each normalizer returns one explicit run literal. Include conditional object literals inside it, and refuse a
  // new unrecognized spread rather than letting the inventory silently miss a shared validator's new fields.
  const normalized = [...source.matchAll(/^\s*run: \{([^\n]+)\},?$/gm)].map((m) => m[1]);
  assert.ok(normalized.length >= 5, "the cron and four forge-kind normalizers must be found");
  const keys = new Set();
  const addKeys = (body) => {
    for (const match of body.matchAll(/(?:^|[{,])\s*([A-Za-z_]\w*)\s*(?=:|[,}])/g)) keys.add(match[1]);
  };
  for (const body of normalized) {
    // The names a validator is handed are no fields of the run.
    addKeys(body.replace(/(\.\.\.validate(?:KnowledgeFlags|Agent))\([^)]*\)/g, "$1"));
    for (const spread of body.matchAll(/\.\.\.([A-Za-z_]\w*)/g)) assert.ok(["ref", "validateApprovalConfig", "validateKnowledgeFlags", "validateAgent"].includes(spread[1]), `account for spread ${spread[1]} in the field inventory`);
  }
  const model = readFileSync(new URL("../../worker/src/model-ref.mjs", import.meta.url), "utf8");
  for (const match of model.matchAll(/\bout\.([A-Za-z_]\w*)\s*=/g)) keys.add(match[1]);
  const approval = readFileSync(new URL("../../worker/src/approval-policy.mjs", import.meta.url), "utf8");
  const approvalReturn = approval.match(/^\s*return \{ gates:[^\n]+$/m);
  assert.ok(approvalReturn, "the approval normalizer must be found");
  addKeys(approvalReturn[0].slice(approvalReturn[0].indexOf("{") + 1));
  // Issue #1317: the two switches of what a project knows, as their one validator names them.
  const flags = source.slice(source.indexOf("function validateKnowledgeFlags(")).match(/for \(const key of \[([^\]]+)\]\)/);
  assert.ok(flags, "the knowledge switches must be found");
  for (const match of flags[1].matchAll(/"([A-Za-z]\w*)"/g)) keys.add(match[1]);
  // Issue #1320: the agent, as its one validator hands it on.
  assert.match(source, /return \{ agent: run\.agent \};/, "the agent's validator must be found");
  keys.add("agent");
  // Issue #1626: the condition a schedule runs on, set beside the literal because only a schedule has it.
  assert.match(source, /const onlyWhenOff = validateOnlyWhenOff\(/, "the condition's validator must be found");
  keys.add("onlyWhenOff");
  // Issue #1610: the loader checks a trigger's own size, and the helpers it may go without (issue #1847), and hands them on to nobody, since only the live file says them.
  for (const key of ["memory", "cpus", "optionalModels"]) assert.ok(!keys.has(key), `${key} is never carried`);
  for (const key of ["memory", "cpus", "optionalModels"]) keys.add(key);
  const actual = [...CARD_FIELDS, ...EDIT_FIELDS, ...HAND_FIELDS];
  assert.equal(new Set(actual).size, actual.length, "every run field belongs to exactly one group");
  assert.deepEqual([...actual].sort(), [...keys].sort());
  assert.ok(HAND_FIELDS.includes("auxiliaryModels"), "auxiliary billing is hand-authored, never a root-model editor field");
  assert.ok(!actual.includes("modelRoles"), "modelRoles is a top-level file policy, never a run field");
});

test("issue #1008: a run on a subscription alone counts as billed $0 on the trigger page, never as a run with no cost", () => {
  const sub = rec("sub", 1, { provider: "anthropic", model: "claude-opus-5-5", notionalProviders: ["anthropic"], tokens: { cost: 59.75, costNotional: 59.75, metered: true, input: 1, output: 1, total: 2, calls: 3 }, usage: { v: 1, truncated: 0, models: [{ provider: "anthropic", model: "claude-opus-5-5", calls: 3, cost: 59.75 }] } });
  const snapshot = { readAt: AT, triggers: { triggers: [{ index: 2, type: "label" }] }, recordDetails: new Map([[sub.jobId, sub], ["paid", rec("paid", 2)]]), runs: [] };
  const got = triggerDetailOf(snapshot, 2, { now: AT });
  assert.equal(got.count24h, 2);
  assert.equal(got.cost24hMicros, 250_000, "the billed run alone");
  assert.equal(got.costIncomplete, false);
});

test("what the .env says of the models is null where it could not be read whole, and never the worker's default (issue #1606)", () => {
  const dir = tempDir("pd-models-env-"), file = join(dir, ".env"), models = (env = {}) => readModelsEnv({ env, deploymentDir: dir, platform: "linux" });
  assert.deepEqual(models({ PI_MODEL: "gpt-5" }), { PI_MODEL: "gpt-5" }, "no file at all is a deployment that says it in its environment");
  writeFileSync(file, "PI_PROVIDER=openai\nPI_MODEL=gpt-5\nPI_MAX_COST_USD=0.50\nWEBHOOK_SECRET=PRIVATE\n", { mode: 0o600 });
  assert.deepEqual(models(), { PI_PROVIDER: "openai", PI_MODEL: "gpt-5", PI_MAX_COST_USD: "0.50" }, "and no other key of it is taken");
  // A line the service's loader reads in another way, a file others may write, and one that is no file.
  writeFileSync(file, "PI_PROVIDER=openai\nPI_MODEL=$(cat model)\n");
  assert.equal(models(), null);
  writeFileSync(file, "PI_PROVIDER=openai\nPI_MODEL=gpt-5\n");
  chmodSync(file, 0o666);
  assert.equal(models(), null);
  assert.equal(readModelsEnv({ env: {}, deploymentDir: dir, platform: "linux", fs: { realpathSync: () => { throw Object.assign(new Error("no"), { code: "EACCES" }); } } }), null);
});
