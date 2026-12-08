import assert from "node:assert/strict";
import { test } from "node:test";
import { selectRandomModelJob } from "../src/model-selection.mjs";
import { armModelSelection, readModelSelection, redrawModelSelection } from "../src/model-selection-state.mjs";
import { modelCooldownKey } from "../src/model-cooldowns.mjs";
import { parseScopedLimits, modelDollarRows } from "../src/scoped-limits.mjs";
import { dayKey } from "../src/budget.mjs";
import { modelSelectionRedis } from "./helpers/model-selection-redis.mjs";

// Issue #1298: a random pool picks up the slack. A choice that was never armed (no run could have started on it) moves
// to another candidate of its own billing class when the model it drew became limited after the draw: a cooldown, a full
// dollar window, every endpoint slot taken. Never after arming, never for a recovery, a continuation or a locked model,
// never across class (an API key, a subscription and a zero-rated model are three), and never for anything else.

const NOW = 1_800_000_000_000;
const pool = ["openai/a", "anthropic/b", "openai/c"];
const job = (patch = {}) => ({ provider: "ignored", model: "default", models: [...pool], modelSelection: { strategy: "random", candidates: [...pool] }, maxCostMicros: 100, ...patch });
// `max - 1` keeps a shuffle in authored order, so the first draw is pool[0] and a redraw's order is the others' own.
const select = (redis, options = {}, patch = {}) => selectRandomModelJob(job(patch), { redis, id: "job", now: () => NOW, randomInt: (max) => max - 1, checkCandidate: async () => null, ...options });
const cool = (redis, ref, until = NOW + 600_000) => redis.store.set(modelCooldownKey(ref), JSON.stringify({ kind: "rate-limited", until }));

test("a drawn model that cools down before its run is armed: the choice moves to the next candidate, once, and says so", async () => {
	const redis = modelSelectionRedis();
	const first = await select(redis);
	assert.equal(first.ref, pool[0]);
	const before = await readModelSelection(redis, "job");
	cool(redis, pool[0]);
	const logs = [];
	const next = await select(redis, { log: (event, fields) => logs.push({ event, fields }) });
	assert.equal(next.ref, pool[1]);
	const after = await readModelSelection(redis, "job");
	assert.deepEqual([after.ref, after.previous, after.modelWhy, after.phase, after.revision], [pool[1], pool[0], "random", "selected", before.revision + 1]);
	assert.deepEqual(next.job.modelSelectionInfo, { strategy: "random", candidates: pool, previous: pool[0] });
	assert.deepEqual(logs.find((l) => l.event === "model_redrawn")?.fields, { from: pool[0], to: pool[1], why: "cooldown" });
	// The next pickup keeps the new choice and draws nothing.
	assert.equal((await select(redis, { randomInt: () => assert.fail("no draw for a free choice") })).ref, pool[1]);
});

test("a full dollar window and a busy endpoint move the choice too; a choice whose model is free makes no extra draw", async () => {
	const limits = parseScopedLimits(JSON.stringify({ version: 2, limits: [{ scope: `model:${pool[0]}`, dayUsd: "0.0001" }] }), "limits.json");
	const capped = modelSelectionRedis();
	await select(capped, { limits });
	capped.store.set(dayKey(new Date(NOW), modelDollarRows(limits, [pool[0]])[0].keyPrefix), "1");
	assert.equal((await select(capped, { limits })).ref, pool[1], "window");
	const busy = modelSelectionRedis();
	await select(busy);
	const releases = [];
	assert.equal((await select(busy, { acquireEndpoints: async (candidate) => candidate.model !== "a", releaseEndpoints: async (candidate) => releases.push(candidate.model) })).ref, pool[1], "endpoint");
	assert.deepEqual(releases, ["a"], "the drawn model's partial hold went back");
	const free = modelSelectionRedis();
	await select(free);
	assert.equal((await select(free, { randomInt: () => assert.fail("no draw") })).ref, pool[0]);
});

test("every candidate limited: the job waits, its choice unchanged, and the wait names each model and when it frees up", async () => {
	const redis = modelSelectionRedis();
	await select(redis);
	cool(redis, pool[0], NOW + 600_000);
	cool(redis, pool[1], NOW + 300_000);
	cool(redis, pool[2], NOW + 900_000);
	const waited = await select(redis);
	assert.deepEqual([waited.wait, waited.until, waited.resetAt, waited.strategy], ["model-cooldown", NOW + 60_000, NOW + 300_000, "random"]);
	assert.deepEqual(waited.models, [{ ref: pool[0], blocker: "cooldown", freeAt: NOW + 600_000 }, { ref: pool[1], blocker: "cooldown", freeAt: NOW + 300_000 }, { ref: pool[2], blocker: "cooldown", freeAt: NOW + 900_000 }]);
	assert.equal((await readModelSelection(redis, "job")).ref, pool[0]);
});

test("never after arming, never for a locked model, and never for a reason that is not the drawn model's own limit", async () => {
	// Armed: a run may have started on it, so it stays pinned.
	const armed = modelSelectionRedis();
	const first = await select(armed);
	await armModelSelection(armed, "job", first.selection);
	cool(armed, pool[0]);
	const pinned = await select(armed, { retry: true, attempt: 2, randomInt: () => assert.fail("an armed choice draws nothing") });
	assert.equal(pinned.wait, "model-cooldown");
	assert.equal((await readModelSelection(armed, "job")).ref, pool[0]);
	// A recovery's or a continuation's locked model.
	const locked = modelSelectionRedis();
	await select(locked);
	cool(locked, pool[0]);
	assert.equal((await select(locked, { lockedModel: pool[0], retry: true, randomInt: () => assert.fail("locked") })).wait, "model-cooldown");
	// A refusal that is no limit (a credential gone) and the quota reserve are not the pool's slack to take.
	const refused = modelSelectionRedis();
	await select(refused);
	assert.equal((await select(refused, { checkCandidate: async (candidate) => candidate.model === "a" ? "provider-unconfigured" : null, randomInt: () => assert.fail("no reroll") })).refused, "model-selection-no-candidate");
	const reserve = modelSelectionRedis();
	await select(reserve);
	const held = await select(reserve, { subscriptionCheck: async (candidate) => candidate.model === "a" ? { ok: false, managed: true, wait: "subscription-reserve", until: NOW + 300_000, resetAt: NOW + 86_400_000 } : { ok: true, managed: true, binding: "a".repeat(64) }, randomInt: () => assert.fail("the reserve keeps the draw") });
	assert.equal(held.wait, "subscription-reserve");
	assert.equal((await readModelSelection(reserve, "job")).ref, pool[0]);
});

test("within its billing class only: an API key never moves to a subscription, a subscription moves to another subscription", async () => {
	const mixed = ["openrouter/x", "anthropic/b", "anthropic/d"];
	const BINDING = "c".repeat(64);
	const classOf = (ref) => (ref.startsWith("anthropic/") ? "subscription" : "api");
	const policy = async () => ({ ok: true, managed: true, classes: Object.fromEntries(mixed.map((ref) => [ref, classOf(ref)])), bindings: Object.fromEntries(mixed.map((ref) => [ref, classOf(ref) === "subscription" ? BINDING : null])) });
	const live = async (candidate) => (candidate.provider === "anthropic" ? { ok: true, managed: true, binding: BINDING } : { ok: true, managed: [], binding: null });
	const mixedJob = { models: [...mixed], modelSelection: { strategy: "random", candidates: [...mixed] }, maxCostUsd: "1", maxCostMicros: 1_000_000 };
	const options = { subscriptionPolicyCheck: policy, subscriptionCheck: live };
	// The API key drawn and cooling: both others are subscriptions, so it waits.
	const api = modelSelectionRedis();
	assert.equal((await select(api, options, mixedJob)).ref, mixed[0]);
	cool(api, mixed[0]);
	const waited = await select(api, options, mixedJob);
	assert.equal(waited.wait, "model-cooldown");
	assert.equal((await readModelSelection(api, "job")).ref, mixed[0]);
	// A subscription drawn and cooling: the other subscription takes it, under its own binding.
	const sub = modelSelectionRedis();
	assert.equal((await select(sub, { ...options, randomInt: (max) => (max === 2 ? 0 : max - 1) }, mixedJob)).ref, mixed[1]);
	cool(sub, mixed[1]);
	const moved = await select(sub, options, mixedJob);
	assert.equal(moved.ref, mixed[2]);
	const state = await readModelSelection(sub, "job");
	assert.deepEqual([state.ref, state.billing, state.binding, state.previous], [mixed[2], "subscription", BINDING, mixed[1]]);
});

test("a zero-rated model moves only to another zero-rated one, never to a paid key", async () => {
	const local = ["ollama/l", "openai/a", "lmstudio/m"];
	const zero = (candidate) => (["ollama", "lmstudio"].includes(candidate.provider) ? 0 : candidate.maxCostMicros);
	const patch = { models: [...local], modelSelection: { strategy: "random", candidates: [...local] } };
	const paidOnly = modelSelectionRedis();
	await select(paidOnly, { reservationFor: zero }, patch);
	cool(paidOnly, local[0]);
	cool(paidOnly, local[2]);
	assert.equal((await select(paidOnly, { reservationFor: zero }, patch)).wait, "model-cooldown", "the paid key is never taken for a zero-rated draw");
	const freeToo = modelSelectionRedis();
	await select(freeToo, { reservationFor: zero }, patch);
	cool(freeToo, local[0]);
	assert.equal((await select(freeToo, { reservationFor: zero }, patch)).ref, local[2]);
});

test("the redraw's compare-and-swap: from the exact never-armed state only, within the pool and the class", async () => {
	const redis = modelSelectionRedis();
	const first = await select(redis);
	const state = first.selection;
	assert.equal((await redrawModelSelection(redis, "job", state, { ref: pool[0] })).ok, false, "not to the same model");
	assert.equal((await redrawModelSelection(redis, "job", state, { ref: "openai/zzz" })).ok, false, "not outside the pool");
	assert.equal((await redrawModelSelection(redis, "job", state, { ref: pool[1], billing: "api" })).ok, false, "not across class");
	const moved = await redrawModelSelection(redis, "job", state, { ref: pool[1], now: () => NOW });
	assert.equal(moved.ok, true);
	assert.equal((await redrawModelSelection(redis, "job", state, { ref: pool[2] })).conflict, true, "a stale state loses the swap");
	const armed = (await armModelSelection(redis, "job", moved.state)).state;
	assert.equal((await redrawModelSelection(redis, "job", armed, { ref: pool[2] })).ok, false, "never after arming");
});

test("a zero-rated draw stays free when the job also grants a paid auxiliary model: each candidate is judged alone", async () => {
	const local = ["ollama/l", "openai/a", "lmstudio/m"];
	const freeProviders = new Set(["ollama", "lmstudio"]);
	// The real rule: zero-rated only when every model the candidate job may call is free, as pi composes it.
	const zero = (candidate) => (candidate.models.every((m) => freeProviders.has(m.split("/")[0])) ? 0 : candidate.maxCostMicros);
	const patch = { models: [...local, "openai/mini"], auxiliaryModels: ["openai/mini"], modelSelection: { strategy: "random", candidates: [...local] } };
	const redis = modelSelectionRedis();
	assert.equal((await select(redis, { reservationFor: zero }, patch)).ref, local[0]);
	cool(redis, local[0]);
	cool(redis, local[2]);
	const waited = await select(redis, { reservationFor: zero }, patch);
	assert.equal(waited.wait, "model-cooldown", "never the paid key, whatever the auxiliary grant");
	assert.equal((await readModelSelection(redis, "job")).ref, local[0]);
});

test("a redraw candidate's own used-up subscription never marks the drawn choice reselectable", async () => {
	const subs = ["anthropic/b", "anthropic/d"];
	const BINDING = "c".repeat(64);
	const policy = async () => ({ ok: true, managed: true, classes: { [subs[0]]: "subscription", [subs[1]]: "subscription" }, bindings: { [subs[0]]: BINDING, [subs[1]]: BINDING } });
	const exhausted = { ok: false, managed: true, wait: "subscription-quota", status: { state: "exhausted", until: NOW + 3_600_000 }, until: NOW + 3_600_000 };
	const live = async (candidate) => (candidate.model === "d" ? exhausted : { ok: true, managed: true, binding: BINDING });
	const patch = { models: [...subs], modelSelection: { strategy: "random", candidates: [...subs] } };
	const redis = modelSelectionRedis();
	assert.equal((await select(redis, { subscriptionPolicyCheck: policy, subscriptionCheck: live }, patch)).ref, subs[0]);
	cool(redis, subs[0]);
	const waited = await select(redis, { subscriptionPolicyCheck: policy, subscriptionCheck: live }, patch);
	assert.equal(waited.wait, "model-cooldown");
	const state = await readModelSelection(redis, "job");
	assert.deepEqual([state.ref, state.phase], [subs[0], "selected"], "the other model's exhaustion is not the drawn model's");
});
