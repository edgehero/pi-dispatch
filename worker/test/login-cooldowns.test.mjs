import assert from "node:assert/strict";
import { test } from "node:test";
import { modelCooldownChecks } from "../src/doctor.mjs";
import { loginCooldownsKey, modelCooldownKey, readModelCooldown } from "../src/model-cooldowns.mjs";
import { markModelCooldown, selectFailoverJob } from "../src/model-failover.mjs";
import { selectRandomModelJob } from "../src/model-selection.mjs";
import { makeRoleLimited } from "../src/role-holds.mjs";
import { DEFAULTS, NOW, refOf, refused, run, world } from "./helpers/login-world.mjs";

// Issue #1605: a cooldown belongs to the payer the provider refused, so a refusal on one login keeps no other login's work off the model.

const REF = refOf("anthropic");
const other = "anthropic/claude-haiku-4-5";
const cool = (redis, login) => markModelCooldown(redis, REF, { kind: "rate-limited", resetAt: NOW + 600_000 }, { now: () => NOW, login });

test("a refusal is written for the login the call ran on, and an API key's where it always was", async () => {
	for (const [logins, want] of [[undefined, "claude-a"], [{ anthropic: "claude-b" }, "claude-b"]]) {
		const w = await world();
		await run(w, "anthropic", { logins, attempts: 1, container: async () => ({ ...refused("anthropic"), providerFailure: { kind: "rate-limited", resetAt: NOW + 60_000 } }) });
		for (const login of ["claude-a", "claude-b", null]) assert.equal((await readModelCooldown(w.redis, REF, { now: () => NOW, login })) !== null, login === want, `${want}: ${login}`);
	}
	const key = await world({ bindings: {} });
	await run(key, "anthropic", { attempts: 1, container: async () => ({ ...refused("anthropic"), providerFailure: { kind: "rate-limited", resetAt: NOW + 60_000 } }) });
	assert.ok(key.redis.store.has(modelCooldownKey(REF)) && !key.redis.store.has(loginCooldownsKey(REF)));
});

test("a fallback list, a pool and a role ask for the cooldown of the login their job is on", async () => {
	const w = await world();
	await cool(w.redis, "claude-a");
	const base = { models: [REF, other], maxCostMicros: 1_000_000 };
	const asked = { redis: w.redis, id: "x", now: () => NOW, checkCandidate: async () => null, modelView: () => null, log: () => {} };
	for (const [logins, first] of [[{ anthropic: "claude-a" }, other], [{ anthropic: "claude-b" }, REF], [{ anthropic: null }, REF], [undefined, REF]]) {
		const job = { ...base, ...(logins && { logins }) };
		const listed = await selectFailoverJob({ ...job, provider: "anthropic", model: REF.slice(10), fallbackModels: [other] }, asked);
		assert.equal(listed.ref, first, `list ${JSON.stringify(logins)}`);
		const drawn = await selectRandomModelJob({ ...job, modelSelection: { strategy: "random", candidates: [REF, other] } }, { ...asked, id: JSON.stringify(logins ?? "none"), randomInt: (n) => n - 1 });
		assert.equal(drawn.ref, first, `pool ${JSON.stringify([logins, drawn])}`);
		// What the job's data names is not asked: whoever wrote the queue would choose the payer.
		const limited = makeRoleLimited({ redis: w.redis, limits: [], now: () => NOW, logins: logins ?? null });
		assert.equal((await limited(REF, { ...base, logins: { anthropic: "claude-a" } }))?.why ?? null, first === REF ? null : "cooldown", `role ${JSON.stringify(logins)}`);
	}
	// An API key that cools down is not a login's limit either.
	await markModelCooldown(w.redis, other, { kind: "rate-limited", resetAt: NOW + 600_000 }, { now: () => NOW });
	assert.equal((await selectFailoverJob({ ...base, logins: DEFAULTS, provider: "anthropic", model: REF.slice(10), fallbackModels: [other] }, asked)).ref, other);
});

test("a role goes on to its next model by the cooldown of the login its job is on, not of the one its data names", async () => {
	for (const [login, ran] of [["claude-a", refOf("openai")], ["claude-b", REF]]) {
		const w = await world();
		await cool(w.redis, "claude-a");
		const refs = [REF, refOf("openai")];
		const out = await run(w, "anthropic", { logins: { anthropic: login }, data: { provider: undefined, model: "role:worker", models: refs, logins: { anthropic: "claude-a" } }, options: { readModelRoles: () => ({ default: { worker: { candidates: refs } } }) } });
		assert.equal(out.logs.find(([event]) => event === "model_roles_chosen")[1].main, ran, login);
	}
});

test("doctor names the login that cools down, and says of an API key what it said", () => {
	const row = { ref: REF, kind: "rate-limited", until: NOW };
	const [key, login, odd] = modelCooldownChecks([row, { ...row, login: "claude-b" }, { ...row, login: "a b" }]).map((check) => check.label);
	assert.equal(key, `Model ${REF} is cooling down until ${new Date(NOW).toISOString()} (rate-limited)`);
	assert.equal(login, `Model ${REF} is cooling down on the login claude-b until ${new Date(NOW).toISOString()} (rate-limited)`);
	assert.equal(odd, key, "an id that is not one is not printed");
});
