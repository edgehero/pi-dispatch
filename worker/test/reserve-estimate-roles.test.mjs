/**
 * Issue #1859 (REQ-OPERATOR-CONSOLE-ACTIONS, CONST-BUDGET-BEFORE-TOKENS): an estimate counts the models the pickup adds from the role map. Each case
 * is asked of the worker's own steps too (`pickupModelRoles`, then `reserveVerdict`), so what a person reads is what the worker holds.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { pickupModelRoles } from "../src/model-roles.mjs";
import { estimateReserve, reserveVerdict } from "../src/reserve-estimate.mjs";

const PLAN = "openai/gpt-5.5", PAID = "anthropic/claude-opus-5-5", SONNET = "anthropic/claude-sonnet-5-5", LOCAL = "local-ollama/q";
const notional = new Set(["openai"]);
const modelEndpoints = { endpoints: [{ id: "mac-ollama", host: "host.docker.internal", port: 11434, slots: 2, keyless: true }], models: { providers: { "local-ollama": { api: "openai-completions", baseUrl: "http://host.docker.internal:11434/v1", apiKey: "$PI_DISPATCH_KEYLESS", models: [{ id: "q" }] } } } };
const projects = [{ id: "shop", members: ["github:acme/web"] }];
const job = (more = {}) => ({ kind: "github", repo: "acme/web", flow: "build", provider: "openai", model: "gpt-5.5", models: [PLAN], maxCostUsd: 5, ...more });
const estimate = (data, modelRoles, more = {}) => estimateReserve(data, { env: {}, notional, pools: () => ({ modelPools: {}, modelRoles, projects, ...(more.planned && { planned: more.planned }) }), ...more });
/** What the worker holds for it on a machine that has the models of `held`, every one where it is left out. A model of openai is on a plan there, a local one is free. */
async function worker(data, modelRoles, { project = "shop", held = null } = {}) {
	const holds = async (ref) => (held !== null && !held.includes(ref) ? { held: false } : { held: true, cls: ref.startsWith("openai/") ? "subscription" : ref.startsWith("local-") ? "free" : "api" });
	const step = await pickupModelRoles(data, { settings: {}, readRoles: () => modelRoles, project, holds });
	assert.equal(step.pass, true, step.refused);
	return reserveVerdict({ ...step.job, maxCostMicros: 5_000_000 }, { notional, modelEndpoints }).reserve === "cap" ? 5_000_000 : 0;
}

test("a paid model that a default role adds makes a run on a plan hold its cap, as the worker does, and the role is named", async () => {
	const roles = { default: { planner: PAID } };
	const r = estimate(job(), roles);
	assert.equal(r.dollarsMicros, await worker(job(), roles));
	assert.deepEqual([r.dollarsMicros, r.unreserved, r.byRole, r.mayBill], [5_000_000, undefined, [{ role: "planner", model: PAID }], undefined]);
	assert.equal(estimate(job(), {}).unreserved, true, "with no role it holds nothing, as before");
});

test("so does a role of the project alone, and another project's role is not this run's", async () => {
	const roles = { shop: { planner: PAID } };
	assert.equal(estimate(job(), roles).dollarsMicros, await worker(job(), roles));
	assert.equal(estimate(job({ repo: "acme/other" }), roles).dollarsMicros, await worker(job(), roles, { project: null }));
	assert.equal(estimate(job({ repo: "acme/other" }), roles).dollarsMicros, 0);
	// The project's role stands in the place of the default one of its name.
	assert.equal(estimate(job(), { default: { planner: PAID }, shop: { planner: PLAN } }).dollarsMicros, 0);
});

test("a free local model is no longer free with a paid role, and stays free with a free one", () => {
	const local = job({ provider: "local-ollama", model: "q", models: undefined });
	assert.equal(estimate(local, {}, { modelEndpoints }).zeroRated, true);
	assert.deepEqual((({ zeroRated, dollarsMicros }) => ({ zeroRated, dollarsMicros }))(estimate(local, { default: { planner: PAID } }, { modelEndpoints })), { zeroRated: false, dollarsMicros: 5_000_000 });
	assert.equal(estimate(local, { default: { planner: LOCAL } }, { modelEndpoints }).zeroRated, true);
});

test("a role's fallback counts as the worker counts it", async () => {
	const roles = { default: { planner: { model: PLAN, fallbackModels: [PAID] } } };
	assert.equal(estimate(job(), roles).dollarsMicros, await worker(job(), roles));
	assert.deepEqual(estimate(job(), roles).byRole, [{ role: "planner", model: PAID }]);
});

test("a role that picks between a plan and a paid model may cost up to the cap where nobody can say which providers a login pays for", () => {
	const r = estimate(job(), { default: { planner: { candidates: [PLAN, PAID] } } });
	assert.deepEqual([r.dollarsMicros, r.mayBill, r.byProject, r.unreserved, r.byRole], [5_000_000, true, undefined, undefined, [{ role: "planner", model: PAID }]]);
});

test("beside a model on a plan no role of such a map takes an API key, so the run holds nothing, as the worker does", async () => {
	const planned = new Set(["openai"]);
	for (const roles of [
		{ default: { planner: { candidates: [PLAN, PAID] } } },
		{ default: { planner: { candidates: [PAID, SONNET] } } },
		{ default: { planner: { candidates: [PLAN, PAID] }, writer: PAID } },
		{ default: Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`r${i}`, { candidates: [`anthropic/m${i}`] }])) },
	]) {
		const r = estimate(job(), roles, { planned });
		assert.deepEqual([r.dollarsMicros, r.unreserved, r.byRole, r.mayBill], [await worker(job(), roles), true, undefined, undefined], JSON.stringify(roles).slice(0, 90));
	}
	// Where a login may pay for the other provider too, its class is the job's, and it may bill extra.
	assert.equal(estimate(job(), { default: { planner: { candidates: [PAID] } } }, { planned: new Set(["openai", "anthropic"]) }).mayBill, true);
	// The next models of a role join whatever it takes.
	const next = { default: { planner: { candidates: [PLAN, PAID] }, writer: { model: PAID, fallbackModels: [SONNET] } } };
	const r = estimate(job(), next, { planned });
	assert.deepEqual([r.dollarsMicros, r.mayBill, r.byRole], [await worker(job(), next), undefined, [{ role: "writer", model: SONNET }]]);
});

test("a run whose own model is a role is told so, and holds the cap for sure only where each model it may be is paid", async () => {
	const planned = new Set(["openai"]), own = job({ provider: undefined, model: "role:planner", models: undefined });
	const may = { default: { planner: { candidates: [PLAN, PAID] } } };
	const r = estimate(own, may, { planned });
	assert.deepEqual([r.dollarsMicros, r.mayBill, r.byRole], [5_000_000, true, [{ role: "planner", model: PAID, own: true }]]);
	assert.deepEqual([await worker(own, may, { held: [PAID] }), await worker(own, may)], [5_000_000, 0], "it is either, by the machine");
	assert.equal(estimate(own, { default: { planner: { candidates: [PAID, SONNET] } } }, { planned }).mayBill, undefined);
	assert.equal(estimate(own, { default: { planner: PLAN } }, { planned }).dollarsMicros, 0);
});

test("a free model beside more roles than a job may list still may cost up to the cap: a machine lacks some of them", async () => {
	const local = job({ provider: "local-ollama", model: "q", models: undefined });
	const roles = { default: Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`r${i}`, { candidates: [`anthropic/m${i}`] }])) };
	const r = estimate(local, roles, { modelEndpoints, planned: new Set() });
	assert.deepEqual([r.dollarsMicros, r.mayBill, r.zeroRated, r.byRole.length], [await worker(local, roles, { held: [LOCAL, "anthropic/m3"] }), true, false, 3]);
});

test("data that names no repository may be any project's: a role only one of them has is said as a maybe", () => {
	const r = estimate(job({ repo: undefined }), { shop: { planner: PAID } });
	assert.deepEqual([r.dollarsMicros, r.mayBill, r.byProject], [5_000_000, true, true]);
	assert.equal(estimate(job({ repo: undefined }), { default: { planner: PAID } }).mayBill, undefined, "one every project has is none");
});

test("with no maximum nothing is held, and the role that may bill is named all the same", () => {
	const r = estimate(job({ maxCostUsd: undefined }), { default: { planner: PAID } });
	assert.deepEqual([r.dollarsMicros, r.capMicros, r.byRole], [null, null, [{ role: "planner", model: PAID }]]);
});

test("a role map that can't be read is said, and never read as no roles", () => {
	const pools = () => { throw new Error("unreadable"); };
	const r = estimate(job(), {}, { pools });
	assert.deepEqual([r.dollarsMicros, r.unreserved, r.rolesUnread], [5_000_000, undefined, true]);
	// A run that bills anyway holds its cap either way.
	assert.equal(estimate(job({ provider: "anthropic", model: "claude-opus-5-5", models: [PAID] }), {}, { pools }).rolesUnread, undefined);
});

test("a job that takes no roles is priced by its own models: a draft, a drafted fix, a council; and a cap of 0 stays 0", () => {
	const roles = { default: { planner: PAID } };
	for (const more of [{ taskDraft: { id: "a" } }, { fixDraft: { id: "a" } }, { council: {} }, { maxCostUsd: 0 }]) assert.equal(estimate(job(more), roles).dollarsMicros, 0, JSON.stringify(more));
});

test("a run whose own model bills says nothing new", () => {
	const paid = job({ provider: "anthropic", model: "claude-opus-5-5", models: [PAID] });
	assert.deepEqual(estimate(paid, { default: { planner: PAID } }), estimateReserve(paid, { env: {}, notional }));
});
