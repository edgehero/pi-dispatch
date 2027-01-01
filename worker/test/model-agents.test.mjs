import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { AGENTS, JOB_AGENTS, agentOpen } from "../src/agents.mjs";
import { TRIAL_AGENTS } from "../src/agent-trial-record.mjs";
import { jobDataNewer, withJobDataVersion } from "../src/job-data-version.mjs";
import { AGENT_NOT_ALLOWED, MODEL_AGENT_NAMES, agentJobGoesOn, agentJobRetried, modelOfTry, agentLabel, agentOfJob, agentShut, closedOnGoing, drawnAgent, isModelAgentsNearMiss, linesOf, openPool, piAlone, validateModelAgents } from "../src/model-agents.mjs";
import { samePoolDraw, validateModelPools } from "../src/model-pools.mjs";
import { makeLastValidTriggers, makeReadModelAgents, makeReadModelPools } from "../src/model-pools-file.mjs";
import { copyModelSelection, modelSelectionProblem, modelSelectionWeight, authoredSelectionProblem } from "../src/model-ref.mjs";
import { modelAgentNoteText, modelAgentNotes } from "../src/model-pool-notes.mjs";
import { modelAttemptKey, planPaysHere } from "../src/model-failover.mjs";
import { InfraRetry } from "../src/processor.mjs";
import { selectRandomModelJob } from "../src/model-selection.mjs";
import { recordedModelSelection } from "../src/model-selection-record.mjs";
import { allowModelSelectionQuotaReselection, armModelSelection, readModelSelection } from "../src/model-selection-state.mjs";
import { SUBSCRIPTION_ROUTE_PROVIDERS } from "../src/subscription-routes.mjs";
import { parseTriggersDocument, triggersFileVersionFor } from "../src/triggers.mjs";
import { makeFindAgent } from "../src/triggers-file.mjs";
import { deployment } from "./helpers/agent-deployment.mjs";
import { modelSelectionRedis } from "./helpers/model-selection-redis.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1778, REQ-AGENT-OF-A-MODEL: which agent runs a provider's models, a pool that has a model with each of its agents, and the switch that lets no job run with another than pi.

const NOW = 1_800_000_000_000, NEON = "google-ai-ultra/gemini-4-neon", GPT = "openai/a", CHOICE = { "google-ai-ultra": "antigravity" }, ANY = () => true;
const SPLIT = { strategy: "random", candidates: [NEON, GPT], weights: { [GPT]: 5 }, agents: { [NEON]: { antigravity: 35, pi: 10 } } };

test("the switch: which agents run jobs is the code's to say, and a worker with nothing to run another has pi alone", () => {
	assert.deepEqual([...JOB_AGENTS], ["pi", "antigravity"]);
	assert.equal(Object.isFrozen(JOB_AGENTS), true);
	assert.deepEqual([undefined, "pi", "antigravity", "someone"].map((name) => [agentOpen(name), piAlone(name)]), [[true, true], [true, true], [true, false], [false, false]]);
	assert.deepEqual(["pi", "antigravity", "someone"].map((name) => [agentShut(name), agentShut(name, piAlone)]), [[false, false], [false, true], [false, false]], "a name that is no agent is the later check's");
	assert.deepEqual(Object.keys(AGENTS), [...JOB_AGENTS], "each has its row of what it can do");
});

test("an agent that can run a provider's models is one that is tried, and its provider is one a login has", () => {
	for (const [provider, names] of Object.entries(MODEL_AGENT_NAMES)) {
		assert.ok(SUBSCRIPTION_ROUTE_PROVIDERS.includes(provider), provider);
		for (const name of names) assert.ok(Object.hasOwn(TRIAL_AGENTS, name), name);
	}
	assert.deepEqual([undefined, "pi", "antigravity", "x"].map(agentLabel), ["pi", "pi", TRIAL_AGENTS.antigravity.label, "x"]);
});

test("the file says it once for a provider's models, refuses a near miss by name, and needs a reader that knows it", () => {
	const load = (more) => parseTriggersDocument(JSON.stringify({ version: 29, triggers: [], ...more }), "/d/triggers.json");
	assert.deepEqual([load({}).modelAgents, load({ modelAgents: CHOICE }).modelAgents], [{}, CHOICE]);
	for (const [value, why] of [[[], /must be an object/], [{ anthropic: "antigravity" }, /only pi runs/], [{ "google-ai-ultra": "pi" }, /leave it out/], [{ "google-ai-ultra": "codex" }, /must be "antigravity"/], [{ "google-ai-ultra": null }, /must be "antigravity"/], [{ __proto__x: "a" }, /only pi runs/]]) {
		assert.throws(() => validateModelAgents(value), (error) => error.piDispatchConfig === true && why.test(error.message), String(why));
		assert.throws(() => load({ modelAgents: value }), why);
	}
	for (const key of ["modelAgent", "model_agents", "modelagents", "providerAgents", "agents"]) { assert.equal(isModelAgentsNearMiss(key), true, key); assert.throws(() => load({ [key]: {} }), /did you mean "modelAgents"/); }
	for (const key of ["modelAgents", "modelPools", "modelRoles", "residents"]) assert.equal(isModelAgentsNearMiss(key), false, key);
	assert.equal(triggersFileVersionFor({ modelAgents: CHOICE, triggers: [] }), 29);
	assert.throws(() => load({ version: 28, modelAgents: CHOICE }), /needs triggers file version 29/);
});

test("a pool holds a model once with each agent: judged, copied and weighed by the pools' own rule, and stamped", () => {
	assert.equal(modelSelectionProblem(SPLIT), null);
	const bad = (change) => modelSelectionProblem({ ...SPLIT, ...change });
	assert.match(bad({ agents: {} }), /agents must be an object/);
	assert.match(bad({ agents: { "openai/z": { pi: 1 } } }), /entry 1 names no candidate/);
	assert.match(bad({ weights: { [NEON]: 2 } }), /has a weight too/);
	assert.match(bad({ agents: { [NEON]: {} } }), /entry 1 must be an object from an agent/);
	assert.match(bad({ agents: { [GPT]: { antigravity: 1 } }, weights: undefined }), /can't run this model \(it can run with pi\)/);
	for (const weight of [0, 101, 1.5, "3", null]) assert.match(bad({ agents: { [NEON]: { pi: weight } } }), /whole number from 1 to 100/);
	assert.match(authoredSelectionProblem({ strategy: "random", pool: "strong", agents: SPLIT.agents }), /beside candidates, weights or agents/);
	assert.deepEqual([modelSelectionWeight(SPLIT, NEON), modelSelectionWeight(SPLIT, GPT)], [45, 5]);
	const copy = copyModelSelection(SPLIT);
	assert.deepEqual(copy, SPLIT); assert.notEqual(copy.agents[NEON], SPLIT.agents[NEON]);
	const { strategy: _s, ...row } = SPLIT;
	assert.deepEqual(validateModelPools({ default: { strong: row } }), { default: { strong: row } });
	assert.equal(samePoolDraw(SPLIT, { ...SPLIT, agents: { [NEON]: { pi: 10, antigravity: 35 } } }), true, "in whatever order it is written");
	assert.equal(samePoolDraw(SPLIT, { ...SPLIT, agents: { [NEON]: { pi: 35, antigravity: 10 } } }), false, "the same weight, another split");
	assert.equal(samePoolDraw(SPLIT, { strategy: "random", candidates: [NEON, GPT], weights: { [NEON]: 45, [GPT]: 5 } }), false);
	assert.equal(triggersFileVersionFor({ modelPools: { default: { strong: row } }, triggers: [] }), 29);
	const data = withJobDataVersion({ kind: "github", modelSelection: SPLIT });
	assert.deepEqual(jobDataNewer(data, { supported: 34 }), { version: 36 });
});

test("whose a job is: its automation's word, then the choice for its model, and pi's own work stays pi's", () => {
	const of = (job, provider = "google-ai-ultra", more = {}) => agentOfJob(job, provider, { choice: CHOICE, ...more });
	assert.deepEqual([of({}), of({}, "openai"), of({}, null), of({}, "constructor"), of({ agent: "pi" }), agentOfJob({}, "google-ai-ultra")], ["antigravity", "pi", "pi", "pi", "pi", "pi"]);
	assert.equal(of({}, "google-ai-ultra", { ran: true }), "pi", "a model it worked on before the choice goes on as it was");
	for (const job of [{ canary: true }, { command: "x" }, { watch: {} }, { council: {} }, { taskDraft: {} }, { dispatcherDecision: {} }, { packageCanary: {} }]) assert.equal(of(job), "pi", JSON.stringify(job));
	assert.deepEqual(linesOf(SPLIT, NEON), [{ agent: "antigravity", weight: 35 }, { agent: "pi", weight: 10 }]);
	assert.deepEqual(linesOf(SPLIT, NEON, { job: { agent: "pi" } }), [{ agent: "pi", weight: 10 }]);
	assert.deepEqual(linesOf(SPLIT, GPT, { choice: CHOICE }), [{ agent: "pi", weight: 5 }]);
	assert.deepEqual(linesOf({ candidates: [NEON] }, NEON, { choice: CHOICE }), [{ agent: "antigravity", weight: 1 }]);
});

test("what is drawn from: a line whose agent takes no jobs leaves the draw, the others keep their shares, and a pool without one is the pool as it was", () => {
	const plain = { strategy: "random", candidates: [NEON, GPT] };
	assert.equal(openPool(plain).selection, plain, "the very same, so nothing about its draw changes");
	assert.deepEqual(openPool(SPLIT, { allowed: piAlone }).selection, { strategy: "random", candidates: [NEON, GPT], weights: { [NEON]: 10, [GPT]: 5 } });
	assert.deepEqual(openPool(SPLIT, { allowed: ANY }).selection.weights, { [NEON]: 45, [GPT]: 5 });
	const shut = openPool(plain, { choice: CHOICE, allowed: piAlone });
	assert.deepEqual([shut.selection, shut.shut], [{ strategy: "random", candidates: [GPT] }, [NEON]]);
	assert.deepEqual(openPool({ ...plain, agents: { [NEON]: { antigravity: 3 } } }, { job: { agent: "pi" }, allowed: ANY }).shut, [NEON], "held to pi, and the pool has no line of pi's");
	const lines = [{ agent: "antigravity", weight: 2 }, { agent: "pi", weight: 1 }];
	assert.deepEqual([0, 1, 2].map((n) => drawnAgent(lines, () => n)), ["antigravity", "antigravity", "pi"]);
	assert.equal(drawnAgent([lines[1]], () => assert.fail("one line makes no draw")), "pi");
	assert.throws(() => drawnAgent(lines, () => 3), /invalid random agent draw/);
});

const job = (modelSelection, more = {}) => ({ provider: "ignored", model: "default", models: [...modelSelection.candidates], modelSelection, maxCostMicros: 100, ...more });
const select = (redis, selection, options = {}, more = {}) => selectRandomModelJob(job(selection, more), { redis, id: "job", now: () => NOW, randomInt: (max) => max - 1, checkCandidate: async () => null, agentAllowed: piAlone, ...options });

test("the draw: over many tries each line has its share, and the switch shuts another agent's", async () => {
	let seed = 7;
	const randomInt = (max) => { seed = (seed * 48_271) % 2_147_483_647; return seed % max; };
	const count = async (options) => { const n = {}; for (let i = 0; i < 3000; i++) { const got = (await select(modelSelectionRedis(), SPLIT, { randomInt, ...options })).job; const line = `${got.model} ${got.agent ?? "pi"}`; n[line] = (n[line] ?? 0) + 1; } return n; };
	const open = await count({ agentAllowed: ANY });
	for (const [line, share] of [["gemini-4-neon antigravity", 0.7], ["gemini-4-neon pi", 0.2], ["a pi", 0.1]]) assert.ok(Math.abs(open[line] / 3000 - share) < 0.03, `${line}: ${open[line]}`);
	const now = await count({});
	assert.deepEqual(Object.keys(now).sort(), ["a pi", "gemini-4-neon pi"], "none where nothing can run it");
	assert.ok(Math.abs(now["a pi"] / 3000 - 1 / 3) < 0.03);
});

test("a pool with another agent's lines alone refuses with nothing kept, and a job held to pi draws pi's", async () => {
	const alone = { strategy: "random", candidates: [NEON], agents: { [NEON]: { antigravity: 1 } } }, redis = modelSelectionRedis();
	assert.deepEqual(await select(redis, alone), { refused: AGENT_NOT_ALLOWED });
	assert.equal(await readModelSelection(redis, "job"), null);
	assert.deepEqual(await select(modelSelectionRedis(), { strategy: "random", candidates: [NEON] }, { agentChoice: CHOICE }), { refused: AGENT_NOT_ALLOWED }, "pi does not take it over");
	const kept = await select(modelSelectionRedis(), SPLIT, { agentAllowed: ANY, randomInt: () => 0 }, { agent: "pi" });
	assert.deepEqual([kept.ref, kept.job.agent], [NEON, "pi"]);
});

test("the agent that was drawn is kept with the model: a retry has it whatever is chosen since, and a record without one is pi's", async () => {
	const redis = modelSelectionRedis(), first = await select(redis, SPLIT, { agentAllowed: ANY, randomInt: () => 0 });
	assert.deepEqual([first.ref, first.job.agent, first.selection.agent], [NEON, "antigravity", "antigravity"]);
	assert.equal((await armModelSelection(redis, "job", first.selection)).ok, true);
	const again = await select(redis, SPLIT, { retry: true, attempt: 2, agentAllowed: ANY, randomInt: () => assert.fail("no second draw") });
	assert.deepEqual([again.ref, again.job.agent], [NEON, "antigravity"]);
	assert.deepEqual(await select(redis, SPLIT, { retry: true, attempt: 3 }), { refused: AGENT_NOT_ALLOWED }, "and none where its agent takes no jobs any more");
	const pis = modelSelectionRedis(), plain = await select(pis, { strategy: "random", candidates: [NEON] });
	assert.deepEqual([Object.hasOwn(plain.job, "agent"), Object.hasOwn(plain.selection, "agent")], [false, false], "a job of pi is what it always was");
	assert.equal((await armModelSelection(pis, "job", plain.selection)).ok, true);
	assert.equal(Object.hasOwn((await select(pis, { strategy: "random", candidates: [NEON] }, { retry: true, attempt: 2, agentChoice: CHOICE })).job, "agent"), false, "it began with pi");
});

test("at pickup: a model of another agent is refused before anything, one held to pi runs, and taking the choice back is enough", async () => {
	const d = deployment({ modelAgents: CHOICE });
	const refused = await d.go("j1");
	assert.deepEqual([refused.outcome, refused.reason, d.ran.length], ["policy", AGENT_NOT_ALLOWED, 0]);
	assert.equal(d.records.at(-1).result.reason, AGENT_NOT_ALLOWED);
	assert.deepEqual(d.logs.filter(([event]) => event === "refused_agent_not_allowed"), [["refused_agent_not_allowed", { jobId: "j1", agent: "antigravity" }]]);
	await d.go("j2", { agent: "pi" });
	assert.equal(d.ran.length, 1);
	assert.equal((await d.go("j3", {}, { attemptsMade: 1 })).reason, AGENT_NOT_ALLOWED, "that it was tried says nothing of what the try came to");
	assert.equal(d.ran.length, 1);
	await d.go("j3b", { recoveryOf: "j3" });
	assert.equal(d.ran.length, 2, "one that goes on after a crash had pi");
	// A file that breaks keeps what it said last; one that is mended is read at the next job.
	writeFileSync(d.triggersPath, "{");
	assert.equal((await d.go("j4")).reason, AGENT_NOT_ALLOWED);
	d.write(null);
	await d.go("j5");
	assert.equal(d.ran.length, 3);
	assert.equal(Object.hasOwn(d.ran.at(-1), "agent"), false);
});

test("at pickup: a fallback list goes on with its next model, as a pool does, and refuses where each is another agent's", async () => {
	const list = (refs) => ({ provider: "google-ai-ultra", model: "gemini-4-neon", fallbackModels: refs, models: [NEON, ...refs] }), d = deployment({ modelAgents: CHOICE });
	assert.equal((await d.go("j1", list([GPT]))).outcome, "completed");
	assert.deepEqual([d.ran[0].provider, d.ran[0].model, d.ran[0].agent], ["openai", "a", undefined]);
	assert.equal((await d.go("j2", list(["google-ai-ultra/gemini-4-argon"]))).reason, AGENT_NOT_ALLOWED);
});

test("at pickup: a shared pool leaves the other agent's lines out, and its record has the model's own share", async () => {
	const { strategy: _s, ...row } = SPLIT, d = deployment({ modelPools: { default: { strong: row } }, run: { modelSelection: { strategy: "random", pool: "strong" } } });
	for (let i = 0; i < 12; i++) await d.go(`j${i}`, { modelSelectionGeneration: "12345678-1234-4234-8234-123456789abc" });
	assert.equal(d.ran.length, 12, JSON.stringify(d.records.at(-1)?.result ?? null));
	assert.equal(d.ran.some((one) => one.agent !== undefined && one.agent !== "pi"), false);
	assert.deepEqual(d.records.at(-1).result.modelSelectionInfo.weights, { [NEON]: 45, [GPT]: 5 });
});

test("a choice nobody could read holds a job to be looked at again, and never to pi", () => {
	const path = join(tempDir("pi-model-agents-"), "triggers.json");
	assert.deepEqual([makeReadModelAgents({ triggersPath: null })(), makeReadModelAgents({ triggersPath: path })()], [{}, {}], "no file is no choice");
	writeFileSync(path, "{");
	assert.throws(makeReadModelAgents({ triggersPath: path }), /no validated snapshot/);
});

test("an automation kept with pi keeps its jobs in line too, and what they start; a fork goes on with pi", async () => {
	const d = deployment({ modelAgents: CHOICE });
	assert.equal((await d.go("j1")).reason, AGENT_NOT_ALLOWED);
	// What the preview's "They stay with pi" writes. No job says it: each is read from its automation as it starts.
	d.write(CHOICE, { agent: "pi" });
	assert.equal((await d.go("j2")).outcome, "completed");
	assert.deepEqual([d.ran.length, d.ran[0].agent], [1, "pi"]);
	const find = makeFindAgent({ triggersPath: d.triggersPath, lastValid: makeLastValidTriggers({ triggersPath: d.triggersPath }) }), data = { kind: "github", repo: "acme/web", flow: "fix", trigger: { matched: { index: 0, type: "label", label: "fix" } } };
	assert.deepEqual([find(data), find({ ...data, parentJobId: "j2", chainDepth: 1 }), find({ ...data, parentJobId: "j2", chainDepth: 1, agent: "pi" }), find({ kind: "local", folder: "/a" }), find(null)], ["pi", undefined, "pi", undefined, undefined], "what a run starts has only what it was given");
	assert.equal(makeFindAgent({ triggersPath: null })(data), undefined);
	assert.equal(agentOfJob({ fork: { id: "a" } }, "google-ai-ultra", { choice: CHOICE }), "pi");
	// A pool of the automation's own is drawn by the same word.
	const pooled = deployment({ modelPools: { default: { strong: { candidates: [NEON] } } }, modelAgents: CHOICE, run: { modelSelection: { strategy: "random", pool: "strong" }, agent: "pi" } });
	assert.equal((await pooled.go("j3", { modelSelectionGeneration: "12345678-1234-4234-8234-123456789abc" })).outcome, "completed");
	assert.equal(pooled.ran[0].provider, "google-ai-ultra");
});

// ── What a job keeps, and what it does not ────────────────────────────────────────────────────────────────────────────

const GEN = "12345678-1234-4234-8234-123456789abc", ARGON = "google-ai-ultra/gemini-4-argon", POOL = { strategy: "random", candidates: [NEON, GPT] };

test("a job that goes on with a model of a pool goes on with pi, also where the pool gave that model to another agent since", async () => {
	const deps = { readModelSelectionContinuation: async () => ({ ref: NEON, billing: null, binding: null }) };
	for (const [what, data] of [["approval", { approvalRequestId: "a".repeat(64), resume: true }], ["parked", { parkedReply: true, resume: true }], ["question", { questionContinuation: { id: "q", generation: 1 }, resume: true }], ["comment", { resume: true }]]) {
		const locked = await select(modelSelectionRedis(), POOL, { agentChoice: CHOICE, lockedModel: NEON });
		assert.deepEqual([locked.ref, locked.job.agent], [NEON, undefined], what);
		const d = deployment({ modelAgents: CHOICE, run: { models: POOL.candidates, modelSelection: POOL }, deps }), got = await d.go("c1", { ...data, modelSelectionGeneration: GEN });
		assert.notEqual(got.reason, AGENT_NOT_ALLOWED, what);
	}
	const alone = { strategy: "random", candidates: [NEON], agents: { [NEON]: { antigravity: 1 } } };
	assert.equal((await select(modelSelectionRedis(), alone, { lockedModel: NEON })).ref, NEON, "its share with pi was taken out after it began");
});

test("a run whose plan ran out as it began did nothing there, so its next draw follows the choice", async () => {
	const other = "anthropic/claude-sonnet-5-5", plans = { subscriptionCheck: async (job) => ({ ok: true, managed: [job.provider], rootManaged: true, binding: "a".repeat(64) }) };
	const result = { code: 1, exitLineCode: 1, exitAuth: "verified", toolsStarted: false, replaySafe: true, providerFailure: { kind: "quota-exhausted", subscriptionProvider: "google-ai-ultra" } };
	const spent = async (candidates) => {
		const redis = modelSelectionRedis(), pool = { strategy: "random", candidates }, first = await select(redis, pool, plans), armed = await armModelSelection(redis, "job", first.selection);
		assert.equal((await allowModelSelectionQuotaReselection(redis, "job", armed.state, { result: { ...result, providerFailure: { ...result.providerFailure, subscriptionProvider: first.ref.split("/")[0] } }, quotaConfirmed: true })).ok, true);
		return (more) => select(redis, pool, { ...plans, retry: true, attempt: 2, ...more });
	};
	assert.ok([NEON, ARGON].includes((await (await spent([NEON, ARGON]))({})).ref));
	assert.deepEqual(await (await spent([NEON, ARGON]))({ agentChoice: CHOICE }), { refused: AGENT_NOT_ALLOWED });
	for (let i = 0; i < 6; i++) assert.equal((await (await spent([NEON, other]))({ agentChoice: CHOICE })).ref, other, "pi worked on another model, or on none of it");
	// A key never takes over what a plan was to pay for, in a pool of its own or a shared one: nothing of its class is left, so no wait ends it.
	const keyed = { subscriptionCheck: async (job) => job.provider === "openai" ? { ok: true, managed: [], rootManaged: false } : plans.subscriptionCheck(job) }, key = "openai/a";
	let seen = 0;
	for (const candidates of [[NEON, key], [key, NEON]]) {
		const redis = modelSelectionRedis(), pool = { strategy: "random", candidates }, first = await select(redis, pool, keyed, { maxCostUsd: "2" }); if (first.ref !== NEON) continue;
		seen++;
		const armed = await armModelSelection(redis, "job", first.selection);
		assert.equal((await allowModelSelectionQuotaReselection(redis, "job", armed.state, { result, quotaConfirmed: true })).ok, true);
		assert.deepEqual(await select(redis, pool, { ...keyed, retry: true, attempt: 2, agentChoice: CHOICE }, { maxCostUsd: "2" }), { refused: AGENT_NOT_ALLOWED });
	}
	assert.ok(seen > 0);
});


test("a job that drew a model and never started follows the choice as it is when it starts", async () => {
	const redis = modelSelectionRedis(), drawn = await select(redis, POOL, { randomInt: () => 1 });
	assert.equal(drawn.ref, NEON);
	assert.equal((await select(redis, POOL, { agentChoice: CHOICE })).ref, GPT, "drawn again from what is open");
	const google = modelSelectionRedis(), pool = { strategy: "random", candidates: [NEON, ARGON] };
	await select(google, pool);
	assert.deepEqual(await select(google, pool, { agentChoice: CHOICE }), { refused: AGENT_NOT_ALLOWED }, "and refused where nothing is");
});

test("a job made by hand with no agent in its field, or a name that is none, is refused and never put back for ever", async () => {
	assert.deepEqual([null, "", "PI", "constructor", {}].map(agentOpen), [false, false, false, false, false]);
	assert.deepEqual(await select(modelSelectionRedis(), { strategy: "random", candidates: [NEON] }, {}, { agent: null }), { refused: AGENT_NOT_ALLOWED });
});

test("an automation kept with pi stays so while the file is broken or gone, from the worker's start on", async () => {
	const d = deployment({ modelAgents: CHOICE, run: { agent: "pi" } });
	writeFileSync(d.triggersPath, "{");
	assert.equal((await d.go("j1", { agent: undefined })).outcome, "completed", "no job was seen before the file broke");
	rmSync(d.triggersPath);
	assert.equal((await d.go("j2", { agent: undefined })).outcome, "completed");
	assert.equal(d.ran.length, 2);
});

test("a list whose first model is another agent's asks for no login of it, goes on in the same billing, and never moves plan work to a key", async () => {
	const signed = (google) => ({ check: async ({ provider }) => (provider === "openai" ? { ok: true, managed: [], rootManaged: false } : provider === "google-ai-ultra" ? { managed: [provider], rootManaged: true, ...google } : { ok: true, managed: [provider], rootManaged: true, binding: "a".repeat(64) }) });
	const list = (refs) => ({ provider: "google-ai-ultra", model: "gemini-4-neon", fallbackModels: refs, models: [NEON, ...refs] });
	for (const google of [{ ok: true, binding: "b".repeat(64) }, { ok: false, wait: "subscription-quota", status: { until: NOW + 1000 } }, { ok: false, reason: "auth-connection-missing" }]) {
		const placed = [], d = deployment({ modelAgents: CHOICE, deps: { subscriptionRuntime: signed(google), loginPlace: async (job) => (placed.push(`${job.provider}/${job.model}`), {}) } });
		const refused = await d.go("j1", list([GPT]));
		assert.deepEqual([refused?.outcome, refused?.reason, d.ran.length], ["policy", AGENT_NOT_ALLOWED, 0], "a key is not what the list was paid by");
		await d.go("j2", list([GPT, "anthropic/claude-sonnet-5-5"])).catch(() => {});
		assert.deepEqual(d.logs.filter(([event, fields]) => event === "model_candidate_skipped" && fields.model === NEON).map(([, fields]) => fields.reason), [AGENT_NOT_ALLOWED, AGENT_NOT_ALLOWED]);
		assert.equal(placed.includes(NEON), false);
	}
});

test("a split that weighs more than one model may is in the record as the sum it was drawn by", () => {
	const row = { strategy: "random", pool: "strong", candidates: [NEON, GPT] };
	assert.deepEqual(recordedModelSelection({ ...row, weights: { [NEON]: 120, [GPT]: 5 } }).weights, { [NEON]: 120, [GPT]: 5 });
	for (const weights of [{ [NEON]: 201 }, { [GPT]: 101 }, { [NEON]: 0 }, { other: 1 }, {}]) assert.equal(recordedModelSelection({ ...row, weights }), null, JSON.stringify(weights));
});

test("when a job goes on or was tried, which model a try worked on, and that a step of a dispatcher's workflow is pi's", () => {
	assert.deepEqual([{ attemptsMade: 0 }, { attemptsMade: 1 }, { stalledCounter: 1 }, null].map((job) => agentJobRetried(job)), [false, true, true, false]);
	assert.deepEqual([{}, { parkedReply: true }, { questionContinuation: {} }, { recoveryOf: "x" }, { approvalRequestId: "a" }, null].map((data) => agentJobGoesOn(data)), [false, true, true, true, true, false]);
	const ran = { provider: "google-ai-ultra", model: "gemini-4-neon", budgetReserved: true, reason: "rate-limited" };
	assert.deepEqual([ran, { ...ran, budgetReserved: false }, { ...ran, reason: "container-never-started" }, { ...ran, provider: undefined }, null].map(modelOfTry), [NEON, null, null, null, null]);
	assert.equal(agentOfJob({ workflowStep: {} }, "google-ai-ultra", { choice: CHOICE }), "pi");
});

test("triggers check names the automations whose every model is an agent's that takes no jobs, and no other", () => {
	const entry = (run) => ({ on: { type: "label", any: ["fix"] }, run: { kind: "github", flow: "fix", ...run } }), google = { provider: "google-ai-ultra", model: "gemini-4-neon" };
	const rules = [entry(google), entry({ ...google, agent: "pi" }), { ...entry(google), on: { type: "off" } }, entry({ modelSelection: { strategy: "random", pool: "strong" } }), entry({ modelSelection: { ...SPLIT } }), entry({ ...google, fallbackModels: ["anthropic/claude-sonnet-5-5"] }), entry({ ...google, fallbackModels: ["openrouter/x"] }), entry({}), entry({ agent: "pi", modelSelection: { strategy: "random", candidates: [NEON], agents: { [NEON]: { antigravity: 1 } } } })], policy = { modelAgents: CHOICE, modelPools: { default: { strong: { candidates: [NEON] } } } };
	const notes = modelAgentNotes(rules, { ...policy, allowed: piAlone });
	assert.deepEqual(modelAgentNotes(rules, policy), [{ index: 8, split: true, agents: [] }], "Antigravity takes jobs, so only a pool without a share for the agent its automation is held to is left");
	assert.deepEqual(notes, [{ index: 0, agents: ["Antigravity"] }, { index: 3, agents: ["Antigravity"] }, { index: 5, ifPlanned: true, agents: ["Antigravity"] }, { index: 6, agents: ["Antigravity"] }, { index: 8, split: true, agents: [] }]);
	assert.match(modelAgentNoteText(notes[2], () => "Fix"), /^Fix: its first model runs with Antigravity, .* only on a machine where a plan pays for one of them/);
	assert.match(modelAgentNoteText(notes[4], () => "Fix"), /^Fix: it is kept with pi, and its pool has no share with pi, .*: take that split out of the pool's agents, or give it a share with pi$/);
	assert.match(modelAgentNoteText(notes[0], () => "Fix"), /^Fix: its models run with Antigravity, and this release runs no job with that, so its jobs are refused as agent-not-allowed before anything is spent: set run\.agent to "pi"/);
	assert.deepEqual(modelAgentNotes([entry(google)], {}), []);
});

test("a job that is tried again keeps pi for the model it worked on, and for no other", async () => {
	const other = "anthropic/claude-sonnet-5-5", fail = { code: 1, exitLineCode: 1, exitAuth: "verified", aborted: false, toolsStarted: false, replaySafe: true, providerFailure: { kind: "rate-limited" } };
	const named = (refs) => { const [first, ...rest] = refs; return { provider: first.split("/")[0], model: first.split("/")[1], fallbackModels: rest, models: refs }; };
	const refs = (d) => d.ran.map((job) => `${job.provider}/${job.model}`);
	for (const list of [[other, NEON], [NEON, other]]) {
		const d = deployment({ modelAgents: CHOICE, deps: { runContainer: async ({ job }) => (d.ran.push(job), d.ran.length === 1 ? fail : { code: 0, aborted: false }) } });
		await d.go("j1", named(list), { opts: { attempts: 3 } }).catch(() => {});
		await d.go("j1", named(list), { attemptsMade: 1, opts: { attempts: 3 } }).catch(() => {});
		assert.deepEqual(refs(d).filter((ref) => ref === NEON), [], `${list}: Google's model was given to another agent before the job began`);
		assert.equal(refs(d)[0], other);
	}
	const before = (fields) => ({ v: 1, jobId: "j1", attempt: 1, provider: "google-ai-ultra", model: "gemini-4-neon", outcome: "infra", startedAt: new Date(1_800_000_001_000).toISOString(), endedAt: new Date(1_800_000_002_000).toISOString(), ...fields });
	for (const [record, ran] of [[before({ reason: "rate-limited", budgetReserved: true, exitCode: 1 }), 1], [before({ reason: "container-never-started", budgetReserved: false, exitCode: null }), 0], [null, 0]]) {
		const d = deployment({ modelAgents: CHOICE, processor: { previousRecord: async () => record } });
		const got = await d.go("j1", {}, { attemptsMade: 1, opts: { attempts: 3 } });
		assert.deepEqual([d.ran.length, got?.reason === AGENT_NOT_ALLOWED], [ran, ran === 0], JSON.stringify(record));
	}
});

test("a list whose first try never started takes its next model where the first was given to another agent", async () => {
	const other = "anthropic/claude-sonnet-5-5", record = { v: 1, jobId: "j1", attempt: 1, outcome: "infra", reason: "container-never-started", budgetReserved: false, exitCode: null, startedAt: new Date(NOW + 1000).toISOString(), endedAt: new Date(NOW + 2000).toISOString() };
	const d = deployment({ modelAgents: CHOICE, processor: { previousRecord: async () => record } });
	await d.go("j1", { provider: "google-ai-ultra", model: "gemini-4-neon", fallbackModels: [other], models: [NEON, other] }, { attemptsMade: 1, opts: { attempts: 3 } });
	assert.deepEqual(d.ran.map((job) => `${job.provider}/${job.model}`), [other]);
});

test("a job held to no agent's name is refused also where its model is named, and never put back for ever", async () => {
	for (const agent of ["constructor", "antigravity"]) assert.deepEqual(await select(modelSelectionRedis(), POOL, { lockedModel: NEON }, { agent }), { refused: AGENT_NOT_ALLOWED });
});

test("a job that is answered or approved follows the choice while a plan can go on with it, and else keeps pi for its first model", async () => {
	const key = "openai/a", plan = "anthropic/claude-sonnet-5-5", paid = async (ref) => ref !== key;
	for (const [refs, closed] of [[[NEON], []], [[NEON, key], []], [[NEON, plan], [NEON]], [[plan, NEON], [NEON]], [[NEON, "google-ai-ultra/gemini-4-argon"], ["google-ai-ultra/gemini-4-argon"]]]) assert.deepEqual(await closedOnGoing({}, refs, { choice: CHOICE, onPlan: paid, allowed: piAlone }), closed, `${refs}`);
	assert.deepEqual(await closedOnGoing({}, [NEON, key], { choice: CHOICE, onPlan: async () => false, allowed: piAlone }), [], "and the same where this machine has keys alone");
	assert.deepEqual(await closedOnGoing({}, [NEON, key], { choice: CHOICE, allowed: piAlone }), [NEON], "where nothing can tell, it follows the choice");
	assert.deepEqual(await closedOnGoing({ agent: "antigravity" }, [NEON], { choice: CHOICE, onPlan: paid, allowed: piAlone }), [NEON]);
	assert.deepEqual(await closedOnGoing({ agent: "antigravity" }, [NEON, key], { choice: CHOICE, onPlan: paid }), [], "one that Antigravity began goes on with it where it runs");
	assert.deepEqual(await planPaysHere({}, async () => ({ ok: false, managed: ["google-ai-ultra"] }))(NEON), true, "a login that is signed out still pays");
	assert.deepEqual(await planPaysHere({}, async () => ({ ok: false, managed: true, unavailable: true }))(NEON), true, "and so does one that can't be read just now");
	await assert.rejects(planPaysHere({}, async () => ({ unavailable: true }))(NEON), /unavailable/);
	// The choice stood before the job, so its first run was on the second model, and so is what goes on after a person approved.
	const list = { provider: "google-ai-ultra", model: "gemini-4-neon", fallbackModels: [plan], models: [NEON, plan] };
	const d = deployment({ modelAgents: CHOICE, run: list, deps: { approvalRuntime: { before: async () => ({ ok: true }), finish: async () => {}, after: async () => ({}), afterRun: async () => ({}) } } });
	await d.go("j1"); await d.go("j2", { approvalRequestId: "r1" });
	assert.deepEqual(d.ran.map((job) => `${job.provider}/${job.model}`), [plan, plan]);
});

test("a list whose try did nothing goes on with its next model, and one of which nobody knows the work is not given another", async () => {
	const plan = "anthropic/claude-sonnet-5-5";
	for (const reason of ["container-never-started", "secret-resolver-unreachable"]) {
		let first = true, record = null;
		const d = deployment({ processor: { previousRecord: async () => record }, deps: { prepareWorkspace: async () => { if (first) { first = false; throw new InfraRetry("x", { reason, budgetReserved: false }); } return { workspace: "/w", jobDir: "/j" }; } } });
		const list = { provider: "google-ai-ultra", model: "gemini-4-neon", fallbackModels: [plan], models: [NEON, plan] };
		await d.go("j1", list, { opts: { attempts: 2 } }).catch(() => {});
		record = { v: 1, jobId: "j1", attempt: 1, outcome: "infra", reason, budgetReserved: false, exitCode: null, startedAt: new Date(NOW + 1000).toISOString(), endedAt: new Date(NOW + 2000).toISOString() };
		d.write(CHOICE);
		await d.go("j1", list, { attemptsMade: 1, opts: { attempts: 2 } });
		assert.deepEqual(d.ran.map((job) => `${job.provider}/${job.model}`), [plan], reason);
	}
	const d = deployment({ processor: { previousRecord: async () => null }, deps: { runContainer: async ({ job }) => (d.ran.push(job), { code: 1, exitLineCode: 1, exitAuth: "verified", aborted: false, toolsStarted: true, replaySafe: false }) } });
	const list = { provider: "google-ai-ultra", model: "gemini-4-neon", fallbackModels: [plan], models: [NEON, plan] };
	await d.go("j1", list, { opts: { attempts: 3 } }).catch(() => {});
	d.write(CHOICE);
	// What pi began stays pi's, which its mark says where no record of the try is left (issue #1869).
	await d.go("j1", list, { attemptsMade: 1, opts: { attempts: 3 } }).catch(() => {});
	assert.deepEqual(d.ran.map((job) => `${job.provider}/${job.model} ${job.agent ?? "pi"}`), Array(2).fill(`${NEON} pi`));
	// One that an older worker wrote doesn't say so, and is not given to another model either.
	const old = deployment({ modelAgents: CHOICE, processor: { previousRecord: async () => null } });
	await old.redis.set(modelAttemptKey("github:j1"), JSON.stringify({ ref: NEON, safe: false, failure: null, modelWhy: "primary" }));
	assert.deepEqual([(await old.go("j1", list, { attemptsMade: 1, opts: { attempts: 3 } }))?.reason, old.ran.length], [AGENT_NOT_ALLOWED, 0]);
});
