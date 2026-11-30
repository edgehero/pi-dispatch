import assert from "node:assert/strict";
import { test } from "node:test";
import { makeProcessor } from "../src/index.mjs";
import { pickupModelRoles } from "../src/model-roles.mjs";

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

test("a watch job and an answer draft read no map, and a random pool's job only gets the aliases", async () => {
	let reads = 0;
	const readRoles = () => { reads += 1; return ROLES; };
	assert.deepEqual(await step({ kind: "github", model: "role:editor", watch: { rule: "w" } }, { readRoles }), { refused: "model-role-unknown" });
	assert.deepEqual(await step({ kind: "github", model: "role:editor", answerDraft: { project: null } }, { readRoles }), { refused: "model-role-unknown" });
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
