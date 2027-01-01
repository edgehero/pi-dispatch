import assert from "node:assert/strict";
import { test } from "node:test";
import { isModelPoolsNearMiss, modelPoolFor, modelPoolVersions, poolChangedHands, poolsNamedBy, resolveModelPool, samePoolDraw, validateModelPools } from "../src/model-pools.mjs";
import { modelSelectionProblem } from "../src/model-ref.mjs";
import { TRIGGERS_FILE_VERSION, parseTriggersDocument, triggersFileVersionFor } from "../src/triggers.mjs";
import { JOB_DATA_VERSION, jobDataNewer, withJobDataVersion } from "../src/job-data-version.mjs";
import { reviewIdentityOf, reviewModelsOf } from "../src/review-stage.mjs";
import { recordedModelSelection } from "../src/model-selection-record.mjs";

// Issue #1683: a random pool with a name. The block, the name in its place, and the versions an older service waits on.
const STRONG = { candidates: ["openai/a", "anthropic/b"], weights: { "openai/a": 3 } };
const named = (pool) => ({ strategy: "random", pool });
const trigger = (run) => ({ on: { type: "label", any: ["fix"] }, run: { kind: "github", flow: "fix", ...run } });
const load = (document) => parseTriggersDocument(JSON.stringify({ version: 27, ...document }), "/d/triggers.json");

test("a pool has a name in the common row or a project's, and is judged as an automation's own pool is", () => {
	const pools = { default: { strong: STRONG }, ops: { strong: { candidates: ["openai/ops"] }, "ops-only": { candidates: ["openai/x"] } } };
	assert.deepEqual(validateModelPools(pools), pools);
	assert.deepEqual(validateModelPools(undefined), {});
	const refused = (value, why) => assert.throws(() => validateModelPools(value), (error) => error.piDispatchConfig === true && why.test(error.message), String(why));
	for (const name of ["Strong", "2fast", "a b", "", "x".repeat(33), "inherit", "constructor", "prototype", "__proto__"]) refused(JSON.parse(`{"default":{${JSON.stringify(name)}:{"candidates":["openai/a"]}}}`), /no valid name/);
	refused({ "Not A Project": {} }, /default or a project's id/);
	refused([], /must map/);
	refused({ default: { strong: ["openai/a"] } }, /strong must be an object with candidates/);
	refused({ default: { strong: { candidates: [] } } }, /modelPools\.default\.strong /);
	refused({ default: { strong: { candidates: ["role:editor"] } } }, /modelPools\.default\.strong /);
	refused({ default: { strong: { candidates: ["openai/a", "openai/a"] } } }, /strong /);
	refused({ default: { strong: { candidates: ["openai/a"], weights: { "openai/b": 2 } } } }, /strong /);
	refused({ default: { strong: { candidates: ["openai/a"], maxCostUsd: "1" } } }, /only candidates, weights and agents/);
	refused({ default: { strong: { pool: "light", candidates: ["openai/a"] } } }, /only candidates, weights and agents/);
	const many = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`p${i}`, { candidates: ["openai/a"] }]));
	assert.equal(Object.keys(validateModelPools({ default: many(16) }).default).length, 16);
	refused({ default: many(17) }, /more than 16 pools/);
	assert.throws(() => validateModelPools({ default: { strong: { candidates: ["secret-provider/"] } } }), (error) => !error.message.includes("secret-provider"), "a refusal names the pool, never a model");
});

test("the file loads its pools, refuses a misspelt block by name, and takes an automation whose pool is not there", () => {
	const document = { version: 27, modelPools: { default: { strong: STRONG } }, triggers: [trigger({ modelSelection: named("strong") }), trigger({ modelSelection: named("nobody") })] };
	const loaded = load(document);
	assert.deepEqual(loaded.modelPools, document.modelPools);
	assert.deepEqual(loaded.triggers.map((t) => t.run.modelSelection), [named("strong"), named("nobody")]);
	assert.deepEqual(load({ triggers: [] }).modelPools, {});
	for (const key of ["modelPool", "model_pools", "modelpools", "sharedModelPools"]) {
		assert.equal(isModelPoolsNearMiss(key), true, key);
		assert.throws(() => load({ [key]: {}, triggers: [] }), /did you mean "modelPools"/, key);
	}
	assert.equal(isModelPoolsNearMiss("modelPools"), false);
	assert.equal(isModelPoolsNearMiss("modelRoles"), false);
});

test("an automation names a pool or holds one, never both, and a list or a cap beside the name stays allowed", () => {
	const run = (modelSelection, more = {}) => () => load({ triggers: [trigger({ modelSelection, ...more })] });
	assert.throws(run({ ...named("strong"), candidates: ["openai/a"] }), /pool beside candidates, weights or agents/);
	assert.throws(run({ ...named("strong"), weights: { "openai/a": 2 } }), /pool beside candidates, weights or agents/);
	assert.throws(run({ ...named("strong"), project: "ops" }), /unknown field/);
	assert.throws(run({ pool: "strong" }), /strategy must be "random"/);
	assert.throws(run(named("No Such Name")), /must be the name of a shared pool/);
	assert.throws(run(named("strong"), { model: "a", provider: "openai" }), /modelSelection/);
	assert.throws(run(named("strong"), { fallbackModels: ["openai/a"], models: ["openai/a"] }), /modelSelection/);
	assert.doesNotThrow(run(named("strong"), { models: ["openai/other"], maxCostUsd: "none" }));
});

test("only a pool that is named asks for a newer worker and a newer reader of the file", () => {
	assert.deepEqual([TRIGGERS_FILE_VERSION >= 27, JOB_DATA_VERSION >= 30], [true, true]);
	const file = (run) => triggersFileVersionFor({ modelPools: { default: { strong: STRONG } }, triggers: [trigger(run)] });
	assert.equal(file({}), 1, "the block alone draws nothing yet");
	assert.equal(file({ modelSelection: named("strong") }), 27);
	assert.equal(file({ review: { flow: "review", pool: "strong" } }), 27);
	assert.equal(file({ mergeGrant: { review: { flow: "review", pool: "strong" } } }), 27);
	const own = file({ modelSelection: { strategy: "random", candidates: ["openai/a"] } });
	assert.ok(own < 27, "a pool of its own keeps the version it had");
	const data = withJobDataVersion({ kind: "github", modelSelection: named("strong") });
	assert.equal(data.dataVersion, 30);
	assert.deepEqual(jobDataNewer(data, { supported: 29 }), { version: 30 }, "a 5.9.0 worker leaves the job for one that knows pools");
	assert.ok((withJobDataVersion({ kind: "github", modelSelection: { strategy: "random", candidates: ["openai/a"] } }).dataVersion ?? 1) < 30);
});

test("a name becomes the pool as it stands in the job's project, and its models are what the job may use", () => {
	const pools = validateModelPools({ default: { strong: STRONG }, ops: { strong: { candidates: ["openai/ops"] } } });
	const queued = { kind: "github", modelSelection: named("strong"), models: ["openai/other"], modelPool: { name: "forged", scope: "default" } };
	const { data } = resolveModelPool(queued, pools, null);
	assert.deepEqual(data, { kind: "github", modelSelection: { strategy: "random", ...STRONG }, models: STRONG.candidates, modelPool: { name: "strong", scope: "default" } });
	assert.equal(modelSelectionProblem(data.modelSelection), null);
	assert.deepEqual(queued.modelSelection, named("strong"), "what was queued is left as it was");
	data.modelSelection.candidates.push("openai/zzz");
	assert.equal(pools.default.strong.candidates.length, 2, "and so is the file's pool");
	assert.deepEqual(resolveModelPool(queued, pools, "ops").data.modelPool, { name: "strong", scope: "ops" });
	assert.deepEqual(resolveModelPool(queued, pools, "web").data.modelPool, { name: "strong", scope: "default" });
	assert.deepEqual(resolveModelPool({ modelSelection: named("nobody") }, pools, "ops"), { refused: "model-pool-unknown" });
	for (const name of ["constructor", "toString", "hasOwnProperty"]) assert.deepEqual(resolveModelPool({ modelSelection: named(name) }, pools, "constructor"), { refused: "model-pool-unknown" }, name);
	const own = { modelSelection: { strategy: "random", candidates: ["openai/a"] }, models: ["openai/a"] };
	assert.equal(resolveModelPool(own, pools).data, own, "a pool of its own passes untouched");
	assert.equal(resolveModelPool({ ...own, modelPool: { name: "forged" } }, pools).data.modelPool, undefined, "only the file says which pool it was");
	assert.notEqual(modelSelectionProblem(named("strong")), null, "a step nobody resolved for refuses the bare name");
	assert.deepEqual(modelPoolVersions(pools, "strong", [null, "web", "ops"]).map((row) => row.scope), ["default", "ops"]);
	assert.equal(modelPoolFor(pools, "strong", "ops").scope, "ops");
	assert.deepEqual([samePoolDraw(STRONG, { candidates: ["anthropic/b", "openai/a"], weights: { "openai/a": 3, "anthropic/b": 1 } }), samePoolDraw(STRONG, { candidates: STRONG.candidates })], [true, false]);
	// Issue #1843: who runs a model is another, which a pool of pi alone never says, however it is written.
	const split = (agents, more = {}) => ({ candidates: ["a/m", "b/n"], ...(agents === null ? {} : { agents: { "a/m": agents } }), ...more });
	for (const [from, to, is] of [[null, { antigravity: 1 }, true], [{ pi: 1 }, { antigravity: 1 }, true], [{ pi: 1, antigravity: 1 }, { pi: 2, antigravity: 1 }, true], [{ antigravity: 2 }, null, true], [{ antigravity: 2 }, { antigravity: 2 }, false], [{ pi: 1 }, { pi: 2 }, false], [null, { pi: 2 }, false], [null, null, false]]) assert.equal(poolChangedHands(split(from), split(to)), is, JSON.stringify([from, to]));
	assert.deepEqual([poolChangedHands(split(null, { weights: { "a/m": 3 } }), split({ antigravity: 3 })), poolChangedHands(split(null), { ...split({ antigravity: 1 }), candidates: ["a/m"] })], [true, false]);
});

test("a review draws from a pool of its own, and one with none keeps the identity it had before pools had names", () => {
	const run = { provider: "openai", model: "a", models: ["openai/a"], maxTurns: 9 };
	const before = { flow: "review", provider: "openai", model: "a", models: ["openai/a"], fallbackModels: null, modelSelection: null, thinkingLevel: null, maxTurns: 9 };
	assert.equal(JSON.stringify(reviewIdentityOf({ flow: "review" }, run)), JSON.stringify(before), "byte for byte, so nothing is reviewed again after the update");
	assert.deepEqual(reviewModelsOf({ flow: "review", pool: "reviewers" }, run), { modelSelection: named("reviewers") });
	const own = reviewIdentityOf({ flow: "review", pool: "reviewers" }, run);
	assert.deepEqual([own.provider, own.model, own.models, own.modelSelection], [null, null, null, named("reviewers")]);
	assert.notDeepEqual(own, reviewIdentityOf({ flow: "review", pool: "strong" }, run));
	assert.deepEqual(reviewIdentityOf({ flow: "review", pool: "strong" }, { modelSelection: named("strong") }), reviewIdentityOf({ flow: "review" }, { modelSelection: named("strong") }), "naming the pool of the work is the review of one that names none");
	assert.deepEqual(poolsNamedBy({ modelSelection: named("strong"), review: { flow: "r", pool: "reviewers" } }), [{ part: "work", name: "strong" }, { part: "review", name: "reviewers" }]);
	assert.deepEqual(poolsNamedBy({ mergeGrant: { review: { flow: "r", pool: "reviewers" } } }), [{ part: "review", name: "reviewers" }]);
	assert.deepEqual(poolsNamedBy({ modelSelection: { strategy: "random", candidates: ["openai/a"] }, review: { flow: "r" } }), []);
	assert.throws(() => load({ triggers: [trigger({ review: { flow: "review", pool: "No" } })] }), /review\.pool must be the name of a shared pool/);
	assert.equal(load({ triggers: [trigger({ maxCostUsd: "2", review: { flow: "review", pool: "reviewers" } })] }).triggers[0].run.review.pool, "reviewers");
});

test("a run's record keeps the pool's name and weights of a shared pool, and is what it was for a pool of its own", () => {
	const drawn = { strategy: "random", candidates: ["openai/a", "anthropic/b"] };
	assert.deepEqual(recordedModelSelection({ ...drawn, pool: "strong", weights: { "openai/a": 3 } }), { ...drawn, pool: "strong", weights: { "openai/a": 3 } });
	assert.deepEqual(recordedModelSelection(drawn), drawn);
	assert.deepEqual(recordedModelSelection({ ...drawn, weights: { "openai/a": 3 } }), drawn, "weights without a name are not recorded, as before");
	assert.equal(recordedModelSelection({ ...drawn, pool: "No Name" }), null);
	assert.equal(recordedModelSelection({ ...drawn, pool: "strong", weights: { "openai/zzz": 3 } }), null);
});
