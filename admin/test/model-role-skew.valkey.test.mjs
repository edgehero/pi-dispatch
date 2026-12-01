import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { EventEmitter } from "node:events";
import { makeProcessor } from "@edgehero/pi-dispatch";
import { CAPABILITY_GATES, FIELD_SEP, makeImagePreflight } from "@edgehero/pi-dispatch/image-preflight";
import { checkModelsKnown } from "@edgehero/pi-dispatch/model-catalog";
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
 *
 * Issue #1150: the same for the processor's free model gates after the role step (`pickupModelGates`), which a role edit
 * reaches through the role-expanded allowed-model list: the reason and the why the preview names are the ones the
 * processor records, against the pinned catalog on both sides where a scenario asks for it.
 *
 * Issue #1155: and for the two checks after them that read the host's own facts, which its registry row publishes: the
 * processor runs the worker's real image preflight over a fake docker whose image declares the row's `imageCaps`, and a
 * credential gate that holds a key for the row's `credProviders` (and takes a key the job declares in its run secrets).
 */

const URL_ = process.env.VALKEY_TEST_URL;
if (!URL_ && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") {
  throw new Error("model-role-skew.valkey REQUIRES VALKEY_TEST_URL when PI_DISPATCH_REQUIRE_WORKER_TESTS=1");
}
const skip = URL_ ? false : "VALKEY_TEST_URL not set; the model role preview's live parity skipped locally";

const NOW = Date.parse("2026-11-30T12:00:00Z");
const operator = { surface: "console", role: "operator" };
// The reasons a role edit can make the worker refuse a job with: the role step's three, and its later model gates' two (issue #1150).
const EDIT_REASONS = ["model-role-unknown", "model-role-provider-conflict", "model-roles-invalid", "model-not-allowed", "model-unknown", "job-image-model-roles-unsupported", "job-image-load-exclusions-unsupported", "provider-unconfigured"];
// Issue #1155: the host's image declares every token the gates ask for unless a scenario says otherwise, and the host holds
// a key for both providers these scenarios start from.
const IMAGE = "pi-job:parity";
const EVERY_TOKEN = [...new Set(CAPABILITY_GATES.flatMap((gate) => [gate.token, ...(gate.also ?? [])])), "credentialRefresh"];
const FULL_HOST = { imageCaps: EVERY_TOKEN, credProviders: ["anthropic", "openai"] };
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
    // Issue #1150: gh-one takes the role's new fallbacks, so the worker walks them, which reads what the preview does not
    // (cooldowns, windows, prices): it is not judged, and the line is not whole.
    incomplete: true,
  },
  {
    what: "a role removed that alone put the deployment default on PI_ALLOWED_MODELS (issue #1150)",
    deployment: "dflt",
    allowed: ["openai/listed"],
    roles: { default: { editor: "openai/old", planner: "openai/dflt" } },
    edit: { scope: "default", role: "planner", remove: true },
    jobs: { "gh-default": forge("acme/api"), "cli-default": cli({}), "gh-editor": forge("acme/api", { model: "role:editor" }), "gh-listed": forge("acme/api", { provider: "openai", model: "listed" }) },
    named: [["cli-default", "model-not-allowed"], ["gh-default", "model-not-allowed"]],
    whys: [null, null],
  },
  {
    what: "that role remapped to another model (issue #1150)",
    deployment: "dflt",
    allowed: ["openai/listed"],
    roles: { default: { editor: "openai/old", planner: "openai/dflt" } },
    edit: { scope: "default", role: "planner", model: "openai/other" },
    jobs: { "gh-default": forge("acme/api"), "gh-editor": forge("acme/api", { model: "role:editor" }) },
    named: [["gh-default", "model-not-allowed"]],
    whys: [null],
  },
  {
    what: "a role removed that listed a listed model's declared fallback, against the pinned catalog (issue #1150)",
    deployment: "default",
    catalog: true,
    roles: { default: { editor: "anthropic/claude-opus-4-8", backup: "anthropic/claude-opus-5" } },
    edit: { scope: "default", role: "backup", remove: true },
    jobs: {
      // anthropic/claude-fable-5 declares claude-opus-4-8 and claude-opus-5 as its server-side fallbacks.
      "cli-fable": cli({ provider: "anthropic", model: "claude-fable-5", models: ["anthropic/claude-fable-5", "anthropic/claude-opus-4-8"] }),
      "gh-editor": forge("acme/api", { model: "role:editor" }),
    },
    named: [["cli-fable", "model-not-allowed"]],
    whys: ["fallback-unlisted"],
  },
  {
    what: "the last role removed, leaving a job's own list that repeats an entry (issue #1150)",
    deployment: "default",
    trigger: { provider: "openai", model: "lit" },
    roles: { default: { planner: "openai/plan" } },
    edit: { scope: "default", role: "planner", remove: true },
    jobs: { "cli-dup": cli({ provider: "openai", model: "old", models: ["openai/old", "openai/old"] }), "cli-one": cli({ provider: "openai", model: "old", models: ["openai/old"] }) },
    named: [["cli-dup", "model-unknown"]],
    whys: ["list-malformed"],
  },
  {
    what: "a scope's first role, on a host whose image predates model roles (issue #1155)",
    deployment: "default",
    trigger: { provider: "openai", model: "lit" },
    roles: {},
    edit: { scope: "default", role: "editor", model: "openai/new" },
    host: { imageCaps: EVERY_TOKEN.filter((token) => !["modelRoles", "loadExclusions"].includes(token)) },
    jobs: { "gh-plain": forge("acme/api", { provider: "openai", model: "plain" }), "gh-excl": forge("acme/api", { provider: "openai", model: "plain", excludeTools: ["bash"] }) },
    named: [["gh-excl", "job-image-model-roles-unsupported"], ["gh-plain", "job-image-model-roles-unsupported"]],
  },
  {
    what: "a scope's first role, on a host whose image has model roles but not the load exclusions (issue #1155)",
    deployment: "default",
    trigger: { provider: "openai", model: "lit" },
    roles: {},
    edit: { scope: "default", role: "editor", model: "openai/new" },
    host: { imageCaps: EVERY_TOKEN.filter((token) => token !== "loadExclusions") },
    jobs: { "gh-plain": forge("acme/api", { provider: "openai", model: "plain" }), "gh-excl": forge("acme/api", { provider: "openai", model: "plain", excludeTools: ["bash"] }) },
    named: [["gh-excl", "job-image-load-exclusions-unsupported"]],
    ran: ["gh-plain"],
  },
  {
    what: "a role moved to a provider the host holds no credential for, beside a job that declares its key (issue #1155)",
    deployment: "default",
    roles: { default: { editor: "openai/old" } },
    edit: { scope: "default", role: "editor", model: "anthropic/new" },
    host: { credProviders: ["openai"] },
    jobs: { "gh-moved": forge("acme/api", { model: "role:editor" }), "gh-declared": forge("acme/api", { model: "role:editor", secrets: { ANTHROPIC_API_KEY: "vault:anthropic" } }) },
    named: [["gh-moved", "provider-unconfigured"]],
    // Its declared key is its credential, so the host's keys are not asked, and it runs.
    ran: ["gh-declared"],
  },
];

/** A fake `docker` whose one image declares `caps`: `image inspect` answers its labels, and nothing else is asked. */
function fakeDocker(caps) {
  return (_cmd, args, opts) => {
    const child = new EventEmitter();
    if (opts?.stdio?.[1] === "pipe") {
      const out = new EventEmitter();
      out.setEncoding = () => {};
      child.stdout = out;
      queueMicrotask(() => out.emit("data", `sha256:${"a".repeat(64)}${FIELD_SEP}1.7.0${FIELD_SEP}<no value>${FIELD_SEP}${caps.join(",")}\n`));
    }
    queueMicrotask(() => child.emit("close", args[0] === "image" ? 0 : 1));
    return child;
  };
}

/**
 * The worker's real processor over a fake Valkey client, reading the map from the file at each pickup, as start.mjs wires it,
 * with the deployment's allowed-model list and, where asked, the pinned catalog as start.mjs hands it the overlay.
 */
function processorOver(paths, deployment, { allowed = null, catalog = false, host = FULL_HOST } = {}) {
  // The pickup's credential gate as start.mjs answers it, over this host's keys: a key the job declares in its run secrets
  // for its provider is its credential (the name before the resolver, a value after it), else the host's.
  const checkProviderCredential = (job, { secrets = null } = {}) => {
    if (job.provider === "anthropic" && Object.hasOwn(job.secrets ?? {}, "ANTHROPIC_API_KEY")) return secrets === null || secrets.ANTHROPIC_API_KEY ? { ok: true, declared: "ANTHROPIC_API_KEY" } : { ok: false };
    return host.credProviders.includes(job.provider) ? { ok: true } : { ok: false, message: "no key" };
  };
  const records = [];
  const fake = { get: async () => null, set: async () => "OK", incr: async () => 1, decr: async () => 0, expire: async () => 1, del: async () => 1, eval: async () => null };
  const passThrough = { resolve: async (data) => ({ data }), refused: async () => {} };
  const processor = makeProcessor({ redis: fake, cancelJob: () => {}, stopContainer: () => {}, now: () => NOW,
    getSettings: () => ({ provider: "openai", model: deployment, maxTurns: 5, dailyCap: 10, concurrency: 3, softHoldPct: null }),
    readModelRoles: () => parseTriggersDocument(nodeFs.readFileSync(paths.triggersPath, "utf8"), paths.triggersPath).modelRoles,
    projects: () => parseProjects(nodeFs.readFileSync(paths.projectsFile, "utf8"), paths.projectsFile),
    recordRun: (row) => records.push(row),
    deps: { now: new Date(NOW), imagePreflight: makeImagePreflight({ image: IMAGE, spawnFn: fakeDocker(host.imageCaps) }), checkProviderCredential, resolveSecrets: async (job) => ({ ok: true, secrets: Object.fromEntries(Object.keys(job.secrets ?? {}).map((name) => [name, "sk-test-parity"])) }),
      subscriptionAuthRequired: async () => false, mintToken: async () => "token", isDefaultBranchProtected: async () => true,
      prepareWorkspace: async () => ({ workspace: "/w", jobDir: "/j" }), stageModelRoleInputs: async () => {}, cleanup: async () => {}, comment: async () => {}, log: () => {},
      watchRuntime: passThrough, answerDraftRuntime: passThrough, runContainer: async () => ({ code: 0, aborted: false }),
      ...(allowed ? { allowedModels: allowed } : {}), ...(catalog ? { checkModelsKnown: (refs) => checkModelsKnown(refs, { readOverlay: () => null }) } : {}) } });
  // A copy of the queued data, never the queue's job object: the processor's deferrals and writes stay off the live queue.
  // `whys` holds each job's last recorded `why`, the run's own word beside its reason.
  const whys = new Map();
  return Object.assign(async (id, data) => {
    try {
      const result = await processor({ id, name: data.kind, attemptsMade: 0, moveToDelayed: async () => {}, data: structuredClone(data) }, "lock", new AbortController().signal);
      whys.set(id, result?.why ?? null);
      return result?.reason ?? "ran";
    } catch (error) { return `threw:${error?.reason ?? error?.name ?? "error"}`; }
  }, { whys });
}

for (const scenario of SCENARIOS) {
  test(`live parity: ${scenario.what}`, { skip, timeout: 60_000 }, async () => {
    const dir = tempDir("model-role-skew-live-");
    const paths = { valkeyUrl: URL_, logsDir: join(dir, "logs"), triggersPath: join(dir, "triggers.json"), projectsFile: join(dir, "projects.json"), settingsFile: join(dir, "settings.json"), globalPiDir: null };
    nodeFs.mkdirSync(paths.logsDir);
    nodeFs.writeFileSync(paths.triggersPath, `${JSON.stringify({ modelRoles: scenario.roles, triggers: [{ on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix", ...(scenario.trigger ?? { model: "role:editor" }) } }] }, null, 2)}\n`);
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
      const row = { ...FULL_HOST, ...scenario.host };
      reader = createFleetReader(paths, { readOnly: true, readLiveHostsFn: async () => ({ hosts: [{ name: host, routes: "true", image: IMAGE, ...row }] }), discoverHostQueuesFn: async () => ({ names: [name], incomplete: null }) });
      const read = [];
      const service = createModelRoleActions({ paths, env: { PI_PROVIDER: "openai", PI_MODEL: scenario.deployment, ...(scenario.allowed ? { PI_ALLOWED_MODELS: scenario.allowed.join(",") } : {}) }, now: () => NOW,
        checkModelsKnown: scenario.catalog ? checkModelsKnown : () => ({ ok: true }),
        readRoleSkew: async (judge) => {
          // Only this test's queue: another test file may hold jobs in the shared queue of the same Valkey meanwhile.
          const waiting = await reader.waiting();
          const got = await reader.modelRoleSkew({ ...waiting, rows: waiting.rows.filter((row) => row.queue === name) }, judge);
          read.push(got);
          return got;
        } });
      // The data as the queue holds it, so the processor runs what the preview judged.
      const queued = Object.fromEntries(await Promise.all(Object.keys(scenario.jobs).map(async (jobId) => [jobId, (await queue.getJob(jobId)).data])));
      const run = processorOver(paths, scenario.deployment, { allowed: scenario.allowed ?? null, catalog: scenario.catalog === true, host: row });
      const before = Object.fromEntries(await Promise.all(Object.entries(queued).map(async ([jobId, data]) => [jobId, await run(jobId, data)])));
      const out = await service.preview(scenario.edit, operator);
      assert.ok(out.plan, JSON.stringify(out));
      assert.deepEqual(await service.apply(out, operator), { ok: true });
      const after = Object.fromEntries(await Promise.all(Object.entries(queued).map(async ([jobId, data]) => [jobId, await run(jobId, data)])));
      assert.equal(read.length, 1, "the preview read the line once, and the confirm not again");
      assert.equal(read[0].incomplete, scenario.incomplete === true, JSON.stringify(read[0]));
      const named = read[0].rows.map((row) => [row.jobId, row.reason]);
      const refusedByTheEdit = Object.keys(queued).filter((id) => !EDIT_REASONS.includes(before[id]) && EDIT_REASONS.includes(after[id])).sort().map((id) => [id, after[id]]);
      assert.deepEqual(named, refusedByTheEdit, JSON.stringify({ before, after }));
      assert.deepEqual(named, scenario.named, "the cases this scenario is for");
      // The why the sentence gives is the processor's own, where it records one.
      for (const row of read[0].rows) assert.equal(row.why ?? null, run.whys.get(row.jobId), row.jobId);
      for (const id of scenario.ran ?? []) assert.equal(after[id], "ran", id);
      if (scenario.whys) assert.deepEqual(read[0].rows.map((row) => row.why ?? null), scenario.whys);
      assert.ok(read[0].rows.every((row) => row.queue === name));
      for (const [id, reason] of named) assert.match(out.summary.join("\n"), new RegExp(`\\b${id} as ${reason} ${reason.startsWith("model-") ? "\\(" : `\\(on ${host}\\)`}`));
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
