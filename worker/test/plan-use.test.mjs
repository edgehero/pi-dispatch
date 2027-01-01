import assert from "node:assert/strict";
import { test } from "node:test";
import { createDefaultAuthAdapters } from "../src/community-auth-adapters.mjs";
import { GOOGLE_PLAN_USE_URL } from "../src/oauth-google-ai-ultra.mjs";
import { PLAN_USE_FRESH_MS, PLAN_USE_KEEP_MS, PLAN_USE_KEY, PLAN_USE_LOOKED_KEY, PLAN_USE_LOOKED_MS, lookAtPlans, makePlanUse, normalizeGoogleUse, parsePlanUse, plansOfRun, readPlanUse } from "../src/plan-use.mjs";
import { fullestLimit, planHasRoom, planUseText, planUseView, planWorthALook } from "../src/plan-use-view.mjs";
import { limitName, makeSubscriptionQuotaStore, normalizeClaudeQuota, statusForModel, subscriptionQuotaKey } from "../src/subscription-quota.mjs";
import { makeSubscriptionRuntime, subscriptionIdentity } from "../src/subscription-runtime.mjs";

const NOW = Date.UTC(2026, 11, 14, 15, 40), MINUTE = 60_000, DAY = 86_400_000;
const GROUP = "12345678-1234-1234-1234-123456789abc";
// The fields and the reset a live account gave the code this read was checked against (OpenClaw #218836).
const GOOGLE = { remainingPercentage: 56, resetTime: "2027-01-01T08:00:00Z", modelUsages: [{ modelId: "gemini-4-neon", usedPercentage: 70 }, { modelId: "gemini-3.5-flash-lite", usedPercentage: 30 }] };
const google = (raw, at = NOW) => normalizeGoogleUse(raw, { observedAt: at });

test("issue #1746: Google's month is what it says is not left, with its own reset and each model's part", () => {
	assert.deepEqual(google(GOOGLE), {
		observedAt: NOW, windows: [{ window: "monthly", scope: "account", name: null, usedPercent: 44, resetAt: Date.UTC(2027, 0, 1, 8), state: "available" }],
		models: [{ id: "gemini-4-neon", usedPercent: 70 }, { id: "gemini-3.5-flash-lite", usedPercent: 30 }],
	});
	assert.equal(google({ remainingPercentage: 98.7, resetTime: GOOGLE.resetTime }).windows[0].usedPercent, 1.3);
	assert.deepEqual(google({ remainingPercentage: 100, resetTime: GOOGLE.resetTime }).models, []);
});
test("issue #1746: a share that is left out is nothing left beside a reset that is to come, and else not known", () => {
	const [month] = google({ resetTime: GOOGLE.resetTime, modelUsages: [{ modelId: "gemini-4-neon" }] }).windows;
	assert.deepEqual([month.usedPercent, month.state], [100, "exhausted"]);
	assert.deepEqual(google({ resetTime: GOOGLE.resetTime, modelUsages: [{ modelId: "gemini-4-neon" }] }).models, [{ id: "gemini-4-neon", usedPercent: 0 }]);
	for (const raw of [{}, { modelUsages: [] }, { resetTime: "soon" }, { resetTime: "2026-12-01T08:00:00Z" }, { resetTime: "2028-01-01T08:00:00Z" }]) assert.deepEqual(google(raw), { observedAt: NOW, windows: [], models: [] }, JSON.stringify(raw));
});
test("issue #1778: the answer of a live account whose month was used up is full until its reset", () => {
	// As it came on 2026-12-30: the zero is sent, and the one model that was used has all of it.
	assert.deepEqual(google({ remainingPercentage: 0, resetTime: "2027-01-01T08:00:00Z", modelUsages: [{ modelId: "gemini-4-neon", usedPercentage: 100 }] }, Date.UTC(2026, 11, 30, 16, 34)), {
		observedAt: Date.UTC(2026, 11, 30, 16, 34), windows: [{ window: "monthly", scope: "account", name: null, usedPercent: 100, resetAt: Date.UTC(2027, 0, 1, 8), state: "exhausted" }], models: [{ id: "gemini-4-neon", usedPercent: 100 }],
	});
});
test("issue #1874: the answer of a live account after one question: nothing of the month is used, and the one model has all of that", () => {
	assert.deepEqual(google({ remainingPercentage: 100, resetTime: "2027-02-01T08:00:00Z", modelUsages: [{ modelId: "gemini-4-neon", usedPercentage: 100 }] }, Date.UTC(2027, 0, 1, 8, 8, 42)), {
		observedAt: Date.UTC(2027, 0, 1, 8, 8, 42), windows: [{ window: "monthly", scope: "account", name: null, usedPercent: 0, resetAt: Date.UTC(2027, 1, 1, 8), state: "available" }], models: [{ id: "gemini-4-neon", usedPercent: 100 }],
	});
});
test("issue #1746: an answer in another shape gives no number, and never 0% or 100%", () => {
	for (const raw of [null, [], "56", 56, { remainingPercentage: "56" }, { remainingPercentage: null, resetTime: GOOGLE.resetTime }, { remainingPercentage: -1 }, { remainingPercentage: 101 }, { remainingPercentage: Number.NaN },
		// A field nobody here knows may hold the number, and one up to 1 may be a fraction of 1.
		...[{ remainingFraction: 0.56 }, { usedPercentage: 12 }, { quota: { remaining: 40 } }, { remainingPercentage: 0.56 }, { remainingPercentage: 1 }].map((raw) => ({ ...raw, resetTime: GOOGLE.resetTime }))]) assert.deepEqual(google(raw).windows, [], JSON.stringify(raw));
	assert.equal(google({ remainingPercentage: 0, resetTime: GOOGLE.resetTime, plan: "ultra" }).windows[0].usedPercent, 100, "nothing left, in so many words");
	const odd = google({ ...GOOGLE, resetTime: 5, modelUsages: [null, { modelId: "someone@example.com", usedPercentage: 3 }, { modelId: "gemini-4-neon", usedPercentage: 400 }, { modelId: "gemini-4-neon", usedPercentage: 4 }] });
	assert.equal(odd.windows[0].resetAt, null); assert.deepEqual(odd.models, [{ id: "gemini-4-neon", usedPercent: 4 }]);
});

test("issue #1746: Google is asked with one free GET and the plan's bearer, and a failure says nothing of either", async () => {
	const seen = [], token = "ya29.private-access-0123456789";
	let answer = () => Response.json(GOOGLE);
	const adapter = createDefaultAuthAdapters({ now: () => NOW, fetch: async (url, options) => { seen.push([String(url), options]); return answer(); } })["google-ai-ultra"];
	assert.deepEqual(await adapter.usage({ access: token }), GOOGLE);
	assert.equal(seen[0][0], GOOGLE_PLAN_USE_URL); assert.equal(seen[0][1].method, undefined); assert.equal(seen[0][1].redirect, "error");
	assert.deepEqual(seen[0][1].headers, { Authorization: `Bearer ${token}`, Accept: "application/json" });
	for (const [what, reply, transient] of [["no answer", () => { throw new TypeError(`fetch failed ${token}`); }, true], ["429", () => new Response("{}", { status: 429 }), true], ["503", () => new Response("{}", { status: 503 }), true], ["403", () => new Response(`{"error":"${token}"}`, { status: 403 }), false], ["no JSON", () => new Response(`<p>${token}`), false]]) {
		answer = reply;
		await assert.rejects(adapter.usage({ access: token }), (error) => { assert.equal(error.code, "auth-usage-unavailable", what); assert.equal(error.transient === true, transient, what); assert.doesNotMatch(`${error.message}${error.stack}`, /ya29/, what); return true; });
	}
});

test("issue #1746: a Claude limit for some models keeps the name Anthropic gives it, and its id does not move", () => {
	const reset = new Date(NOW + 3 * DAY).toISOString();
	const raw = { five_hour: { utilization: 38, resets_at: reset }, seven_day: { utilization: 61, resets_at: reset }, seven_day_opus: { utilization: 84, resets_at: reset }, iguana_necktie: { utilization: 4, resets_at: reset }, limits: [
		{ kind: "weekly_scoped", group: "weekly", percent: 12, resets_at: reset, scope: { model: { id: null, display_name: "Fable" }, surface: null } },
		{ kind: "weekly_scoped", group: "weekly", percent: 5, resets_at: reset, scope: { model: null, surface: "A limit nobody here knows, of a very long name" } },
	] };
	const rows = normalizeClaudeQuota(raw, { observedAt: NOW }).windows;
	assert.deepEqual(rows.map((row) => [row.scope, row.name, row.usedPercent]), [["account", undefined, 38], ["account", undefined, 61], ["scoped", "Fable", 12], ["scoped", undefined, 5], ["scoped", "Opus", 84], ["scoped", "Iguana necktie", 4]]);
	// The ids are what `statusForModel` tells a family by, so the name is beside them and never in them.
	assert.match(rows[2].id, /^seven-day:[a-f0-9]{64}$/);
	assert.equal(statusForModel({ bucket: "anthropic:subscription", windows: rows }, "anthropic/claude-opus-5-5").windows.some((row) => row.name === "Fable"), false);
});
test("issue #1746: a limit's name is words alone, at most 40 characters, with nothing that nobody sees", () => {
	assert.equal(limitName("Fa\u200bble \u202e models"), "Fable models"); assert.equal(limitName("x".repeat(60)).length, 40);
	for (const no of ["someone@example.com", "<b>Opus</b>", "", "  ", "\u3164", 5, null, "a: b", "x".repeat(1001)]) assert.equal(limitName(no), null, String(no).slice(0, 20));
});

function world({ provider = "google-ai-ultra", id = "google", answer = async () => GOOGLE, host = "mini1", runs = [] } = {}) {
	const store = new Map(), ttl = new Map(), ends = new Map(), clock = { at: NOW }, calls = [], asked = [], logged = [];
	const fields = new Map();
	const redis = {
		async hget(_key, host) { return fields.get(host) ?? null; }, async hgetall() { return Object.fromEntries(fields); }, async hset(_key, host, value) { fields.set(host, value); }, async hdel(_key, host) { fields.delete(host); }, async pexpire(key, ms) { ttl.set(key, ms); },
		async get(key) { return ends.has(key) && ends.get(key) < clock.at ? null : store.get(key) ?? null; }, async set(key, value, _px, ms) { store.set(key, value); ttl.set(key, ms); ends.set(key, clock.at + ms); },
		async eval(_script, _count, key, before, after) { if ((store.get(key) ?? "") !== before) return 0; store.set(key, after); return 1; },
	};
	const row = { id, connectionId: id, provider, active: true, ownerHost: host, state: "connected", adapter: provider, accountGroup: GROUP, generation: 1, name: "somebody's own name" };
	const quota = makeSubscriptionQuotaStore({ redis, now: () => clock.at });
	const auth = { status: async () => [{ ...row }], check: async () => ({ ok: true, managed: true, ...row }), async usage(_id, options) { calls.push(clock.at); asked.push(options.renew); if (row.ended && options.renew === false) return { kind: "unavailable", reason: "auth-snapshot-too-short" }; return { kind: "observation", observedAt: clock.at, ...row, payload: await answer(clock.at) }; } };
	const runtime = makeSubscriptionRuntime({ auth, quota, now: () => clock.at, lookup: () => null });
	const use = makePlanUse({ redis, host, runtime, runsSince: (since) => runs.filter((run) => Date.parse(run.endedAt) >= since), now: () => clock.at, log: (event, facts) => logged.push([event, facts]) });
	return { store, fields, ttl, clock, calls, asked, logged, redis, row, quota, auth, runtime, use, again: () => makePlanUse({ redis, host, runtime, now: () => clock.at }), entry: async () => (await readPlanUse(redis, { now: () => clock.at }))[host]?.[id], look: () => lookAtPlans(redis, clock.at) };
}

test("issue #1746: a plan is read while somebody looks, at most once in 5 minutes, also after the worker started again", async () => {
	const w = world();
	await w.use.tick(); assert.equal(w.calls.length, 0, "nobody looks"); assert.equal((await w.entry()).reading, null);
	await w.look(); assert.equal(w.ttl.get(PLAN_USE_LOOKED_KEY), PLAN_USE_LOOKED_MS);
	await Promise.all([w.use.tick(), w.use.tick()]); assert.equal(w.calls.length, 1);
	assert.equal((await w.entry()).reading.windows[0].usedPercent, 44); assert.equal(w.ttl.get(PLAN_USE_KEY), PLAN_USE_KEEP_MS);
	for (const later of [15_000, 4 * MINUTE, PLAN_USE_FRESH_MS]) { w.clock.at = NOW + later; await w.look(); await w.use.tick(); await w.again().tick(); }
	assert.equal(w.calls.length, 1);
	w.clock.at = NOW + PLAN_USE_FRESH_MS + 1; await w.look(); await w.again().tick(); assert.equal(w.calls.length, 2);
	// The look has ended by then, as Valkey ends it.
	w.clock.at += PLAN_USE_FRESH_MS + PLAN_USE_LOOKED_MS + 1; await w.again().tick(); assert.equal(w.calls.length, 2);
});
test("issue #1746: a clock that is off holds no read back: a console's of minutes ago, and this machine's own that was ahead", async () => {
	const w = world(); await lookAtPlans(w.redis, NOW - 10 * MINUTE); await w.use.tick(); assert.equal(w.calls.length, 1);
	const ahead = world(); ahead.clock.at = NOW + DAY; await ahead.look(); await ahead.use.tick(); ahead.clock.at = NOW; await ahead.look(); await ahead.use.tick();
	assert.equal(ahead.calls.length, 2); assert.equal((await ahead.entry()).reading.observedAt, NOW); await ahead.use.tick(); assert.equal(ahead.calls.length, 2);
});
test("issue #1746: a page that is opened renews no sign-in: with a token that ended it asks nothing, and says of no failure", async () => {
	const w = world(); await w.look(); await w.use.tick(); w.row.ended = true; w.clock.at += 10 * MINUTE; await w.look(); await w.use.tick();
	const row = await w.entry(); assert.deepEqual([w.asked, row.reading.observedAt, row.failedAt, w.logged], [[false, false], NOW, null, []]);
	await w.use.read("google"); assert.deepEqual([w.asked.at(-1), (await w.entry()).reading.observedAt], [true, w.clock.at], "a person's press may");
});
test("issue #1746: a limit that the newest answer leaves out keeps the time it was read itself", async () => {
	const reset = new Date(NOW + 3 * DAY).toISOString(), raw = { five_hour: { utilization: 30, resets_at: reset }, seven_day: { utilization: 50, resets_at: reset }, seven_day_opus: { utilization: 84, resets_at: reset }, extra_usage: { is_enabled: false } };
	const w = world({ provider: "anthropic", id: "claude", answer: async () => raw }); await w.look(); await w.use.tick();
	assert.equal((await w.entry()).reading.windows.some((row) => "at" in row), false);
	delete raw.seven_day_opus; w.clock.at = NOW + 120 * MINUTE; await w.look(); await w.use.tick();
	const entry = await w.entry(); assert.deepEqual(entry.reading.windows.map((row) => [row.name, row.at]), [[null, undefined], [null, undefined], ["Opus", NOW]]);
	const view = planUseView({ provider: "anthropic", state: "connected", use: entry }, w.clock.at);
	assert.deepEqual(view.limits.map((row) => [row.level, row.readAt]), [["ok", null], ["ok", null], ["old", NOW]]);
	assert.deepEqual([planHasRoom(view), planWorthALook(view), planUseText(view, w.clock.at, { company: "Anthropic" }).lines[2]], [false, null, "Week, Opus only: 84%, read 15:40"]);
	// It is the fullest and still not what names the plan, and it is over with its reset, or a limit that is never named again would stand there for good.
	assert.deepEqual([fullestLimit(view).usedPercent, fullestLimit({ limits: [view.limits[2]] }).usedPercent], [50, 84]);
	const after = planUseView({ provider: "anthropic", state: "connected", use: { ...entry, reading: { ...entry.reading, observedAt: NOW + 4 * DAY, windows: entry.reading.windows.map((row) => row.at === undefined ? { ...row, resetAt: NOW + 6 * DAY } : row) } } }, NOW + 4 * DAY);
	assert.deepEqual([after.limits.length, planHasRoom(after)], [2, true]);
});
test("issue #1746: a read that fails keeps the last number and is not tried again before 5 minutes", async () => {
	let fails = false;
	const w = world({ answer: async () => { if (fails) throw new Error("private-token"); return GOOGLE; } });
	await w.look(); await w.use.tick();
	fails = true; w.clock.at = NOW + 6 * MINUTE; await w.look(); await w.use.tick();
	let row = await w.entry(); assert.deepEqual([row.reading.observedAt, row.failedAt], [NOW, w.clock.at]); assert.deepEqual(w.logged, [["plan_use_unread", { connection: "google" }]]);
	w.clock.at += MINUTE; await w.look(); await w.use.tick(); assert.equal(w.calls.length, 2);
	fails = false; w.clock.at = NOW + 12 * MINUTE; await w.look(); await w.use.tick(); row = await w.entry(); assert.deepEqual([row.reading.observedAt, row.failedAt], [w.clock.at, null]);
	assert.doesNotMatch([...w.store.values(), ...w.fields.values()].join(), /private-token|somebody|12345678-1234/);
});
test("issue #1746: Google's number holds no job: it is in no quota evidence, full or misread", async () => {
	const w = world({ answer: async () => ({ resetTime: GOOGLE.resetTime }) });
	const job = { provider: "google-ai-ultra", model: "gemini-4-neon" };
	await w.look(); await w.use.tick(); assert.equal((await w.entry()).reading.windows[0].usedPercent, 100);
	assert.equal(w.store.has(subscriptionQuotaKey(subscriptionIdentity(w.row))), false);
	assert.equal((await w.quota.read(subscriptionIdentity(w.row))).state, "unknown");
	const admitted = await w.quota.admit(subscriptionIdentity(w.row), { modelRef: `${job.provider}/${job.model}`, attemptId: "one" });
	assert.equal(admitted.ok, true); assert.equal((await w.entry()).full, null, "full is a refusal, never a number");
});
test("issue #1746: a read a person asks for is answered as before, and stored", async () => {
	const w = world();
	const out = await w.use.read("google"); assert.equal(out.kind, "observation"); assert.equal(out.quota.windows[0].usedPercent, 44); assert.equal((await w.entry()).reading.observedAt, NOW);
	const empty = world({ answer: async () => ({}) }); assert.deepEqual((await empty.use.read("google")).quota.windows, []); assert.deepEqual((await empty.entry()).reading, { observedAt: NOW, windows: [], models: [] });
	const broken = world({ answer: async () => { throw Object.assign(new Error("x"), { code: "auth-usage-unavailable" }); } }); await assert.rejects(broken.use.read("google"), { code: "auth-usage-unavailable" }); assert.equal((await broken.entry()).failedAt, NOW);
});
test("issue #1746: Claude's number is the one admission judged, and an unnamed limit of an older worker stays unnamed", async () => {
	const reset = new Date(NOW + DAY).toISOString(), raw = { five_hour: { utilization: 38, resets_at: reset }, seven_day: { utilization: 61, resets_at: reset }, seven_day_opus: { utilization: 84, resets_at: reset }, extra_usage: { is_enabled: false } };
	const w = world({ provider: "anthropic", id: "claude", answer: async () => raw });
	await w.look(); await w.use.tick();
	assert.deepEqual((await w.entry()).reading.windows.map((row) => [row.name, row.usedPercent]), [[null, 38], [null, 61], ["Opus", 84]]);
	assert.equal((await w.quota.read(subscriptionIdentity(w.row))).windows[2].name, "Opus");
	// Read by the way of a job, which nobody asked for here: the next round takes it over.
	w.clock.at = NOW + 2 * MINUTE; raw.five_hour.utilization = 40; await w.runtime.usage("claude"); await w.use.tick(); assert.deepEqual([(await w.entry()).reading.observedAt, (await w.entry()).reading.windows[0].usedPercent], [w.clock.at, 40]);
	const key = subscriptionQuotaKey(subscriptionIdentity(w.row)), stored = JSON.parse(w.store.get(key)); for (const row of stored.windows) delete row.name; w.store.set(key, JSON.stringify(stored));
	await w.use.tick(); assert.equal((await w.entry()).reading.windows[2].name, null);
});
test("issue #1746: ChatGPT has no number, and since when, until when and when it was last full", async () => {
	const w = world({ provider: "openai", id: "chatgpt" });
	await w.look(); await w.use.tick(); assert.equal(w.calls.length, 0, "nothing to ask OpenAI"); assert.equal((await w.entry()).reading, null);
	const refuse = (resetAt) => w.quota.record(subscriptionIdentity(w.row), { version: 1, source: "provider-error", observedAt: w.clock.at, complete: false, code: "usage_limit_reached", windows: [{ id: "provider-error", window: "other", scope: "account", usedPercent: null, resetAt, state: "exhausted" }], extraUsage: {} });
	const until = NOW + 2 * 60 * MINUTE; await refuse(until); await w.use.tick();
	assert.deepEqual((await w.entry()).full, { from: NOW, until, to: null }); assert.equal((await w.entry()).reading, null, "a refusal is no percent");
	w.clock.at = NOW + 5 * 60 * MINUTE; await w.use.tick(); assert.deepEqual((await w.entry()).full, { from: NOW, until, to: until });
	w.clock.at = NOW + 9 * 60 * MINUTE; await refuse(null); await w.use.tick(); assert.deepEqual((await w.entry()).full, { from: w.clock.at, until: null, to: null });
});
test("issue #1746: another account, another provider or a login that is gone leaves nothing of the old plan", async () => {
	const w = world(); await w.look(); await w.use.tick();
	w.row.accountGroup = "87654321-4321-4321-4321-cba987654321"; w.clock.at += 2 * MINUTE; await w.use.tick(); assert.deepEqual(await w.entry().then(({ reading, askedAt }) => [reading, askedAt]), [null, null]);
	w.row.ownerHost = "mini2"; await w.use.tick(); assert.equal(await w.entry(), undefined); assert.equal(w.fields.size, 0);
});
test("issue #1746: a login that is signed out is not asked, and keeps its last number", async () => {
	const w = world(); await w.look(); await w.use.tick(); w.row.state = "reauth-required"; w.clock.at += 10 * MINUTE; await w.look(); await w.use.tick();
	assert.equal(w.calls.length, 1); assert.equal((await w.entry()).reading.observedAt, NOW);
});
test("issue #1746: what is stored is read field by field, and a damaged key is not known", async () => {
	for (const raw of ["{", "[]", '{"version":2,"at":5,"logins":{}}', '{"version":1,"logins":{}}', "x".repeat(300_000)]) assert.equal(parsePlanUse(raw), null);
	const row = { provider: "anthropic", reading: { observedAt: NOW, windows: [{ window: "seven-day", scope: "scoped", name: "<script>", usedPercent: 3, resetAt: "x" }, { window: "week", scope: "account", usedPercent: 3 }], models: [{ id: "a b", usedPercent: 1 }] }, token: "secret", full: { from: "x" } };
	assert.deepEqual(parsePlanUse(JSON.stringify({ version: 1, at: NOW, logins: { claude: row, "a/b": row, other: 5 } })), { claude: { provider: "anthropic", of: null, reading: { observedAt: NOW, windows: [{ window: "seven-day", scope: "scoped", name: null, usedPercent: 3, resetAt: null, state: "available" }], models: [] }, askedAt: null, failedAt: null, full: null, runs7d: null, runsToday: null, workedAt: null } });
	const w = world(); w.fields.set("mini1", "{"); w.fields.set("bad host", '{"version":1,"at":5,"logins":{}}'); assert.deepEqual(await readPlanUse(w.redis, { now: () => NOW }), {});
	await w.use.tick(); assert.notEqual(await w.entry(), undefined, "its machine writes it again");
	assert.deepEqual(Object.keys(await readPlanUse(w.redis, { now: () => NOW + PLAN_USE_KEEP_MS })), ["mini1"], "a machine that is off"); assert.deepEqual(await readPlanUse(w.redis, { now: () => NOW + PLAN_USE_KEEP_MS + 1 }), {});
});
const run = (jobId, ago, over = {}) => ({ jobId, endedAt: new Date(NOW - ago).toISOString(), outcome: "completed", provider: "openai", model: "gpt-6.2-sol", logins: [{ provider: "openai", id: "chatgpt", why: "default" }], usage: { models: [{ provider: "openai", model: "gpt-6.2-sol", calls: 3 }] }, ...over });
test("issue #1746: what pi-dispatch did on a plan is its runs of 7 days and the last that worked", async () => {
	const w = world({ provider: "openai", id: "chatgpt", runs: [run("a", 2 * MINUTE, { outcome: "error" }), run("b", 10 * MINUTE), run("c", 2 * DAY), run("d", 8 * DAY), run("e", MINUTE, { logins: [{ provider: "openai", id: "another", why: "default" }] })] });
	w.use.ran(run("early", 0)); await w.use.tick();
	const said = async () => { const { runs7d, runsToday, workedAt } = await w.entry(); return [runs7d, runsToday, workedAt]; };
	assert.deepEqual(await said(), [3, 2, NOW - 10 * MINUTE]);
	// Tried again: one job is one run, and now it worked.
	w.clock.at = NOW + MINUTE; w.use.ran(run("a", -MINUTE)); await w.use.tick(); assert.deepEqual(await said(), [3, 2, NOW + MINUTE]);
	w.clock.at = NOW + 9 * DAY; await w.use.tick(); assert.deepEqual(await said(), [0, 0, NOW + MINUTE], "when it last worked stays");
});
test("issue #1746: a run was on a plan when the plan's provider answered it, and its credit did not pay", () => {
	const at = [{ provider: "openai", id: "chatgpt" }];
	assert.deepEqual(plansOfRun(run("a", 0)), at); assert.deepEqual(plansOfRun(run("a", 0, { usage: undefined, tokens: { calls: 2 } })), at);
	for (const over of [{ usage: { models: [] } }, { usage: { models: [{ provider: "openai", calls: 0 }] } }, { usage: { models: [{ provider: "openrouter", calls: 2 }] } }, { planCredit: { login: "chatgpt" } }, { logins: undefined }, { logins: "x" }]) assert.deepEqual(plansOfRun(run("a", 0, over)), [], JSON.stringify(over));
	assert.deepEqual(plansOfRun(null), []);
});

test("issue #1746: a limit whose number the provider left out is kept without one, and a refusal that names no limit is none", () => {
	const row = (more) => ({ window: "seven-day", scope: "account", name: null, resetAt: null, ...more });
	const kept = parsePlanUse(JSON.stringify({ version: 1, at: NOW, logins: { a: { provider: "anthropic", reading: { observedAt: NOW, windows: [row({ usedPercent: null, state: "unknown" }), row({ usedPercent: null, state: "exhausted" }), row({ usedPercent: 5, state: "exhausted" }), row({ usedPercent: "5" }), row({ usedPercent: -1 })] } } } }));
	assert.deepEqual(kept.a.reading.windows.map((limit) => [limit.usedPercent, limit.state]), [[null, "unknown"], [null, "exhausted"], [5, "available"]]);
});
