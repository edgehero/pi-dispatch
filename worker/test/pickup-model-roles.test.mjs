import assert from "node:assert/strict";
import { test } from "node:test";
import { makeProcessor } from "../src/index.mjs";
import { pickupModelGates } from "../src/model-catalog.mjs";
import { modelPickedLater, pickupModelRoles } from "../src/model-roles.mjs";

/**
 * Issue #1145: the pickup's model role step is one export, `pickupModelRoles`, which the worker's model selection calls and
 * the console's model role edit preview asks about each job in line. It answers the effective job or the worker's reason.
 */

const NOW = Date.parse("2026-11-30T12:00:00Z");
const SETTINGS = { provider: "openai", model: "default", maxTurns: 5, dailyCap: 10, concurrency: 3, softHoldPct: null };
const ROLES = { default: { editor: "openai/first", planner: { model: "openai/plan", fallbackModels: ["openai/backup"] } }, web: { editor: "anthropic/web" } };
const step = (data, opts = {}) => pickupModelRoles(data, { settings: SETTINGS, readRoles: () => ROLES, ...opts });

test("the step answers the resolved job, or the worker's reason for a role it cannot resolve", async () => {
	const passed = await step({ kind: "github", model: "role:editor" });
	assert.equal(passed.pass, true);
	assert.deepEqual([passed.job.provider, passed.job.model, passed.job.modelRole], ["openai", "first", "editor"]);
	assert.deepEqual(await step({ kind: "github", model: "role:gone" }), { refused: "model-role-unknown" });
	assert.deepEqual(await step({ kind: "github", provider: "anthropic", model: "role:editor" }), { refused: "model-role-provider-conflict" });
	assert.deepEqual(await step({ kind: "github", model: "role:planner", fallbackModels: ["openai/other"] }), { refused: "model-roles-invalid" });
	// The job's project picks its scope.
	const scoped = await step({ kind: "github", model: "role:editor" }, { project: "web" });
	assert.deepEqual([scoped.job.provider, scoped.job.model], ["anthropic", "web"]);
	// A deployment default that is a role reaches the map like a trigger's.
	assert.deepEqual(await step({ kind: "github" }, { settings: { ...SETTINGS, model: "role:gone" } }), { refused: "model-role-unknown" });
	assert.equal((await step({ kind: "github" }, { settings: { ...SETTINGS, model: "role:editor" } })).job.model, "first");
});

// Issue #1240's reviews: each of these runs in a mode of the runner that refuses a role map beside its own input, so on a deployment
// with a map every one of them ended in its container with a configuration refusal.
test("a council, a model pool check, a question grouping and a dispatcher's decision read no map, as their runner takes none", async () => {
	let reads = 0;
	const readRoles = () => { reads += 1; return ROLES; };
	const base = { kind: "local", provider: "anthropic", model: "claude-opus-5-5", models: ["anthropic/claude-opus-5-5", "openai/gpt-5.2"], maxCostUsd: "0.30" };
	for (const mark of [{ council: { id: "a".repeat(64) } }, { modelPoolCheck: { version: 1 } }, { questionGrouping: { project: null } }, { dispatcherDecision: { dispatcherId: "d" } }]) {
		const got = await step({ ...base, ...mark }, { readRoles });
		assert.deepEqual([got.pass, got.job.modelRoles, got.job.models], [true, undefined, base.models], JSON.stringify(mark));
	}
	assert.equal(reads, 0);
	assert.ok((await step(base, { readRoles })).job.modelRoles, "an ordinary local job still takes it");
	const { assertWatchCompatible } = await import("../../image/runner/src/watch.mjs");
	assert.throws(() => assertWatchCompatible({}, { roles: { default: {} } }), /watch jobs cannot load/, "what they met in the container");
	assert.doesNotThrow(() => assertWatchCompatible({}, { roles: null }));
});

test("a watch job, an answer draft and a workflow step read no map, and a random pool's job only gets the aliases", async () => {
	let reads = 0;
	const readRoles = () => { reads += 1; return ROLES; };
	assert.deepEqual(await step({ kind: "github", model: "role:editor", watch: { rule: "w" } }, { readRoles }), { refused: "model-role-unknown" });
	assert.deepEqual(await step({ kind: "github", model: "role:editor", answerDraft: { project: null } }, { readRoles }), { refused: "model-role-unknown" });
	// Issue #789: nor a workflow step, a read-only job whose role map the runner would refuse (#1219's lab).
	const stepJob = await step({ kind: "local", provider: "ollama", model: "qwen3", workflowStep: { dispatcherId: "w", wfId: "a".repeat(32), step: 1 } }, { readRoles });
	assert.deepEqual([stepJob.pass, stepJob.job.modelRoles], [true, undefined]);
	assert.equal(reads, 0);
	const pool = await step({ kind: "github", models: ["openai/first"], modelSelection: { strategy: "random", candidates: ["openai/first"] } }, { readRoles });
	assert.deepEqual([pool.pass, pool.job.modelRoles], [true, { editor: "openai/first", planner: "openai/plan" }]);
	// A map that cannot be read with a reason refuses by it; any other failure is the caller's to retry.
	assert.deepEqual(await step({ kind: "github" }, { readRoles: () => { throw Object.assign(new Error("invalid"), { modelSelectionReason: "model-roles-invalid" }); } }), { refused: "model-roles-invalid" });
	await assert.rejects(step({ kind: "github" }, { readRoles: () => { throw new Error("unreadable"); } }), /unreadable/);
});

test("the processor records the step's own reason, and runs the job the step passes", async () => {
	const cases = [
		[{ model: "role:gone" }, ROLES],
		[{ provider: "anthropic", model: "role:editor" }, ROLES],
		[{ model: "role:planner", fallbackModels: ["openai/other"] }, ROLES],
		[{ model: "role:editor" }, ROLES],
		[{ provider: "openai", model: "plain" }, {}],
	];
	for (const [fields, roles] of cases) {
		const data = { kind: "github", repo: "org/repo", ...fields };
		const records = [];
		const processor = makeProcessor({ redis: { get: async () => null, set: async () => "OK", incr: async () => 1, decr: async () => 0, expire: async () => 1 }, cancelJob: () => {}, stopContainer: () => {}, now: () => NOW,
			getSettings: () => SETTINGS, readModelRoles: () => roles, recordRun: (row) => records.push(row),
			deps: { now: new Date(NOW), imagePreflight: async () => ({ ok: true, capabilities: ["exitAuth", "modelPolicy", "modelRoles"] }), subscriptionAuthRequired: async () => false, mintToken: async () => "token", isDefaultBranchProtected: async () => true,
				prepareWorkspace: async () => ({ workspace: "/w", jobDir: "/j" }), stageModelRoleInputs: async () => {}, cleanup: async () => {}, comment: async () => {}, log: () => {}, runContainer: async () => ({ code: 0, aborted: false }) } });
		const result = await processor({ id: "roles-1", moveToDelayed: async () => {}, attemptsMade: 0, name: "github", data }, "lock", new AbortController().signal);
		const said = await pickupModelRoles(data, { settings: SETTINGS, readRoles: () => roles });
		assert.equal(result.reason ?? null, said.refused ?? null, JSON.stringify(fields));
		assert.equal(result.outcome, said.refused ? "policy" : "completed", JSON.stringify(fields));
	}
});

/**
 * Issue #1150: the processor's free model gates after the role step are one export too, `pickupModelGates` (the worker
 * package's `./model-catalog`), which the processor calls on the job the step resolved and the console's model role edit
 * preview asks on the same job under each map. It answers what the processor records, in its order.
 */
test("the free model gates answer the reason and why the processor records, in its order", async () => {
	const fable = { provider: "anthropic", id: "claude-fable-5" };
	const cases = [
		// [the job's fields, the catalog's answer, the gates' answer]
		[{ provider: "openai", model: "plain", models: ["openai/plain", "openai/plain"] }, { unknown: { provider: "openai", id: "plain" }, why: "not-in-catalog" }, { refused: "model-unknown", why: "list-malformed" }],
		[{ provider: "openai", model: "plain", models: ["openai/other"] }, { unknown: { provider: "openai", id: "plain" }, why: "not-in-catalog" }, { refused: "model-unknown", why: "not-in-catalog" }],
		[{ provider: "openai", model: "plain", models: ["openai/other"] }, { fallbackUnlisted: fable, why: "fallback-unlisted" }, { refused: "model-not-allowed", why: null }],
		[{ provider: "anthropic", model: "claude-fable-5", models: ["anthropic/claude-fable-5"] }, { fallbackUnlisted: fable, why: "fallback-unlisted" }, { refused: "model-not-allowed", why: "fallback-unlisted" }],
		[{ provider: "openai", model: "plain", models: ["openai/plain"] }, { ok: true }, { pass: true }],
		[{ provider: "openai", model: "plain" }, { ok: true }, { pass: true }],
	];
	for (const [fields, known, answer] of cases) {
		const asked = [];
		const gates = await pickupModelGates({ kind: "github", ...fields }, { checkModelsKnown: async (refs) => (asked.push(refs), known) });
		assert.deepEqual({ refused: gates.refused, why: gates.why, pass: gates.pass }, { refused: undefined, why: undefined, pass: undefined, ...answer }, JSON.stringify(fields));
		// A malformed list is refused before the catalog is asked; otherwise the main model first, then every listed one.
		assert.deepEqual(asked, answer.why === "list-malformed" ? [] : [[{ provider: fields.provider, id: fields.model, main: true }, ...(fields.models ?? []).map((ref) => ({ provider: ref.split("/")[0], id: ref.split("/")[1] }))]]);
		const records = [];
		const processor = makeProcessor({ redis: { get: async () => null, set: async () => "OK", incr: async () => 1, decr: async () => 0, expire: async () => 1 }, cancelJob: () => {}, stopContainer: () => {}, now: () => NOW,
			getSettings: () => SETTINGS, readModelRoles: () => ({}), recordRun: (row) => records.push(row),
			deps: { now: new Date(NOW), imagePreflight: async () => ({ ok: true, capabilities: ["exitAuth", "modelPolicy", "modelRoles"] }), subscriptionAuthRequired: async () => false, mintToken: async () => "token", isDefaultBranchProtected: async () => true,
				prepareWorkspace: async () => ({ workspace: "/w", jobDir: "/j" }), stageModelRoleInputs: async () => {}, cleanup: async () => {}, comment: async () => {}, log: () => {}, runContainer: async () => ({ code: 0, aborted: false }),
				checkModelsKnown: async () => known } });
		const result = await processor({ id: "gates-1", moveToDelayed: async () => {}, attemptsMade: 0, name: "github", data: { kind: "github", repo: "org/repo", ...fields } }, "lock", new AbortController().signal);
		assert.deepEqual([result.reason ?? null, result.why ?? null], [answer.refused ?? null, answer.why ?? null], JSON.stringify(fields));
	}
	// A catalog that cannot be read just now is no answer, which the processor retries.
	assert.deepEqual(await pickupModelGates({ provider: "openai", model: "plain" }, { checkModelsKnown: () => ({ unavailable: "EIO" }) }), { unavailable: "EIO" });
});

test("a later step picks the model of a random pool's job, a fallback job's and a recovery's, and of no other", () => {
	assert.equal(modelPickedLater({ modelSelection: { strategy: "random", candidates: ["openai/a"] } }), true);
	assert.equal(modelPickedLater({ provider: "openai", model: "a", fallbackModels: ["openai/b"] }), true);
	assert.equal(modelPickedLater({ provider: "openai", model: "a", recover: true, recoveryOf: "run-1" }), true);
	assert.equal(modelPickedLater({ provider: "openai", model: "a", recover: true }), false, "a recovery with no run to recover runs as it is");
	assert.equal(modelPickedLater({ provider: "openai", model: "a", models: ["openai/a"] }), false);
});
