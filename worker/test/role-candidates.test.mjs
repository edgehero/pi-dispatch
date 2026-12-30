import assert from "node:assert/strict";
import { test } from "node:test";
import { ROLE_CANDIDATES_MAX, pickupModelRoles, resolveRoleCandidates, roleMapFor, roleRefsOf, scopeHasCandidates, validateModelRoles } from "../src/model-roles.mjs";
import { makeRoleHolds } from "../src/role-holds.mjs";
import { parseTriggersDocument, triggersFileVersionFor } from "../src/triggers.mjs";

/**
 * Issue #1193, interchangeable models: a role lists candidates in the operator's order, and each host takes the first one
 * it holds, keeping every route of one job in one paid class beside free local models, and never moving to a paid
 * candidate because a subscription ran out.
 */

const SETTINGS = { provider: "openai", model: "default", maxTurns: 5, dailyCap: 10, concurrency: 3, softHoldPct: null };
const ROLES = validateModelRoles({
	default: {
		strong: { candidates: ["anthropic/claude-sonnet-4-5", "openrouter/anthropic/claude-sonnet-4.5", "openai/gpt-5.1"] },
		cheap: { candidates: ["anthropic/claude-haiku-4-5", "ollama/qwen3:8b", "openai/gpt-5-mini"] },
		explorer: "openai/gpt-5-mini",
	},
});

/** A host's holdings: ref -> class, anything else not held. */
const host = (held) => async (ref) => (Object.hasOwn(held, ref) ? { held: true, cls: held[ref] } : { held: false, why: "provider-unconfigured" });

test("a role of candidates: 1 to 8 models, exclusive with model and fallbackModels, no role and no repeat; the declared map names each role's first", () => {
	assert.deepEqual(roleRefsOf(ROLES.default.strong), ["anthropic/claude-sonnet-4-5", "openrouter/anthropic/claude-sonnet-4.5", "openai/gpt-5.1"]);
	assert.equal(roleMapFor(ROLES).strong, "anthropic/claude-sonnet-4-5", "the declared map, before a host is asked, names the first");
	assert.equal(roleMapFor(ROLES).explorer, "openai/gpt-5-mini");
	assert.equal(scopeHasCandidates(ROLES), true);
	assert.equal(scopeHasCandidates(validateModelRoles({ default: { a: "p/m" } })), false);
	assert.equal(ROLE_CANDIDATES_MAX, 8);
	const bad = [
		{ default: { a: { candidates: [] } } },
		{ default: { a: { candidates: Array.from({ length: 9 }, (_, i) => `p/m${i}`) } } },
		{ default: { a: { candidates: ["p/m", "P/M"] } } },
		{ default: { a: { candidates: ["role:b"] } } },
		{ default: { a: { candidates: ["nomodel"] } } },
		{ default: { a: { candidates: ["p/m"], model: "p/m" } } },
		{ default: { a: { candidates: ["p/m"], fallbackModels: ["p/n"] } } },
		{ default: { a: { candidates: "p/m" } } },
	];
	for (const value of bad) assert.throws(() => validateModelRoles(value), { modelSelectionReason: "model-roles-invalid" }, JSON.stringify(value));
});

test("the triggers file: a role of candidates loads and stamps version 17; a map without one keeps its version", () => {
	const doc = { version: 17, triggers: [], modelRoles: { default: { strong: { candidates: ["openai/gpt-5.1", "anthropic/claude-sonnet-4-5"] } } } };
	assert.equal(triggersFileVersionFor(doc), 17);
	const parsed = parseTriggersDocument(JSON.stringify(doc), "triggers.json");
	assert.deepEqual(parsed.modelRoles.default.strong, { candidates: ["openai/gpt-5.1", "anthropic/claude-sonnet-4-5"] });
	assert.equal(triggersFileVersionFor({ triggers: [], modelRoles: { default: { strong: "openai/gpt-5.1" } } }), 1);
});

test("resolution: the job's role takes its first held candidate; other roles stay in its paid class, a free local model beside either; a role with none is left out", async () => {
	// A Claude subscription, OpenRouter and OpenAI keys, Ollama.
	const all = host({ "anthropic/claude-sonnet-4-5": "subscription", "anthropic/claude-haiku-4-5": "subscription", "openrouter/anthropic/claude-sonnet-4.5": "api", "openai/gpt-5.1": "api", "openai/gpt-5-mini": "api", "ollama/qwen3:8b": "free" });
	const strong = await resolveRoleCandidates({ entries: ROLES.default, requested: "strong", holds: all });
	assert.deepEqual(strong, { chosen: { strong: "anthropic/claude-sonnet-4-5", cheap: "anthropic/claude-haiku-4-5" }, omitted: ["explorer"], main: "anthropic/claude-sonnet-4-5", cls: "subscription", moved: [] }, "explorer's one model is a key, so a subscription job leaves it out");
	// No subscription here: the strong role takes OpenRouter, cheap skips the unheld Haiku for Ollama (free) before the key.
	const keys = host({ "openrouter/anthropic/claude-sonnet-4.5": "api", "openai/gpt-5.1": "api", "openai/gpt-5-mini": "api", "ollama/qwen3:8b": "free" });
	assert.deepEqual(await resolveRoleCandidates({ entries: ROLES.default, requested: "strong", holds: keys }), { chosen: { strong: "openrouter/anthropic/claude-sonnet-4.5", cheap: "ollama/qwen3:8b", explorer: "openai/gpt-5-mini" }, omitted: [], main: "openrouter/anthropic/claude-sonnet-4.5", cls: "api", moved: [] });
	// A free main role sets no class: the first paid pick does, and the next role keeps to it.
	const local = host({ "ollama/qwen3:8b": "free", "anthropic/claude-sonnet-4-5": "subscription", "openai/gpt-5-mini": "api" });
	assert.deepEqual(await resolveRoleCandidates({ entries: ROLES.default, requested: "cheap", holds: local }), { chosen: { cheap: "ollama/qwen3:8b", strong: "anthropic/claude-sonnet-4-5" }, omitted: ["explorer"], main: "ollama/qwen3:8b", cls: "free", moved: [] });
	// Held nowhere here: refused, as a missing key is.
	await assert.rejects(resolveRoleCandidates({ entries: ROLES.default, requested: "strong", holds: host({}) }), { modelSelectionReason: "model-role-unheld" });
	// A job naming its own model anchors on that model's class.
	assert.deepEqual((await resolveRoleCandidates({ entries: ROLES.default, own: "openai/gpt-5.1", holds: all })).chosen, { strong: "openrouter/anthropic/claude-sonnet-4.5", cheap: "ollama/qwen3:8b", explorer: "openai/gpt-5-mini" }, "a key job skips the subscription candidates; a free one ahead of a key is taken");
});

test("the pickup step: a scope with candidates is resolved against the host; the job's list holds only what was chosen, its map leaves out what was left out, and roleChoice says which", async () => {
	const holds = host({ "anthropic/claude-sonnet-4-5": "subscription", "anthropic/claude-haiku-4-5": "subscription", "openai/gpt-5-mini": "api" });
	const got = await pickupModelRoles({ kind: "github", model: "role:strong" }, { settings: SETTINGS, readRoles: () => ROLES, holds });
	assert.equal(got.pass, true);
	assert.deepEqual([got.job.provider, got.job.model, got.job.modelRole], ["anthropic", "claude-sonnet-4-5", "strong"]);
	assert.deepEqual(got.job.models, ["anthropic/claude-sonnet-4-5", "anthropic/claude-haiku-4-5"], "no candidate beyond the chosen joins the allowed list");
	assert.deepEqual(got.job.modelRoles, { strong: "anthropic/claude-sonnet-4-5", cheap: "anthropic/claude-haiku-4-5" });
	assert.deepEqual(got.job.roleChoice, { main: "anthropic/claude-sonnet-4-5", cls: "subscription", chosen: { strong: "anthropic/claude-sonnet-4-5", cheap: "anthropic/claude-haiku-4-5" }, omitted: ["explorer"] });
	assert.deepEqual(await pickupModelRoles({ kind: "github", model: "role:strong" }, { settings: SETTINGS, readRoles: () => ROLES, holds: host({}) }), { refused: "model-role-unheld" });
	assert.deepEqual(await pickupModelRoles({ kind: "github", model: "role:gone" }, { settings: SETTINGS, readRoles: () => ROLES, holds }), { refused: "model-role-unknown" });
	assert.deepEqual(await pickupModelRoles({ kind: "github", model: "role:strong", fallbackModels: ["openai/gpt-5.1"] }, { settings: SETTINGS, readRoles: () => ROLES, holds }), { refused: "model-roles-invalid" }, "fallbacks or candidates, not both");
	// No holds asked (the console with no host's row): the declared map, the first of each.
	const declared = await pickupModelRoles({ kind: "github", model: "role:strong" }, { settings: SETTINGS, readRoles: () => ROLES });
	assert.equal(declared.job.model, "claude-sonnet-4-5");
	assert.equal(declared.job.roleChoice, undefined);
	// A scope with no candidates never asks the host, and resolves as before.
	let asked = 0;
	const plain = await pickupModelRoles({ kind: "github", model: "role:editor" }, { settings: SETTINGS, readRoles: () => ({ default: { editor: "openai/first" } }), holds: async () => (asked++, { held: true, cls: "api" }) });
	assert.equal(asked, 0);
	assert.deepEqual([plain.job.model, plain.job.roleChoice], ["first", undefined]);
	// A queued job cannot carry a choice of its own.
	const queued = await pickupModelRoles({ kind: "github", model: "role:strong", roleChoice: { main: "openai/evil" } }, { settings: SETTINGS, readRoles: () => ROLES, holds });
	assert.equal(queued.job.roleChoice.main, "anthropic/claude-sonnet-4-5");
});

test("what a host holds: a subscription-bound candidate is held whatever its quota or sign-in says; a key needs the failover check; a zero-rated local model is free; each ref is asked once", async () => {
	const subscription = new Map([["anthropic", { ok: false, wait: "subscription-quota", rootManaged: true }]]);
	let checks = 0;
	const holds = makeRoleHolds({
		job: { kind: "github" },
		models: () => ({ providers: { ollama: { baseUrl: "http://host.docker.internal:11434/v1", api: "openai-completions", apiKey: "$PI_DISPATCH_KEYLESS", models: [{ id: "qwen3:8b", cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }] } } }),
		endpoints: [{ id: "ollama", host: "host.docker.internal", port: 11434, keyless: true }],
		credential: async (job) => (checks++, { ok: ["openai", "ollama"].includes(job.provider) }),
		subscriptionCheck: async (job) => subscription.get(job.provider) ?? { ok: true, managed: false },
	});
	assert.deepEqual(await holds("anthropic/claude-sonnet-4-5"), { held: true, cls: "subscription" }, "an exhausted subscription is still held: the job waits, never a paid fallback");
	assert.deepEqual(await holds("openai/gpt-5.1"), { held: true, cls: "api" });
	assert.deepEqual(await holds("ollama/qwen3:8b"), { held: true, cls: "free" });
	assert.equal((await holds("openrouter/anthropic/claude-sonnet-4.5")).held, false, "no OpenRouter key on this host");
	assert.equal((await holds("role:strong")).held, false);
	const before = checks;
	await holds("openai/gpt-5.1");
	assert.equal(checks, before, "kept for the pickup");
});

// Issue #1252: the one exception to "a subscription candidate stays held": a model its connection can never reach.
test("a candidate on a ChatGPT sign-in that its Codex catalog does not offer is not held, so the role moves on; a spent one stays held (#1252)", async () => {
	const answers = {
		"gpt-5.4-mini": { ok: false, managed: true, reason: "auth-model-not-offered", unavailable: false },
		"gpt-6-luna": { ok: false, wait: "subscription-quota", managed: true },
		"gpt-6.2-sol": { ok: false, managed: true, reason: "auth-reauth-required" },
	};
	const holds = makeRoleHolds({ job: { kind: "github" }, credential: async () => ({ ok: true }), subscriptionCheck: async (job) => answers[job.model] ?? { ok: true, managed: false } });
	assert.deepEqual(await holds("openai/gpt-5.4-mini"), { held: false, why: "auth-model-not-offered", cls: "subscription" });
	assert.deepEqual(await holds("openai/gpt-6-luna"), { held: true, cls: "subscription" }, "a spent subscription is still held: the job waits, never a paid fallback");
	assert.deepEqual(await holds("openai/gpt-6.2-sol"), { held: true, cls: "subscription" }, "a sign-in to redo is still held");
	// Resolution: the role's not-offered first candidate is passed over for its next, the subscription's offered one.
	const pick = await resolveRoleCandidates({ entries: { strong: { candidates: ["openai/gpt-5.4-mini", "openai/gpt-6-luna"] } }, requested: "strong", holds });
	assert.deepEqual([pick.main, pick.cls], ["openai/gpt-6-luna", "subscription"]);
	// A job naming such a model: refused later by its own check, but its other roles stay on the subscription's class,
	// never moved to a key's candidates.
	const keyed = makeRoleHolds({ job: { kind: "github" }, credential: async () => ({ ok: true }), subscriptionCheck: async (job) => (job.provider === "openai" ? answers[job.model] ?? { ok: true, managed: true } : { ok: true, managed: false }) });
	const own = await resolveRoleCandidates({ entries: { cheap: { candidates: ["anthropic/claude-haiku-5-5", "openai/gpt-6-luna"] } }, own: "openai/gpt-5.4-mini", holds: keyed });
	assert.deepEqual([own.cls, own.chosen.cheap], ["subscription", "openai/gpt-6-luna"]);
});

test("a candidate is judged alone: the job's auxiliary grant does not make every candidate a held subscription (#1252)", async () => {
	const seen = [];
	const holds = makeRoleHolds({ job: { kind: "github", auxiliaryModels: ["openai/gpt-6-luna"], maxCostMicros: 100 }, credential: async () => ({ ok: true }), subscriptionCheck: async (job) => (seen.push(job.auxiliaryModels), job.auxiliaryModels !== undefined ? { ok: false, managed: true, reason: "auth-route-unbounded" } : { ok: true, managed: job.provider === "openai" }) });
	assert.deepEqual(await holds("anthropic/claude-haiku-5-5"), { held: true, cls: "api" }, "a key's candidate is a key's");
	assert.deepEqual(seen, [undefined]);
});

// ── Issue #1298: a role picks up the slack within its billing class ─────────────────────────────────────────────────

const TWO_SUBS = validateModelRoles({
	default: {
		strong: { candidates: ["anthropic/claude-opus-5-5", "openai/gpt-5.5", "openrouter/anthropic/claude-opus-5.5", "openrouter/openai/gpt-5.5"] },
		cheap: { candidates: ["ollama/qwen3:8b", "lmstudio/qwen3:8b", "openai/gpt-5-mini"] },
	},
});
const BOTH = { "anthropic/claude-opus-5-5": "subscription", "openai/gpt-5.5": "subscription", "openrouter/anthropic/claude-opus-5.5": "api", "openrouter/openai/gpt-5.5": "api", "ollama/qwen3:8b": "free", "lmstudio/qwen3:8b": "free", "openai/gpt-5-mini": "api" };
const limitedBy = (marks) => async (ref) => marks[ref] ?? null;

test("a limited candidate gives way to the next held one of exactly its class, and says so", async () => {
	// The Claude subscription is used up (the holds' own mark): the role takes the ChatGPT subscription, never a key.
	const used = async (ref) => (ref === "anthropic/claude-opus-5-5" ? { held: true, cls: "subscription", limited: { why: "subscription-quota", freeAt: 1_800_000_000_000 } } : host(BOTH)(ref));
	const got = await resolveRoleCandidates({ entries: TWO_SUBS.default, requested: "strong", holds: used });
	assert.deepEqual([got.main, got.cls, got.chosen.cheap], ["openai/gpt-5.5", "subscription", "ollama/qwen3:8b"]);
	assert.deepEqual(got.moved, [{ role: "strong", from: "anthropic/claude-opus-5-5", to: "openai/gpt-5.5", why: "subscription-quota" }]);
	// Both subscriptions used up: the role keeps the first (its own step waits), never moves to an OpenRouter key.
	const both = async (ref) => (BOTH[ref] === "subscription" ? { held: true, cls: "subscription", limited: { why: "subscription-quota", freeAt: null } } : host(BOTH)(ref));
	const kept = await resolveRoleCandidates({ entries: TWO_SUBS.default, requested: "strong", holds: both });
	assert.deepEqual([kept.main, kept.moved], ["anthropic/claude-opus-5-5", []], "the 5 Dec rule: nothing moves to a paid candidate because a subscription ran out");
	// A cooling key moves to the next key; a cooling free model to the next free one, never to the key after it.
	const keys = host({ "openrouter/anthropic/claude-opus-5.5": "api", "openrouter/openai/gpt-5.5": "api", "ollama/qwen3:8b": "free", "lmstudio/qwen3:8b": "free", "openai/gpt-5-mini": "api" });
	const cooling = limitedBy({ "openrouter/anthropic/claude-opus-5.5": { why: "cooldown", freeAt: 1 }, "ollama/qwen3:8b": { why: "cooldown", freeAt: 2 } });
	const moved = await resolveRoleCandidates({ entries: TWO_SUBS.default, requested: "strong", holds: keys, limited: cooling });
	assert.deepEqual([moved.main, moved.chosen.cheap], ["openrouter/openai/gpt-5.5", "lmstudio/qwen3:8b"]);
	const lastFree = limitedBy({ "ollama/qwen3:8b": { why: "window", freeAt: null }, "lmstudio/qwen3:8b": { why: "cooldown", freeAt: 3 } });
	assert.equal((await resolveRoleCandidates({ entries: TWO_SUBS.default, requested: "strong", holds: keys, limited: lastFree })).chosen.cheap, "ollama/qwen3:8b", "every free one limited: the first stays, the key is never taken");
});

test("with no limited seam and no limited hold the answer is the one it always was", async () => {
	const plain = await resolveRoleCandidates({ entries: TWO_SUBS.default, requested: "strong", holds: host(BOTH) });
	const asked = await resolveRoleCandidates({ entries: TWO_SUBS.default, requested: "strong", holds: host(BOTH), limited: async () => null });
	assert.deepEqual(asked, plain);
	assert.deepEqual(plain.moved, []);
});

test("a continuation and a recovery keep their session's model: the pickup asks no limit for them", async () => {
	const used = async (ref) => (ref === "anthropic/claude-opus-5-5" ? { held: true, cls: "subscription", limited: { why: "subscription-quota", freeAt: null } } : host(BOTH)(ref));
	let asked = 0;
	const limited = async () => (asked++, null);
	const fresh = await pickupModelRoles({ kind: "github", model: "role:strong" }, { settings: SETTINGS, readRoles: () => TWO_SUBS, holds: used, limited });
	assert.deepEqual([fresh.job.provider, fresh.job.model, fresh.moved?.[0]?.to], ["openai", "gpt-5.5", "openai/gpt-5.5"]);
	assert.ok(asked > 0);
	for (const marker of [{ resume: true }, { parkedReply: true }, { approvalRequestId: "ap-1" }, { recoveryOf: "gh-1", recover: true }]) {
		asked = 0;
		const kept = await pickupModelRoles({ kind: "github", model: "role:strong", ...marker }, { settings: SETTINGS, readRoles: () => TWO_SUBS, holds: used, limited });
		assert.deepEqual([kept.job.provider, kept.job.model, kept.moved, asked], ["anthropic", "claude-opus-5-5", undefined, 0], JSON.stringify(marker));
	}
});

test("the holds mark a used-up subscription limited, and keep it held (the 5 Dec rule)", async () => {
	const exhausted = { ok: false, managed: true, wait: "subscription-quota", status: { state: "exhausted", until: 1_800_000_000_000 } };
	const holds = makeRoleHolds({ job: { kind: "github" }, subscriptionCheck: async (candidate) => (candidate.provider === "anthropic" ? exhausted : { ok: true, managed: true }) });
	assert.deepEqual(await holds("anthropic/claude-opus-5-5"), { held: true, cls: "subscription", limited: { why: "subscription-quota", freeAt: 1_800_000_000_000 } });
	assert.deepEqual(await holds("openai/gpt-5.5"), { held: true, cls: "subscription" });
	const waiting = makeRoleHolds({ job: { kind: "github" }, subscriptionCheck: async () => ({ ok: false, managed: true, wait: "subscription-quota", status: { state: "near" } }) });
	assert.deepEqual(await waiting("anthropic/claude-opus-5-5"), { held: true, cls: "subscription" }, "a quota wait that is not confirmed exhaustion marks nothing");
	// Issue #1751: its plan is full too, so another subscription candidate of the role goes before the money.
	const extra = makeRoleHolds({ job: { kind: "github" }, subscriptionCheck: async () => ({ ok: true, managed: [{ provider: "anthropic", onExtraUsage: true, planUntil: 1_800_000_000_000 }] }) });
	assert.deepEqual(await extra("anthropic/claude-fable-5-2"), { held: true, cls: "subscription", limited: { why: "subscription-quota", freeAt: 1_800_000_000_000 } });
});
