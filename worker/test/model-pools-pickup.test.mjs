import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { makeProcessor } from "../src/index.mjs";
import { makeLastValidTriggers, makeReadModelPools } from "../src/model-pools-file.mjs";
import { makeCheckModelSelectionPolicy } from "../src/model-selection-policy.mjs";
import { allowModelSelectionQuotaReselection, armModelSelection, commitModelSelection, identityForModelSelection, readModelSelection } from "../src/model-selection-state.mjs";
import { modelAttemptKey, writeModelAttempt } from "../src/model-failover.mjs";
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
	// As start.mjs has it: one copy, looked at as the worker starts and as the file changes (`lookAtTriggers`).
	const lastValid = makeLastValidTriggers({ triggersPath });
	lastValid.look();
	const redis = modelSelectionRedis(), ran = [], records = [], logs = [];
	const readModelPools = makeReadModelPools({ triggersPath, log: (event) => logs.push(event), lastValid });
	const processor = makeProcessor({
		redis, cancelJob: () => {}, stopContainer: () => {}, now: () => NOW, readModelPools, projects: () => projects,
		getSettings: () => ({ provider: "openai", model: "default", maxTurns: 5, dailyCap: 100, concurrency: 3, softHoldPct: null }),
		modelEndpoints: () => [], overlayModels: () => null, recordRun: (record) => records.push(record),
		deps: { checkModelSelectionPolicy: makeCheckModelSelectionPolicy({ triggersPath, lastValid }), imagePreflight: async () => ({ ok: true, capabilities: ["exitAuth", "modelPolicy", "modelFailover", "costCap"] }), now: new Date(NOW), checkFailoverCandidate: async () => null, randomInt: () => 0, mintToken: async () => "token", isDefaultBranchProtected: async () => true, prepareWorkspace: async () => ({ workspace: "/w", jobDir: "/j" }), runContainer: async ({ job }) => (ran.push(job), { code: 0, aborted: false }), cleanup: async () => {}, log: (event) => logs.push(event), comment: async () => {}, ...deps },
	});
	const queue = (id, index, data = {}) => {
		const { kind, flow, modelSelection, maxCostUsd } = triggers[index].run;
		const job = { queueName: "github", name: "github", id, timestamp: NOW, attemptsMade: 0, data: { kind, repo: "acme/web", flow, modelSelection, maxCostUsd, modelSelectionGeneration: GENERATION, target: { type: "issue", number: 7 }, trigger: { matched: { index, type: "label" }, deliveryId: id, sender: { login: "x", type: "User" } }, ...data }, moveToDelayed: async () => {}, updateData: async (next) => { job.data = next; } };
		return job;
	};
	const run = (job) => processor(job, "lock", new AbortController().signal);
	return { triggersPath, write, redis, ran, records, logs, queue, run, readModelPools, lastValid };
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

test("a file that breaks keeps the last valid pools, also when no job of a pool came since they changed", async () => {
	const early = deployment();
	writeFileSync(early.triggersPath, "{ broken");
	assert.equal((await early.run(early.queue("j1", 0))).outcome, "completed", "broken before the first job of a pool");
	const unbound = early.queue("j2", 0);
	delete unbound.data.trigger;
	assert.equal((await early.run(unbound)).outcome, "completed");

	const d = deployment({ pools: { default: { strong: { candidates: ["openai/dear"] } } } });
	await d.run(d.queue("j1", 0));
	d.write({ default: { strong: { candidates: ["openai/cheap"] } } });
	d.lastValid.look();
	writeFileSync(d.triggersPath, "{ broken");
	d.lastValid.look();
	await d.run(d.queue("j2", 0));
	assert.deepEqual(models(d.ran), ["openai/dear", "openai/cheap"], "never the model a person took out");
	const start = readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8");
	assert.match(start, /const lastValidTriggers = makeLastValidTriggers\(\{ triggersPath: onceTriggersFile \}\);\n\tlastValidTriggers\.look\(\);/, "as the worker starts");
	assert.match(start, /const lookAtTriggers = \(\) => \{ switchedOff\.look\(\); lastValidTriggers\.look\(\); \};/, "and at every change");
	assert.equal(start.split("lookAtTriggers").length, 4, "on a worker that follows the file for its schedules, and on one that does not");
	assert.equal(start.split("lastValid: lastValidTriggers").length, 5, "the pools, the agents of the models, the agent an automation is held to and the check of the automation share it");
});

/** A runtime where `openai` is on a plan, full once `full()` says so, and everything else on a key. */
const plan = (full) => {
	const cls = (ref) => (ref.startsWith("openai/") ? "subscription" : "api"), binding = "a".repeat(64), until = NOW + 3_600_000;
	return {
		inspectPolicy: async (job) => ({ ok: true, classes: Object.fromEntries(job.models.map((ref) => [ref, cls(ref)])), bindings: Object.fromEntries(job.models.filter((ref) => cls(ref) === "subscription").map((ref) => [ref, binding])) }),
		check: async (job) => (job.provider !== "openai" ? { ok: true, managed: [], rootManaged: false } : full() ? { ok: false, managed: true, wait: "subscription-quota", until, status: { state: "exhausted", bindingValid: true, until } } : { ok: true, managed: [{ connectionId: "c", provider: "openai" }], rootManaged: true, binding }),
		prepare: async () => ({ ok: true, snapshots: [] }), validate: async () => true, observe: async () => undefined,
	};
};

test("a job whose plan was full before it started draws from the pool as it is now, of whatever pays for it", async () => {
	let full = false;
	const d = deployment({ pools: { default: { strong: { candidates: ["openai/a", "openai/b"] } } }, deps: { ...failing(), subscriptionRuntime: plan(() => full) } });
	const job = d.queue("j1", 0), id = identityForModelSelection(job);
	await assert.rejects(d.run(job), { name: "InfraRetry" });
	job.attemptsMade = 1;
	full = true;
	await assert.rejects(d.run(job));
	assert.equal((await readModelSelection(d.redis, id)).phase, "quota-reselectable");
	d.write({ default: { strong: { candidates: ["openrouter/x"] } } });
	assert.equal((await d.run(job)).outcome, "completed");
	assert.deepEqual(models(d.ran), ["openrouter/x"]);
});

test("a job a container ran for stays with what paid for it, however its pool changed since", async () => {
	const d = deployment({ pools: { default: { strong: { candidates: ["openai/a", "openai/b"] } } }, deps: { ...failing(), subscriptionRuntime: plan(() => false) } });
	const job = d.queue("j1", 0), id = identityForModelSelection(job);
	await assert.rejects(d.run(job), { name: "InfraRetry" });
	job.attemptsMade = 1;
	const drew = await readModelSelection(d.redis, id);
	const armed = await armModelSelection(d.redis, id, drew);
	const quota = { code: 1, exitLineCode: 1, exitAuth: "verified", toolsStarted: false, replaySafe: true, providerFailure: { kind: "quota-exhausted", subscriptionProvider: "openai" } };
	const spent = await allowModelSelectionQuotaReselection(d.redis, id, armed.state, { result: quota, quotaConfirmed: true });
	assert.deepEqual([spent.ok, spent.state.ran], [true, true]);
	d.write({ default: { strong: { candidates: ["openrouter/x"] } } });
	assert.notEqual((await d.run(job).catch(() => null))?.outcome, "completed");
	assert.deepEqual(models(d.ran), [], "never on a key after it ran on a plan");
	// And the choice it makes next in its own class remembers it, so a full plan before the next start changes nothing of that.
	const next = await commitModelSelection(d.redis, id, { expected: await readModelSelection(d.redis, id), ref: "openai/b", candidates: ["openai/a", "openai/b"], pool: "strong", modelWhy: "random-subscription-limit", previous: drew.ref, attempt: 2, billing: "subscription", binding: "a".repeat(64), now: () => NOW });
	assert.deepEqual([next.ok, next.state.ran], [true, true]);
	assert.equal((await commitModelSelection(d.redis, id, { expected: next.state, fresh: true, ref: "openrouter/x", candidates: ["openrouter/x"], pool: "strong", attempt: 2, billing: "api", now: () => NOW })).ok, false);
});

test("a pool gives work that an earlier try may have done to no other of its models (issue #1869)", async () => {
	const quota = { code: 1, exitLineCode: 1, exitAuth: "verified", aborted: false, toolsStarted: false, replaySafe: true, providerFailure: { kind: "quota-exhausted", subscriptionProvider: "openai" } }, tools = { code: 1, exitLineCode: 1, exitAuth: "verified", aborted: false, toolsStarted: true }, away = { ...quota, providerFailure: { kind: "overloaded", subscriptionProvider: "openai" } };
	// An older worker that had the try with the tools wrote no mark, and one of an older job with this id says nothing of this one.
	for (const left of [null, "older worker", "older job"]) for (const [name, tries, worked] of [["a full plan", [tools, quota], true], ["Docker", [tools, { code: 125, aborted: false }], true], ["a full plan, and nothing before it", [quota], false], ["Docker, and nothing before it", [{ code: 125, aborted: false }], false], ["a full plan, after one that did not answer", [away, quota], false], ["a full plan, after Docker was away", ["down", quota], false]]) {
		let full = false;
		const results = [...tries], ran = [], d = deployment({ pools: { default: { strong: { candidates: ["openai/a", "openai/b"] } } }, deps: {
			subscriptionRuntime: { ...plan(() => false), check: async (job) => plan(() => full && `${job.provider}/${job.model}` === ran[0]).check(job), observe: async () => ({ quotaExhausted: true }) },
			imagePreflight: async () => { if (results[0] === "down") { results.shift(); throw new InfraRetry("docker is not there", { reason: "container-never-started" }); } return { ok: true, capabilities: ["exitAuth", "modelPolicy", "modelFailover", "subscriptionAuth", "costCap"] }; },
			runContainer: async ({ job }) => { ran.push(`${job.provider}/${job.model}`); return results.shift() ?? { code: 0, aborted: false }; },
		} });
		const job = d.queue("j1", 0), id = identityForModelSelection(job);
		if (left === "older job") await writeModelAttempt(d.redis, "github:j1", { ref: "openai/a", worked: true });
		for (const at of tries.keys()) { if (left === "older worker" && at === 1 && worked) await d.redis.del(modelAttemptKey("github:j1")); job.attemptsMade = at; await assert.rejects(d.run(job), { name: "InfraRetry" }, name); }
		assert.equal((await readModelSelection(d.redis, id)).phase, worked ? "execution-possible" : tries.at(-1) === quota ? "quota-reselectable" : "selected", name);
		job.attemptsMade = tries.length; full = true;
		const ended = await d.run(job).catch((error) => error), others = ran.filter((ref) => ref !== ran[0]);
		if (worked) assert.deepEqual([ended.name, others], ["DelayedError", []], name);
		else assert.deepEqual([ended.outcome ?? (await d.run(job)).outcome, ran.filter((ref) => ref !== ran[0]).length], ["completed", 1], name);
	}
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
