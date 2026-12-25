// Issue #1619: a fork of a run whose automation draws its model from a pool. It has one model, the one the run drew or one a person picks
// off the pool; the worker takes it, where it refused every one before; and a pool that changed in the meantime still refuses it.
import test from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeCheckForkPolicy } from "@edgehero/pi-dispatch/fork-policy";
import { sanitizeJobId } from "@edgehero/pi-dispatch/run-history";
import { TRIGGERS_FILE_VERSION } from "@edgehero/pi-dispatch/triggers";
import { pickupModelPrecheck } from "../../worker/src/model-roles.mjs";
import { makeCheckWaitSkew } from "@edgehero/pi-dispatch/triggers-file";
import { makeCheckModelSelectionPolicy } from "../../worker/src/model-selection-policy.mjs";
import { makeSubscriptionRuntime } from "../../worker/src/subscription-runtime.mjs";
import { judgeRerun } from "../src/job-actions.mjs";
import { enqueueRunFork, forkFormOf, judgeFork, planRunFork } from "../src/run-fork.mjs";
import { FORK_WHY, runActionsPanel } from "../src/console/panels/run-actions.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const NOW = Date.parse("2026-12-24T12:00:00Z");
const HAIKU = "anthropic/claude-haiku-4-5", MINI = "openai/gpt-5-mini", SONNET = "anthropic/claude-sonnet-4-5";
const pool = (candidates = [HAIKU, MINI], over = {}) => ({ name: "Triage", on: { type: "label", any: ["pi:triage"] }, run: { kind: "github", flow: "triage", models: [HAIKU, MINI, SONNET], modelSelection: { strategy: "random", candidates }, maxCostUsd: "2", ...over } });
const DATA = { kind: "github", repo: "acme/web", flow: "triage", target: { type: "issue", number: 7 }, trigger: { matched: { index: 0, type: "label", label: "pi:triage" } }, modelSelection: { strategy: "random", candidates: [HAIKU, MINI] } };

/** The real planner over a triggers file, a run's record and its retained job. */
function world({ drew = { provider: "openai", model: "gpt-5-mini" }, entry = pool(), env = {} } = {}) {
  const logsDir = tempDir("pd-1619-");
  const triggersPath = join(logsDir, "triggers.json");
  const write = (e) => writeFileSync(triggersPath, JSON.stringify({ version: TRIGGERS_FILE_VERSION, triggers: [e] }));
  write(entry);
  const record = { jobId: "gh-1", kind: "github", repo: "acme/web", flow: "triage", triggerIndex: 0, triggerType: "label", target: "acme/web#7", outcome: "completed", startedAt: new Date(NOW - 60_000).toISOString(), endedAt: new Date(NOW).toISOString(), ...drew };
  writeFileSync(join(logsDir, `${sanitizeJobId("gh-1")}.json`), JSON.stringify(record));
  const deps = {
    url: "redis://x", logsDir, triggersPath, env: { PI_PROVIDER: "anthropic", PI_MODEL: "claude-opus-4-5", ...env }, now: () => NOW + 1000, parseConnectionFn: () => ({}), localRepoProblemFn: () => null, gitDirtyFn: () => false,
    redisFn: () => ({ on() {}, async smembers() { return []; }, async scan() { return ["0", []]; }, async exists() { return 0; }, async get() { return null; }, disconnect() {} }),
    queueFn: (_c, { name }) => ({ name, getJob: async () => ({ id: "gh-1", data: DATA }), getJobs: async () => [], close: async () => {} }),
    readSource: async () => ({ ok: true, manifest: { sourceDigest: "a".repeat(64), sessionKey: "c".repeat(32) } }),
  };
  const plan = (over = {}) => planRunFork({ ...deps, jobId: "gh-1", entry: "e1", ...over });
  const form = async () => {
    const judged = await judgeRerun({ record, data: DATA, triggersPath, env: deps.env, now: deps.now });
    return forkFormOf(judged, await judgeFork(judged, { triggersPath, env: deps.env }), { env: deps.env });
  };
  return { deps, plan, form, write, triggersPath };
}

test("a fork of a pool run has the model the run drew, holds what that model costs, and passes every check of its model the worker makes at pickup (#1619)", async () => {
  const w = world();
  const { plan, refusal } = await w.plan();
  assert.equal(refusal, undefined);
  assert.deepEqual([plan.job.provider, plan.job.model, plan.job.modelSelection, plan.job.modelSelectionGeneration], ["openai", "gpt-5-mini", undefined, undefined]);
  assert.deepEqual([plan.runFields.model, plan.runFields.modelSelection, plan.drawn], [MINI, undefined, undefined], "the preview names that one model, and no pool");
  assert.deepEqual([plan.job.models, plan.reserve.capMicros, plan.job.maxCostUsd], [[MINI], 2_000_000, "2.00"]);
  // The worker's own checks over the job as it is queued. The pool beside the model is what it refused.
  const job = { ...plan.job, kind: "github" };
  assert.deepEqual(pickupModelPrecheck(job), { pass: true });
  assert.deepEqual(pickupModelPrecheck({ ...job, modelSelection: DATA.modelSelection }), { refused: "model-selection-policy-changed" });
  assert.deepEqual(makeCheckModelSelectionPolicy({ triggersPath: w.triggersPath })(job), { ok: true });
  // What its trigger authored and it does not carry: the pool, left out on purpose. A job of the trigger's own without it is one that lost it.
  const skew = makeCheckWaitSkew({ triggersPath: w.triggersPath });
  assert.deepEqual([await skew(job), await skew({ ...job, fork: undefined })], [{ ok: true }, { skewed: true, field: "modelSelection" }]);
  assert.deepEqual(await skew({ ...job, models: undefined }), { skewed: true, field: "models" }, "and a fork that lost anything else is refused");
  const forkPolicy = makeCheckForkPolicy({ triggersPath: w.triggersPath });
  assert.deepEqual(forkPolicy(job), { ok: true });
  // The pool changed between the preview and the pickup: the fork is refused there, and at a Confirm.
  w.write(pool([HAIKU, SONNET]));
  assert.deepEqual(forkPolicy(job), { refused: "fork-trigger-changed" });
  const queued = [];
  // The queue here says nothing of the run itself, as its preview said too.
  const confirm = () => enqueueRunFork(plan, { ...w.deps, goesOnUnread: true, enqueueFn: async (p) => { queued.push(p); return { ok: true }; } });
  assert.match((await confirm()).refusal, /openai\/gpt-5-mini is not one its automation may draw/);
  assert.deepEqual(queued, []);
  // One it still holds passes the pool, and the changed automation refuses it all the same.
  w.write(pool([HAIKU, MINI, SONNET]));
  assert.match((await confirm()).refusal, /changed since the preview/);
  w.write(pool());
  assert.deepEqual(await confirm(), { ok: true });
  assert.deepEqual(queued, [plan], "the unchanged one alone");
});

test("a fork of a pool run that mixes a plan's model with an API key's starts on either, as the pool's own draw does (#1619)", async () => {
  const w = world({ entry: pool([HAIKU, MINI], { auxiliaryModels: [SONNET] }) });
  const auth = { check: async (provider) => ({ ok: true, managed: provider === "anthropic", provider, ...(provider === "anthropic" ? { connectionId: "plan", adapter: "pi-anthropic-oauth@0.3.6", accountGroup: "g", generation: 1 } : {}) }) };
  const runtime = makeSubscriptionRuntime({ auth, quota: { admit: async () => ({ ok: true }) }, lookup: () => ({ api: "a", baseUrl: "https://x.example" }), packageRootFor: () => ({ root: "/x", digest: "d" }) });
  const check = async (job) => { const { ok, reason = null } = await runtime.check({ ...job, maxCostMicros: 2_000_000 }); return { ok, reason }; };
  for (const [ref, picked] of [[MINI, {}], [HAIKU, { provider: "anthropic", model: "claude-haiku-4-5" }]]) {
    const { plan, refusal } = await w.plan(picked);
    assert.equal(refusal, undefined);
    assert.deepEqual([plan.job.models, plan.runFields.models], [[ref, SONNET], [ref, SONNET]], "itself and the auxiliary model, and not the rest of the pool");
    assert.deepEqual(await check(plan.job), { ok: true, reason: null }, ref);
    assert.deepEqual(await check({ ...plan.job, models: [HAIKU, MINI, SONNET] }), { ok: false, reason: "auth-mixed-billing" }, "with the whole pool it was refused");
  }
});

test("a model picked for a fork of a pool run is one of the pool the allowed list still holds, and any other is refused in the preview (#1619)", async () => {
  const w = world();
  assert.equal((await w.plan({ provider: "anthropic", model: "claude-haiku-4-5" })).plan.job.model, "claude-haiku-4-5");
  // On the automation's allowed list, and not in its pool.
  assert.equal((await w.plan({ provider: "anthropic", model: "claude-sonnet-4-5" })).refusal, `Pick the model the fork runs on: ${SONNET} is not one its automation may draw. It can be ${HAIKU}, ${MINI}. Nothing was queued`);
  assert.match((await w.plan({ model: "claude-haiku-4-5" })).refusal, /openai\/claude-haiku-4-5 is not one its automation may draw/, "a model alone goes with the drawn one's provider");
  // The deployment's list, where the automation has none of its own.
  const listed = world({ entry: pool([HAIKU, MINI], { models: undefined }), env: { PI_ALLOWED_MODELS: HAIKU } });
  assert.match((await listed.plan()).refusal, /the run drew openai\/gpt-5-mini, which its automation may no longer draw\. It can be anthropic\/claude-haiku-4-5\. Nothing was queued/);
  assert.equal((await listed.plan({ provider: "anthropic", model: "claude-haiku-4-5" })).plan.job.provider, "anthropic");
  const none = world({ entry: pool([HAIKU, MINI], { models: undefined }), env: { PI_ALLOWED_MODELS: SONNET } });
  assert.deepEqual([(await none.plan()).refusal, await none.form()], ["fork-pool-not-allowed", { refusal: "fork-pool-not-allowed" }]);
  assert.ok(Object.hasOwn(FORK_WHY, "fork-pool-not-allowed"));
});

test("the fork form of a pool run shows the drawn model, and asks for one where the record does not say or the pool no longer holds it (#1619)", async () => {
  const drew = await world().form();
  assert.deepEqual([drew.model, drew.models, drew.listed, drew.reserve.capMicros], [MINI, [HAIKU, MINI], true, 2_000_000]);
  assert.equal(JSON.stringify(drew).includes("random"), false, "what it holds is worked out for that one model, not for a draw");
  assert.equal(drew.reserve.pool, undefined);
  const unsaid = world({ drew: {} });
  assert.deepEqual(await unsaid.form(), { model: null, models: [HAIKU, MINI], listed: false, reserve: null });
  assert.equal((await unsaid.plan()).refusal, `Pick the model the fork runs on: its automation draws one of several models, and the run's record does not say which it drew. It can be ${HAIKU}, ${MINI}. Nothing was queued`);
  assert.equal((await unsaid.plan({ provider: "openai", model: "gpt-5-mini" })).plan.job.model, "gpt-5-mini");
  const page = (fork) => String(runActionsPanel({ page: "run", role: "operator", readOnly: false, query: { id: "gh-1" }, env: {}, now: NOW, data: {
    now: NOW, run: { record: { jobId: "gh-1", kind: "github", outcome: "completed", startedAt: new Date(NOW - 60_000).toISOString(), endedAt: new Date(NOW).toISOString() } }, chat: { state: "finished" }, forkPoints: { ok: true, entries: [{ id: "a1", type: "message", positions: ["before"] }] },
    rerunCheck: { ok: true, kind: "forge", model: null, pool: 2, reserve: null, fork },
  } }));
  const field = (markup, name) => new RegExp(`<input id="fork-${name}"[^>]*>`).exec(markup)[0];
  const known = page(drew), asks = page(await unsaid.form()), gone = page(await world({ drew: { provider: "openai", model: "old" } }).form());
  assert.ok(known.includes(`One of ${HAIKU}, ${MINI}.`) && /placeholder="gpt-5-mini"/.test(field(known, "model")) && !/ required/.test(field(known, "model")));
  assert.ok(asks.includes(`Its automation draws one of several models, and this run does not say which it drew. Pick one: ${HAIKU}, ${MINI}.`) && / required/.test(field(asks, "model")) && / required/.test(field(asks, "provider")), asks);
  assert.ok(gone.includes(`Its automation no longer lists openai/old. Pick one: ${HAIKU}, ${MINI}.`));
});

test("a fork of a run without a pool is planned as it was: the automation's model or the deployment's, whatever the record says it ran on (#1619)", async () => {
  const entry = (run) => ({ name: "Triage", on: { type: "label", any: ["pi:triage"] }, run: { kind: "github", flow: "triage", maxCostUsd: "2", ...run } });
  const ofDeployment = (await world({ entry: entry({}) }).plan()).plan;
  assert.deepEqual([ofDeployment.job.provider, ofDeployment.job.model, ofDeployment.drawn], ["anthropic", "claude-opus-4-5", undefined]);
  const own = (await world({ entry: entry({ provider: "anthropic", model: "claude-haiku-4-5", models: [HAIKU] }) }).plan()).plan;
  assert.deepEqual([own.job.model, own.job.models], ["claude-haiku-4-5", [HAIKU]]);
  assert.equal((await world({ entry: entry({ provider: "anthropic", model: "claude-haiku-4-5", models: [HAIKU] }) }).plan({ provider: "openai", model: "gpt-5-mini" })).refusal, "model-not-allowed");
});
