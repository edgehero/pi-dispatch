// Issue #1108: the paid model pool check as a job. Its bound against the runner's own, the queue reference, the pickup
// that rebuilds the job from the triggers file, its empty workspace, its record, the planner both callers share, and
// doctor's `--check-pools`.
import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { getBuiltinModels, getBuiltinProviders } from "@earendil-works/pi-ai/providers/all";
import { callCostBound } from "../../image/runner/src/usage-meter.mjs";
import { MODEL_POOL_CHECK_PROMPT } from "../../image/runner/src/model-pool-check.mjs";
import { checkCallBoundMicros, MAX_TOKENS_UNSENT_APIS, MODEL_POOL_CHECK_CONTEXT_BYTES, MODEL_POOL_CHECK_MAX_TOKENS } from "../src/model-catalog.mjs";
import { enqueueModelPoolCheckJob } from "../src/queue.mjs";
import { makeModelPoolCheckRuntime, prepareModelPoolCheck } from "../src/model-pool-check-runtime.mjs";
import { isModelPoolCheck, modelPoolCheckRefOf, planPoolCheck, poolRowDigest } from "../src/model-pool-checks.mjs";
import { buildRecord } from "../src/run-history.mjs";
import { capFlag, planPools, runCheckPools } from "../src/model-pool-check-cli.mjs";
import { TRIGGERS_FILE_VERSION } from "../src/triggers.mjs";
import { neverOnCredit } from "../src/plan-credit.mjs";

const RUNNER_METER = readFileSync(new URL("../../image/runner/src/usage-meter.mjs", import.meta.url), "utf8");

test("a check's bound is never below the runner's own for its one call, on every builtin chat model, and close to it where the cap travels", () => {
	const context = { systemPrompt: MODEL_POOL_CHECK_PROMPT.systemPrompt, messages: [{ role: "user", content: MODEL_POOL_CHECK_PROMPT.user, timestamp: 1_800_000_000_000 }] };
	assert.ok(Buffer.byteLength(JSON.stringify(context)) < MODEL_POOL_CHECK_CONTEXT_BYTES / 4, "the bound's request allowance covers the request with room");
	let judged = 0;
	let tight = 0;
	for (const provider of getBuiltinProviders()) {
		for (const model of getBuiltinModels(provider)) {
			const runner = callCostBound("stream", model, context, { maxTokens: MODEL_POOL_CHECK_MAX_TOKENS }, {});
			const said = checkCallBoundMicros(model);
			if (runner === Infinity) continue;
			judged += 1;
			assert.ok(said !== null && said >= runner, `${provider}/${model.id}: ${said} >= ${runner}`);
			if (said <= runner * 1.5 + 1) tight += 1;
		}
	}
	assert.ok(judged > 100, `the walk reached the catalog (${judged})`);
	assert.ok(tight > judged / 2, `most bounds are close to the runner's (${tight} of ${judged})`);
	const unsent = RUNNER_METER.match(/const MAX_TOKENS_UNSENT_APIS = new Set\(\[([^\]]*)\]\)/)?.[1];
	assert.deepEqual(JSON.parse(`[${unsent}]`), [...MAX_TOKENS_UNSENT_APIS], "the copied list is the runner's");
	assert.equal(checkCallBoundMicros({ api: "anthropic-messages", cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, maxTokens: 1000 }), 0, "a zero-rated model costs nothing");
	assert.equal(checkCallBoundMicros({ api: "anthropic-messages", cost: { input: "x" }, maxTokens: 1000 }), null);
	const sample = { api: "anthropic-messages", cost: { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 }, maxTokens: 64000 };
	assert.equal(checkCallBoundMicros(sample), Math.ceil((8192 + 2048) * 6.25 + 16 * 25), "the guard's rule: (bytes + overhead) x dearest input + 16 x output");
	assert.equal(checkCallBoundMicros({ ...sample, api: undefined }), Math.ceil((8192 + 2048) * 6.25 + 64000 * 25), "an api-less overlay model holds its whole limit");
});

const ref = { index: 3, candidate: "anthropic/claude-opus-5-5", rowDigest: "a".repeat(64), capMicros: 50_000 };

test("the queue reference carries four fields, one attempt and the caller's id, and refuses anything else", async () => {
	const added = [];
	const queue = { add: async (...args) => { added.push(args); } };
	assert.equal(await enqueueModelPoolCheckJob(queue, ref, { jobId: `model-pool-check-${"b".repeat(32)}-0` }), `model-pool-check-${"b".repeat(32)}-0`);
	assert.deepEqual(added[0][1], { kind: "model-pool-check", modelPoolCheck: ref });
	assert.equal(added[0][2].attempts, 1);
	for (const [bad, opts] of [[{ ...ref, index: -1 }, {}], [{ ...ref, candidate: "nope" }, {}], [{ ...ref, rowDigest: "x" }, {}], [{ ...ref, capMicros: 0 }, {}], [ref, { jobId: "other" }]]) {
		await assert.rejects(enqueueModelPoolCheckJob(queue, bad, { jobId: `model-pool-check-${"b".repeat(32)}-0`, ...opts }), /invalid model pool check reference/);
	}
	assert.deepEqual(modelPoolCheckRefOf({ ...ref }), ref);
	assert.equal(modelPoolCheckRefOf({ ...ref, extra: 1 }), null);
	assert.ok(isModelPoolCheck({ kind: "model-pool-check" }) && isModelPoolCheck({ kind: "local", purpose: "model-pool-check" }) && !isModelPoolCheck({ kind: "local" }));
});

function triggersFile(rows) {
	const root = tempDir("pool-check-");
	const path = join(root, "triggers.json");
	writeFileSync(path, JSON.stringify({ version: TRIGGERS_FILE_VERSION, triggers: rows }));
	return { root, path };
}
const pool = ["anthropic/claude-opus-5-5", "openrouter/deepseek/deepseek-chat"];
const row = (run = {}) => ({ on: { type: "label", any: ["pi:pool"] }, run: { kind: "github", flow: "deliver", models: pool, modelSelection: { strategy: "random", candidates: pool }, maxCostUsd: "2", ...run } });

test("at pickup a check is rebuilt from the row as it stands: one model, one turn, nothing loaded, the provider's key alone", async () => {
	const rows = [row(), row({ secrets: { ANTHROPIC_API_KEY: "op://ci/anthropic", DEPLOY_TOKEN: "op://ci/deploy" }, secretsProfile: "ci", image: "pi-job:custom", backend: "podman" })];
	const { path } = triggersFile(rows);
	const raw = JSON.parse(readFileSync(path, "utf8")).triggers;
	const runtime = makeModelPoolCheckRuntime({ triggersPath: path, providerKeyNames: (p) => (p === "anthropic" ? ["ANTHROPIC_API_KEY"] : []) });
	const got = await runtime.resolve({ kind: "model-pool-check", modelPoolCheck: { ...ref, index: 1, rowDigest: poolRowDigest(raw[1]) } });
	assert.deepEqual(JSON.parse(JSON.stringify(got.data)), { kind: "local", purpose: "model-pool-check", provider: "anthropic", model: "claude-opus-5-5", models: ["anthropic/claude-opus-5-5"], maxCostUsd: "0.05", maxTurns: 1, packages: false, github: false, image: "pi-job:custom", backend: "podman", secrets: { ANTHROPIC_API_KEY: "op://ci/anthropic" }, secretsProfile: "ci", modelPoolCheck: { ...ref, index: 1, rowDigest: poolRowDigest(raw[1]) } });
	assert.equal(got.data.modelSelection, undefined, "no draw");
	assert.equal(neverOnCredit(got.data), true, "a plan's included credit pays for no check");
	assert.deepEqual(got.data.modelPoolCheck.input, { version: 1, model: { provider: "anthropic", id: "claude-opus-5-5" } });
	// A deferral persists the resolved wrapper: rebuilt again from the narrow reference, the input never trusted from the queue.
	const again = await runtime.resolve(JSON.parse(JSON.stringify(got.data)));
	assert.deepEqual(again.data.modelPoolCheck.input, got.data.modelPoolCheck.input);
	// Stale: a row that changed, a candidate not in the pool, a row that is gone.
	for (const data of [{ kind: "model-pool-check", modelPoolCheck: { ...ref, index: 1 } }, { kind: "model-pool-check", modelPoolCheck: { ...ref, index: 0, candidate: "openai/gpt-5", rowDigest: poolRowDigest(raw[0]) } }, { kind: "model-pool-check", modelPoolCheck: { ...ref, index: 9, rowDigest: poolRowDigest(raw[0]) } }, { kind: "model-pool-check", modelPoolCheck: { ...ref, extra: 1 } }]) {
		assert.deepEqual((await runtime.resolve(data)).result, { outcome: "policy", reason: "model-pool-check-stale", budgetReserved: false }, JSON.stringify(data));
	}
	// One whose automation is switched off is checked as it stands: a person asks whether its models answer first (issue #1359).
	const off = { ...rows[0], off: true };
	const switched = makeModelPoolCheckRuntime({ triggersPath: path, readFile: () => JSON.stringify({ version: TRIGGERS_FILE_VERSION, triggers: [off] }), providerKeyNames: () => [] });
	assert.equal((await switched.resolve({ kind: "model-pool-check", modelPoolCheck: { ...ref, index: 0, rowDigest: poolRowDigest(off) } })).data?.model, "claude-opus-5-5");
	// A triggers file a newer release wrote waits for this host's upgrade.
	const newer = makeModelPoolCheckRuntime({ triggersPath: path, readFile: () => JSON.stringify({ version: 999, triggers: rows }) });
	assert.deepEqual(await newer.resolve({ kind: "model-pool-check", modelPoolCheck: ref }), { newer: "the triggers file" });
});

test("a check's workspace is empty and read-only, its input in /job, and its record names the reference and stays out of workload rates", async () => {
	const root = tempDir("pool-check-prep-");
	const job = { modelPoolCheck: Object.defineProperty({ ...ref }, "input", { value: { version: 1, model: { provider: "anthropic", id: "claude-opus-5-5" } } }) };
	const prepared = prepareModelPoolCheck(job, { jobDir: root });
	assert.equal(prepared.workspaceReadOnly, true);
	assert.deepEqual(JSON.parse(readFileSync(join(root, "model-pool-check.json"), "utf8")), { version: 1, model: { provider: "anthropic", id: "claude-opus-5-5" } });
	assert.equal(readFileSync(join(root, "prompt.md"), "utf8"), "");
	assert.ok(existsSync(join(root, "workspace")) && existsSync(join(root, "outbox")));
	assert.deepEqual(prepareModelPoolCheck({ modelPoolCheck: { ...ref } }, { jobDir: root }), { outcome: "policy", reason: "model-pool-check-stale", budgetReserved: false });
	const at = { startedAt: "2026-12-04T10:00:00.000Z", endedAt: "2026-12-04T10:00:02.000Z" };
	const resolved = buildRecord({ job: { id: "model-pool-check-x-0", data: { kind: "local", purpose: "model-pool-check", provider: "anthropic", model: "claude-opus-5-5", modelPoolCheck: ref } }, result: { outcome: "completed", exitCode: 0 }, ...at });
	assert.equal(resolved.purpose, "model-pool-check");
	assert.deepEqual(resolved.modelPoolCheck, { index: 3, candidate: "anthropic/claude-opus-5-5", rowDigest: "a".repeat(64) }, "the cap is not kept");
	const refused = buildRecord({ job: { id: "model-pool-check-x-1", data: { kind: "model-pool-check", modelPoolCheck: ref } }, result: { outcome: "policy", reason: "model-pool-check-stale" }, ...at });
	assert.equal(refused.kind, null, "a reference is no forge or local kind");
	assert.equal(refused.purpose, "model-pool-check");
	assert.equal(buildRecord({ job: { id: "gh-1", data: { kind: "github" } }, result: { outcome: "completed" }, ...at }).purpose, undefined);
});

test("issue #1683: a shared pool is checked for the automation that names it, and a model only its review draws on the worker's own key", async () => {
	const modelPools = { default: { strong: { candidates: ["anthropic/claude-opus-5-5"] }, reviewers: { candidates: ["anthropic/claude-haiku-5-5"] } }, ops: { strong: { candidates: ["openai/gpt-5"] } } };
	const rows = [row({ modelSelection: { strategy: "random", pool: "strong" }, models: undefined, review: { flow: "review", pool: "reviewers", maxCostUsd: "0.1" }, secrets: { ANTHROPIC_API_KEY: "op://ci/anthropic" }, secretsProfile: "ci" })];
	const catalog = { boundModelOf: () => ({}), checkCallBoundMicros: () => 1_000, builtinModel: () => ({}), candidatesOf: () => [] };
	const [plan] = planPools(rows, { modelPools, capMicros: null, env: {}, declaredKeyName: () => null, ...catalog });
	assert.deepEqual(plan.plan.calls.map((c) => c.ref), ["anthropic/claude-opus-5-5", "openai/gpt-5", "anthropic/claude-haiku-5-5"]);
	assert.deepEqual(planPools(rows, { capMicros: null, env: {}, declaredKeyName: () => null, ...catalog }), [], "a name nobody has holds no model to check");
	const text = (pools) => JSON.stringify({ version: TRIGGERS_FILE_VERSION, modelPools: pools, triggers: rows });
	const resolve = (candidate, pools = modelPools) => makeModelPoolCheckRuntime({ triggersPath: "/t.json", readFile: () => text(pools), providerKeyNames: () => ["ANTHROPIC_API_KEY"] }).resolve({ kind: "model-pool-check", modelPoolCheck: { ...ref, index: 0, candidate, rowDigest: poolRowDigest(JSON.parse(text(pools)).triggers[0]) } });
	const work = (await resolve("anthropic/claude-opus-5-5")).data;
	assert.deepEqual([work.model, Object.keys(work.secrets ?? {})], ["claude-opus-5-5", ["ANTHROPIC_API_KEY"]]);
	const review = (await resolve("anthropic/claude-haiku-5-5")).data;
	assert.deepEqual([review.model, review.secrets], ["claude-haiku-5-5", undefined]);
	assert.equal((await resolve("anthropic/claude-opus-5-5", { default: { strong: { candidates: ["openai/gpt-5"] } } })).result.reason, "model-pool-check-stale", "a model a person took out since is not paid for");
});

test("the planner both callers share: what a free read settles, what the cap cannot bound, and a blank cap's least amount", () => {
	const bounds = { a: 41_234, b: 2_000, c: null, d: 900_000 };
	const plan = planPoolCheck(["p/a", "p/b", "p/c", "q/s"], { settled: (r) => (r === "q/s" ? "its free key read already says: Can run" : null), boundOf: (r) => bounds[r.slice(2)] });
	assert.equal(plan.capMicros, 50_000, "the largest bound, up to the cent");
	assert.deepEqual(plan.calls.map((c) => c.ref), ["p/a", "p/b"]);
	assert.deepEqual(plan.left, ["p/c is left out: its price or output limit is not known here, so no capped call can be bounded", "q/s is left out: its free key read already says: Can run"], "in the pool's order");
	const capped = planPoolCheck(["p/a", "p/b"], { capMicros: 10_000, boundOf: (r) => bounds[r.slice(2)] });
	assert.deepEqual(capped.calls.map((c) => c.ref), ["p/b"]);
	assert.deepEqual(capped.left, ["p/a is left out: its one call needs up to $0.041234, above this $0.01 cap"]);
	assert.equal(planPoolCheck(["p/b"], { boundOf: () => 1 }).capMicros, 10_000, "at least a cent");
	assert.match(planPoolCheck(["p/d", "p/e"], { boundOf: (r) => (r === "p/d" ? 1_500_000 : 1) }).refusal, /more than \$1\.00/);
});

test("doctor --check-pools needs --cap-usd, at most a dollar, and plans each row as the console does", () => {
	assert.match(capFlag(["--check-pools"]).problem, /--cap-usd <amount>/);
	assert.match(capFlag(["--check-pools", "--cap-usd", "abc"]).problem, /dollar amount/);
	assert.match(capFlag(["--cap-usd=2"]).problem, /at most \$1\.00/);
	assert.deepEqual(capFlag(["--check-pools", "--cap-usd", "0.05"]), { micros: 50_000 });
	assert.deepEqual(capFlag(["--cap-usd=0.10"]), { micros: 100_000 });
	const rows = [row(), row({ worker: "mini1", secrets: { OPENROUTER_API_KEY: "op://ci/or" } }), { on: { type: "label" }, run: { kind: "github", flow: "x" } }];
	const catalog = { builtinModel: () => ({ api: "anthropic-messages", cost: { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 }, maxTokens: 64000 }), boundModelOf: ({ provider, id }, { builtinModel }) => builtinModel(provider, id), checkCallBoundMicros };
	const plans = planPools(rows, { capMicros: null, env: { OPENROUTER_API_KEY: "sk-or-x" }, ...catalog, declaredKeyName: (job) => (job.secrets?.OPENROUTER_API_KEY ? "OPENROUTER_API_KEY" : null), candidatesOf: () => ["OPENROUTER_API_KEY"] });
	assert.deepEqual(plans.map((p) => [p.index, p.queue]), [[0, "pi-jobs"], [1, "pi-jobs@mini1"]], "where the row's jobs go; a row with no pool is no plan");
	assert.deepEqual(plans[0].plan.calls.map((c) => c.ref), ["anthropic/claude-opus-5-5"], "the worker's own OpenRouter key is doctor's free read's");
	assert.match(plans[0].plan.left[0], /doctor's free key read above speaks for it/);
	assert.deepEqual(plans[1].plan.calls.map((c) => c.ref), pool, "a run.secrets key no free read can speak for is called");
});

test("doctor --check-pools queues one reference per call, reads each result from the run mirror and says each line", async () => {
	const { root, path } = triggersFile([row({ worker: "mini1" })]);
	const added = [];
	const records = new Map();
	let out = "";
	const deps = {
		deploymentEnv: () => ({ env: { PI_TRIGGERS_FILE: path } }),
		randomHex: () => "c".repeat(32),
		connection: {},
		makeQueue: (_c, { name }) => ({ name, add: async (n, data, opts) => { added.push({ name, data, opts }); records.set(opts.jobId, data); }, close: async () => {} }),
		catalog: { builtinModel: (p) => (p === "anthropic" ? { api: "anthropic-messages", cost: { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 }, maxTokens: 64000 } : { api: "openai-completions", cost: { input: 0.3, output: 1, cacheRead: 0, cacheWrite: 0 }, maxTokens: 8000, compat: { maxTokensField: "max_tokens" } }), boundModelOf: ({ provider, id }, { builtinModel }) => builtinModel(provider, id), checkCallBoundMicros },
		redis: { get: async (key) => {
			const id = key.slice("runs:rec:".length);
			const data = records.get(id);
			if (!data) return null;
			const ok = data.modelPoolCheck.candidate.startsWith("anthropic");
			return JSON.stringify({ jobId: id, outcome: ok ? "completed" : "failed", reason: ok ? undefined : "provider-auth-refused", endedAt: "2026-12-04T10:00:00.000Z", host: "mini1", purpose: "model-pool-check", modelPoolCheck: { index: 0, candidate: data.modelPoolCheck.candidate, rowDigest: data.modelPoolCheck.rowDigest }, tokens: { cost: 0.0004 } });
		} },
	};
	const code = await runCheckPools(["--check-pools", "--cap-usd", "0.10"], { PI_TRIGGERS_FILE: path }, { cwd: root, write: (s) => (out += s), writeErr: (s) => (out += s), sleep: async () => {}, deps });
	assert.equal(code, 1, "one candidate cannot run");
	assert.deepEqual(added.map((a) => [a.name, a.data.modelPoolCheck.candidate, a.opts.jobId]), [["pi-jobs@mini1", pool[0], `model-pool-check-${"c".repeat(32)}-0`], ["pi-jobs@mini1", pool[1], `model-pool-check-${"c".repeat(32)}-1`]]);
	assert.ok(added.every((a) => a.data.modelPoolCheck.capMicros === 100_000));
	assert.match(out, /✓ Row 1: anthropic\/claude-opus-5-5: Answered one call\. Paid check on mini1, 4 Dec, 10:00 UTC, \$0\.0004\./);
	assert.match(out, /✗ Row 1: openrouter\/deepseek\/deepseek-chat: Cannot run: the check call ended provider-auth-refused/);
	// No result within the wait: said, and the exit says so.
	let late = "";
	const clock = [0, 1, 700_000];
	const waited = await runCheckPools(["--check-pools", "--cap-usd=0.10"], {}, { cwd: root, write: (s) => (late += s), writeErr: (s) => (late += s), sleep: async () => {}, now: () => clock.shift() ?? 700_000, deps: { ...deps, redis: { get: async () => null } } });
	assert.equal(waited, 1);
	assert.match(late, /no result within the wait/);
	// One in line already is the one that is waited for: it says so, and reads that one's result.
	let had = "";
	const line = { ...deps, makeQueue: () => ({ add: async (name, data, opts) => ({ id: data.modelPoolCheck.candidate === pool[0] ? "model-pool-check-there" : opts.jobId }), close: async () => {} }) };
	const asked = [];
	await runCheckPools(["--check-pools", "--cap-usd", "0.10"], {}, { cwd: root, write: (s) => (had += s), writeErr: (s) => (had += s), sleep: async () => {}, now: () => (asked.length < 2 ? 0 : 700_000), deps: { ...line, redis: { get: async (key) => { asked.push(key); return null; } } } });
	assert.match(had, /Queued 1 check; 1 was in line or running already, with the cap it was queued with; waiting up to/);
	assert.deepEqual(asked, ["runs:rec:model-pool-check-there", `runs:rec:model-pool-check-${"c".repeat(32)}-1`]);
	// No cap, nothing queued.
	added.length = 0;
	assert.equal(await runCheckPools(["--check-pools"], {}, { cwd: root, write: () => {}, writeErr: () => {}, deps }), 2);
	assert.equal(added.length, 0);
	// Issue #1359: an automation a person named is said by that name, with the row the Models page counts.
	const named = triggersFile([{ name: "Frontend fixes", ...row({ worker: "mini1" }) }]);
	let called = "";
	await runCheckPools(["--check-pools", "--cap-usd", "0.10"], {}, { cwd: named.root, write: (s) => (called += s), writeErr: (s) => (called += s), sleep: async () => {}, deps: { ...deps, deploymentEnv: () => ({ env: { PI_TRIGGERS_FILE: named.path } }) } });
	assert.match(called, /✓ Frontend fixes \(row 1\): anthropic\/claude-opus-5-5: Answered one call/);
});

test("BY SHAPE: a check's provider failure writes no cooldown, and every other job's still does (issue #1108)", () => {
	// The cooldown is written at one site of the processor's settle; a check informs and never takes its candidate out. Nor does a refusal that
	// closed the credit of a plan (issue #1606), which says nothing of the model.
	const index = readFileSync(new URL("../src/index.mjs", import.meta.url), "utf8");
	const sites = [...index.matchAll(/=> markModelCooldown\(/g)];
	assert.equal(sites.length, 1, "one site");
	const line = index.slice(index.lastIndexOf("\n", sites[0].index), index.indexOf("\n", sites[0].index));
	assert.match(line, /if \(r\.providerFailure && !others && !effectiveJob\.modelPoolCheck && !closesCredit\) await step\(\(\) => markModelCooldown\(/);
	assert.match(index, /if \(isModelPoolCheck\(job\.data\)\) \{\n\t+if \(!deps\.modelPoolCheckRuntime\) return \{ outcome: "policy", reason: "model-pool-check-unavailable", budgetReserved: false \};/);
});
