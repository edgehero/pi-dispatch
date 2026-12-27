import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { makeProcessor } from "../src/index.mjs";
import { makeReadModelPools } from "../src/model-pools-file.mjs";
import { makeCheckModelSelectionPolicy } from "../src/model-selection-policy.mjs";
import { armModelSelection, identityForModelSelection, readModelSelection } from "../src/model-selection-state.mjs";
import { InfraRetry } from "../src/processor.mjs";
import { modelSelectionRedis } from "./helpers/model-selection-redis.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1683, "When a pool changes": jobs of automations that name a shared pool, taken by the real pickup, the file changed between.
const NOW = 1_800_000_000_000;
const GENERATION = "12345678-1234-4234-8234-123456789abc";
const label = (any, run = {}) => ({ on: { type: "label", any: [any] }, run: { kind: "github", flow: any, modelSelection: { strategy: "random", pool: "strong" }, maxCostUsd: "2", ...run } });
const TRIGGERS = [label("fix"), label("docs")];

function deployment({ pools = { default: { strong: { candidates: ["openai/a", "anthropic/b"] } } }, triggers = TRIGGERS, projects = [], deps = {} } = {}) {
	const triggersPath = join(tempDir("pi-shared-pools-"), "triggers.json");
	const write = (modelPools, entries = triggers) => writeFileSync(triggersPath, JSON.stringify({ version: 27, modelPools, triggers: entries }));
	write(pools);
	const redis = modelSelectionRedis(), ran = [], records = [], logs = [];
	const readModelPools = makeReadModelPools({ triggersPath, log: (event) => logs.push(event) });
	const processor = makeProcessor({
		redis, cancelJob: () => {}, stopContainer: () => {}, now: () => NOW, readModelPools, projects: () => projects,
		getSettings: () => ({ provider: "openai", model: "default", maxTurns: 5, dailyCap: 100, concurrency: 3, softHoldPct: null }),
		modelEndpoints: () => [], overlayModels: () => null, recordRun: (record) => records.push(record),
		deps: { checkModelSelectionPolicy: makeCheckModelSelectionPolicy({ triggersPath }), imagePreflight: async () => ({ ok: true, capabilities: ["exitAuth", "modelPolicy", "modelFailover", "costCap"] }), now: new Date(NOW), checkFailoverCandidate: async () => null, randomInt: () => 0, mintToken: async () => "token", isDefaultBranchProtected: async () => true, prepareWorkspace: async () => ({ workspace: "/w", jobDir: "/j" }), runContainer: async ({ job }) => (ran.push(job), { code: 0, aborted: false }), cleanup: async () => {}, log: (event) => logs.push(event), comment: async () => {}, ...deps },
	});
	const queue = (id, index, data = {}) => {
		const { kind, flow, modelSelection, maxCostUsd } = triggers[index].run;
		const job = { queueName: "github", name: "github", id, timestamp: NOW, attemptsMade: 0, data: { kind, repo: "acme/web", flow, modelSelection, maxCostUsd, modelSelectionGeneration: GENERATION, target: { type: "issue", number: 7 }, trigger: { matched: { index, type: "label" }, deliveryId: id, sender: { login: "x", type: "User" } }, ...data }, moveToDelayed: async () => {}, updateData: async (next) => { job.data = next; } };
		return job;
	};
	const run = (job) => processor(job, "lock", new AbortController().signal);
	return { triggersPath, write, redis, ran, records, logs, queue, run, readModelPools };
}
const models = (ran) => ran.map((job) => `${job.provider}/${job.model}`);

test("two automations draw from one pool by its name, and one change reaches the next run of both", async () => {
	const d = deployment();
	await d.run(d.queue("j1", 0));
	await d.run(d.queue("j2", 1));
	assert.deepEqual(models(d.ran), ["anthropic/b", "anthropic/b"]);
	d.write({ default: { strong: { candidates: ["openai/new"] } } });
	await d.run(d.queue("j3", 0));
	await d.run(d.queue("j4", 1));
	assert.deepEqual(models(d.ran).slice(2), ["openai/new", "openai/new"]);
	assert.deepEqual(d.ran[2].models, ["openai/new"], "a drawn job may call its own model and no other of the pool");
});

test("a job that waited while the pool changed starts on the new pool, and its record says so", async () => {
	const d = deployment();
	const waiting = d.queue("j1", 0);
	d.write({ default: { strong: { candidates: ["openai/a", "openai/c"], weights: { "openai/c": 9 } } } });
	const result = await d.run(waiting);
	assert.equal(result.outcome, "completed");
	assert.deepEqual(d.records.at(-1).result.modelSelectionInfo, { strategy: "random", candidates: ["openai/a", "openai/c"], pool: "strong", weights: { "openai/c": 9 } });
	assert.deepEqual(waiting.data.modelSelection, { strategy: "random", pool: "strong" }, "the queued job keeps the name alone");
	assert.equal(waiting.data.modelPool, undefined);
});

/** A job that drew `anthropic/b` and came back: before its container started, or once it may have. */
async function drawn(d, { started }) {
	const job = d.queue("j1", 0);
	const id = identityForModelSelection(job);
	await assert.rejects(d.run(job), { name: "InfraRetry" });
	const state = await readModelSelection(d.redis, id);
	assert.equal(state.ref, "anthropic/b");
	if (started) assert.equal((await armModelSelection(d.redis, id, state)).ok, true);
	job.attemptsMade = 1;
	return { job, id };
}
const failing = () => {
	let failed = false;
	return { prepareWorkspace: async () => { if (!failed) { failed = true; throw new InfraRetry("not yet", { reason: "container-never-started", budgetReserved: false }); } return { workspace: "/w", jobDir: "/j" }; } };
};

test("a job that drew a model and never started draws again from the pool as it is now", async () => {
	const d = deployment({ deps: failing() });
	const { job, id } = await drawn(d, { started: false });
	d.write({ default: { strong: { candidates: ["openai/c"] } } });
	await d.run(job);
	assert.deepEqual(models(d.ran), ["openai/c"]);
	const state = await readModelSelection(d.redis, id);
	assert.deepEqual([state.candidates, state.pool, state.previous], [["openai/c"], "strong", undefined]);
});

test("a retry of a job that ran keeps its model while the pool has it, and is refused once a person took it out", async () => {
	const kept = deployment({ deps: failing() });
	const one = await drawn(kept, { started: true });
	kept.write({ default: { strong: { candidates: ["openai/new", "anthropic/b"] } } });
	assert.equal((await kept.run(one.job)).outcome, "completed");
	assert.deepEqual(models(kept.ran), ["anthropic/b"]);
	assert.deepEqual(kept.records.at(-1).result.modelSelectionInfo.candidates, ["openai/a", "anthropic/b"], "the pool as it was at the draw");

	const out = deployment({ deps: failing() });
	const two = await drawn(out, { started: true });
	out.write({ default: { strong: { candidates: ["openai/a", "openai/new"] } } });
	const refused = await out.run(two.job);
	assert.deepEqual([refused.outcome, refused.reason, out.ran.length], ["policy", "model-selection-policy-changed", 0]);
});

test("an answer or a follow-up keeps the model its session ran on, while the pool still has it", async () => {
	const api = { inspectPolicy: async (job) => ({ ok: true, classes: Object.fromEntries(job.models.map((ref) => [ref, "api"])), bindings: {} }), check: async () => ({ ok: true, managed: [], rootManaged: false }), prepare: async () => ({ ok: true, snapshots: [] }), validate: async () => true, observe: async () => undefined };
	const deps = { readModelSelectionContinuation: async () => ({ ref: "openai/a", billing: "api", binding: null }), subscriptionRuntime: api };
	const d = deployment({ deps: { ...deps, sessionsDir: tempDir("pi-shared-pools-sessions-"), prepareWorkspace: async () => ({ workspace: "/w", jobDir: "/j", session: { modelSelectionBound: true } }) } });
	d.write({ default: { strong: { candidates: ["anthropic/b", "openai/a", "openai/new"] } } });
	const answer = await d.run(d.queue("j1", 0, { resume: true }));
	assert.deepEqual([answer.outcome, answer.reason ?? null], ["completed", null]);
	assert.deepEqual(models(d.ran), ["openai/a"], "a new draw would have been another");
	d.write({ default: { strong: { candidates: ["anthropic/b"] } } });
	const refused = await d.run(d.queue("j2", 0, { resume: true }));
	assert.deepEqual([refused.outcome, refused.reason, d.ran.length], ["policy", "model-selection-policy-changed", 1]);
});

test("a project's version is used in that project only", async () => {
	const pools = { default: { strong: { candidates: ["openai/common"] } }, ops: { strong: { candidates: ["openai/ops"] } } };
	const d = deployment({ pools, projects: [{ id: "ops", members: ["github:acme/ops"] }] });
	await d.run(d.queue("j1", 0));
	await d.run(d.queue("j2", 0, { repo: "acme/ops" }));
	assert.deepEqual(models(d.ran), ["openai/common", "openai/ops"]);
});

test("a name that no pool has is refused before anything is spent", async () => {
	const d = deployment({ pools: { default: { light: { candidates: ["openai/a"] } } } });
	const result = await d.run(d.queue("j1", 0));
	assert.deepEqual([result.outcome, result.reason, result.budgetReserved, d.ran.length], ["policy", "model-pool-unknown", false, 0]);
});

test("a broken save keeps the last pools that were valid", async () => {
	const d = deployment();
	await d.run(d.queue("j1", 0));
	writeFileSync(d.triggersPath, "{ broken");
	const result = await d.run(d.queue("j2", 0));
	assert.equal(result.outcome, "completed");
	assert.deepEqual(models(d.ran), ["anthropic/b", "anthropic/b"]);
	assert.deepEqual(d.logs.filter((event) => event === "model_pools_last_good").length, 1);
});

test("plans and keys in one pool need a limit of the automation's own, and only the jobs of one without it are refused", async () => {
	const classes = { "openai/a": "subscription", "openrouter/b": "api" };
	const runtime = { inspectPolicy: async () => ({ ok: true, classes, bindings: { "openai/a": "a".repeat(64) } }), check: async (job) => (job.provider === "openai" ? { ok: true, managed: [{ connectionId: "c", provider: "openai" }], rootManaged: true, binding: "a".repeat(64) } : { ok: true, managed: [], rootManaged: false }), prepare: async () => ({ ok: true, snapshots: [] }), validate: async () => true, observe: async () => undefined };
	const triggers = [label("fix"), label("docs", { maxCostUsd: undefined })];
	const d = deployment({ triggers, pools: { default: { strong: { candidates: ["openai/a", "openrouter/b"] } } }, deps: { subscriptionRuntime: runtime } });
	assert.equal((await d.run(d.queue("j1", 0))).outcome, "completed");
	const refused = await d.run(d.queue("j2", 1));
	assert.deepEqual([refused.outcome, refused.reason, d.ran.length], ["policy", "auth-route-unbounded", 1]);
});

test("an automation that was given another pool meanwhile refuses its waiting jobs, as one whose own pool changed does", async () => {
	const d = deployment();
	const waiting = d.queue("j1", 0);
	d.write({ default: { strong: { candidates: ["openai/a"] }, light: { candidates: ["openai/a"] } } }, [label("fix", { modelSelection: { strategy: "random", pool: "light" } }), TRIGGERS[1]]);
	assert.equal((await d.run(waiting)).reason, "model-selection-policy-changed");
});
