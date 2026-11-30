import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { makeProcessor } from "@edgehero/pi-dispatch";
import { makeQueue } from "@edgehero/pi-dispatch/queue";
import { makeRedisClient, parseConnection } from "@edgehero/pi-dispatch/connection";
import { parseProjects } from "@edgehero/pi-dispatch/projects";
import { parseTriggersDocument } from "@edgehero/pi-dispatch/triggers";
import { createModelRoleActions } from "../src/model-role-plans.mjs";
import { createFleetReader } from "../src/read-model.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

/**
 * Issue #1145, against a LIVE Valkey: jobs queued in a real BullMQ queue, read back through the console's real reader
 * (`waiting()` and `modelRoleSkew`), judged by the real model role edit preview, and the same jobs' data run through the
 * worker's real processor before and after the confirmed edit. The preview names exactly the jobs the processor ran (or
 * refused for no role reason) under the map as it stood and refuses for a role reason under the edited one, by the reason
 * the processor records. Its own host's queue (`pi-jobs@roles-<random>`), removed after; the processor never touches Valkey
 * (its client is a fake). Skips without VALKEY_TEST_URL, and refuses to skip when CI requires the integration tests.
 */

const URL_ = process.env.VALKEY_TEST_URL;
if (!URL_ && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") {
  throw new Error("model-role-skew.valkey REQUIRES VALKEY_TEST_URL when PI_DISPATCH_REQUIRE_WORKER_TESTS=1");
}
const skip = URL_ ? false : "VALKEY_TEST_URL not set; the model role preview's live parity skipped locally";

const NOW = Date.parse("2026-11-30T12:00:00Z");
const operator = { surface: "console", role: "operator" };
const ROLE_REASONS = ["model-role-unknown", "model-role-provider-conflict", "model-roles-invalid"];
const PROJECTS = [{ id: "web", members: ["github:acme/web"] }];
const forge = (repo, fields = {}) => ({ kind: "github", repo, target: { type: "issue", number: 5 }, flow: "fix", trigger: { event: "issue_comment", action: "created", deliveryId: `d-${randomBytes(3).toString("hex")}`, matched: { index: 0, type: "comment" } }, ...fields });
const cli = (fields) => ({ kind: "github", repo: "acme/api", target: { type: "issue", number: 9 }, flow: "fix", ...fields });

const SCENARIOS = [
  {
    what: "a role dropped: a job naming it, a deployment default that is it, a CLI job; kept by a project scope; skipped for a pool, a watch job, an answer draft and a job refused before the role step",
    deployment: "role:planner",
    roles: { default: { editor: "openai/old", planner: "openai/plan" }, web: { planner: "openai/web-plan" } },
    edit: { scope: "default", role: "planner", remove: true },
    jobs: {
      "gh-dropped": forge("acme/api", { model: "role:planner" }),
      "gh-scoped": forge("acme/web", { model: "role:planner" }),
      "gh-default": forge("acme/api"),
      "gh-kept": forge("acme/api", { model: "role:editor" }),
      "gh-norole": forge("acme/api", { provider: "openai", model: "plain" }),
      "cli-dropped": cli({ model: "role:planner" }),
      // An auxiliary grant with no job cap: refused auth-route-unbounded before the role step, under either map.
      "gh-aux": forge("acme/api", { model: "role:planner", auxiliaryModels: ["openai/old"] }),
      "gh-pool": forge("acme/api", { models: ["openai/old", "openai/plan"], modelSelection: { strategy: "random", candidates: ["openai/old", "openai/plan"] } }),
      "watch-editor": { kind: "watch", watch: { findingId: "f1", ruleId: "r1", phase: "decide" }, model: "role:editor" },
      "draft-editor": { kind: "answer-draft", purpose: "answer-draft", answerDraft: { runId: "a1", ruleId: "r1" }, model: "role:editor" },
    },
    named: [["cli-dropped", "model-role-unknown"], ["gh-default", "model-role-unknown"], ["gh-dropped", "model-role-unknown"]],
  },
  {
    what: "a role remapped to another provider than a job's run.provider",
    deployment: "default",
    roles: { default: { editor: "openai/old" } },
    edit: { scope: "default", role: "editor", model: "anthropic/new" },
    jobs: { "gh-provider": forge("acme/api", { provider: "openai", model: "role:editor" }), "gh-free": forge("acme/api", { model: "role:editor" }) },
    named: [["gh-provider", "model-role-provider-conflict"]],
  },
  {
    what: "fallbacks declared on both the role and the trigger",
    deployment: "default",
    roles: { default: { editor: "openai/old" } },
    edit: { scope: "default", role: "editor", model: "openai/old", fallbackModels: ["openai/backup"] },
    jobs: { "gh-both": forge("acme/api", { model: "role:editor", fallbackModels: ["openai/other"] }), "gh-one": forge("acme/api", { model: "role:editor" }) },
    named: [["gh-both", "model-roles-invalid"]],
  },
];

/** The worker's real processor over a fake Valkey client, reading the map from the file at each pickup, as start.mjs wires it. */
function processorOver(paths, deployment) {
  const records = [];
  const fake = { get: async () => null, set: async () => "OK", incr: async () => 1, decr: async () => 0, expire: async () => 1, del: async () => 1, eval: async () => null };
  const passThrough = { resolve: async (data) => ({ data }), refused: async () => {} };
  const processor = makeProcessor({ redis: fake, cancelJob: () => {}, stopContainer: () => {}, now: () => NOW,
    getSettings: () => ({ provider: "openai", model: deployment, maxTurns: 5, dailyCap: 10, concurrency: 3, softHoldPct: null }),
    readModelRoles: () => parseTriggersDocument(nodeFs.readFileSync(paths.triggersPath, "utf8"), paths.triggersPath).modelRoles,
    projects: () => parseProjects(nodeFs.readFileSync(paths.projectsFile, "utf8"), paths.projectsFile),
    recordRun: (row) => records.push(row),
    deps: { now: new Date(NOW), imagePreflight: async () => ({ ok: true, capabilities: ["exitAuth", "modelPolicy", "modelRoles"] }), subscriptionAuthRequired: async () => false, mintToken: async () => "token", isDefaultBranchProtected: async () => true,
      prepareWorkspace: async () => ({ workspace: "/w", jobDir: "/j" }), stageModelRoleInputs: async () => {}, cleanup: async () => {}, comment: async () => {}, log: () => {},
      watchRuntime: passThrough, answerDraftRuntime: passThrough, runContainer: async () => ({ code: 0, aborted: false }) } });
  // A copy of the queued data, never the queue's job object: the processor's deferrals and writes stay off the live queue.
  return async (id, data) => {
    try { return (await processor({ id, name: data.kind, attemptsMade: 0, moveToDelayed: async () => {}, data: structuredClone(data) }, "lock", new AbortController().signal))?.reason ?? "ran"; }
    catch (error) { return `threw:${error?.reason ?? error?.name ?? "error"}`; }
  };
}

for (const scenario of SCENARIOS) {
  test(`live parity: ${scenario.what}`, { skip, timeout: 60_000 }, async () => {
    const dir = tempDir("model-role-skew-live-");
    const paths = { valkeyUrl: URL_, logsDir: join(dir, "logs"), triggersPath: join(dir, "triggers.json"), projectsFile: join(dir, "projects.json"), settingsFile: join(dir, "settings.json"), globalPiDir: null };
    nodeFs.mkdirSync(paths.logsDir);
    nodeFs.writeFileSync(paths.triggersPath, `${JSON.stringify({ modelRoles: scenario.roles, triggers: [{ on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix", model: "role:editor" } }] }, null, 2)}\n`);
    nodeFs.writeFileSync(paths.projectsFile, JSON.stringify({ version: 1, projects: PROJECTS }));
    nodeFs.writeFileSync(paths.settingsFile, "{}");
    // A registered host's own queue, so the reader looks its jobs up as it looks up any host's.
    const host = `roles-${randomBytes(4).toString("hex")}`;
    const name = `pi-jobs@${host}`;
    const queue = makeQueue(parseConnection(URL_, { failFast: true }), { name });
    const redis = makeRedisClient(URL_);
    let reader = null;
    try {
      for (const [jobId, data] of Object.entries(scenario.jobs)) await queue.add(data.kind, data, { jobId });
      reader = createFleetReader(paths, { readOnly: true, readLiveHostsFn: async () => ({ hosts: [{ name: host, routes: "true" }] }), discoverHostQueuesFn: async () => ({ names: [name], incomplete: null }) });
      const read = [];
      const service = createModelRoleActions({ paths, env: { PI_PROVIDER: "openai", PI_MODEL: scenario.deployment }, now: () => NOW, checkModelsKnown: () => ({ ok: true }),
        readRoleSkew: async (judge) => {
          // Only this test's queue: another test file may hold jobs in the shared queue of the same Valkey meanwhile.
          const waiting = await reader.waiting();
          const got = await reader.modelRoleSkew({ ...waiting, rows: waiting.rows.filter((row) => row.queue === name) }, judge);
          read.push(got);
          return got;
        } });
      // The data as the queue holds it, so the processor runs what the preview judged.
      const queued = Object.fromEntries(await Promise.all(Object.keys(scenario.jobs).map(async (jobId) => [jobId, (await queue.getJob(jobId)).data])));
      const run = processorOver(paths, scenario.deployment);
      const before = Object.fromEntries(await Promise.all(Object.entries(queued).map(async ([jobId, data]) => [jobId, await run(jobId, data)])));
      const out = await service.preview(scenario.edit, operator);
      assert.ok(out.plan, JSON.stringify(out));
      assert.deepEqual(await service.apply(out, operator), { ok: true });
      const after = Object.fromEntries(await Promise.all(Object.entries(queued).map(async ([jobId, data]) => [jobId, await run(jobId, data)])));
      assert.equal(read.length, 1, "the preview read the line once, and the confirm not again");
      assert.equal(read[0].incomplete, false, JSON.stringify(read[0]));
      const named = read[0].rows.map((row) => [row.jobId, row.reason]);
      const refusedByTheEdit = Object.keys(queued).filter((id) => !ROLE_REASONS.includes(before[id]) && ROLE_REASONS.includes(after[id])).sort().map((id) => [id, after[id]]);
      assert.deepEqual(named, refusedByTheEdit, JSON.stringify({ before, after }));
      assert.deepEqual(named, scenario.named, "the cases this scenario is for");
      assert.ok(read[0].rows.every((row) => row.queue === name));
      for (const [id, reason] of named) assert.match(out.summary.join("\n"), new RegExp(`\\b${id} as ${reason} \\(`));
      if (scenario.jobs["watch-editor"]) {
        // The processor reads no map for either: a role they name is refused whatever the map says, so no edit names them.
        assert.deepEqual([before["watch-editor"], after["watch-editor"], before["draft-editor"], after["draft-editor"]], Array(4).fill("model-role-unknown"));
        assert.deepEqual([before["gh-scoped"], after["gh-scoped"], before["gh-norole"], after["gh-norole"]], ["ran", "ran", "ran", "ran"]);
        assert.deepEqual([before["gh-aux"], after["gh-aux"]], ["auth-route-unbounded", "auth-route-unbounded"], "refused before the role step either way, so not named");
      }
    } finally {
      await reader?.dispose?.();
      await queue.obliterate({ force: true }).catch(() => {});
      await queue.close().catch(() => {});
      assert.equal((await redis.keys(`bull:${name}:*`)).length, 0, "nothing of the test's queue is left");
      redis.disconnect();
    }
  });
}
