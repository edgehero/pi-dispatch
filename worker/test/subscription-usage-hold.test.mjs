import assert from "node:assert/strict";
import { test } from "node:test";
import { makeProcessor } from "../src/index.mjs";
import { FAILED_COMMENT_BY_REASON, SUBSCRIPTION_USAGE_UNREAD } from "../src/comment-tables.mjs";
import { parseDefer, DEFER_FIELDS } from "../src/defer-reasons.mjs";
import { buildRecord } from "../src/run-history.mjs";
import { makeSubscriptionRuntime } from "../src/subscription-runtime.mjs";
import { SUBSCRIPTION_USAGE_HOLD_MAX_MS, SUBSCRIPTION_USAGE_RECHECK_MAX_MS, SUBSCRIPTION_USAGE_RECHECK_MS, passingUsageAnswer, passingUsageError, usageHold, usageRead } from "../src/subscription-usage-wait.mjs";
import { modelSelectionRedis } from "./helpers/model-selection-redis.mjs";

// Issue #1593: a plan whose usage could not be read for a passing reason is waited for before a job starts, at no cost and
// for at most six hours. Through the worker's own processor and the real runtime's `prepare`; every answer is made here.

const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;
const row = { id: "claude-main", connectionId: "claude-main", provider: "anthropic", ownerHost: "h", accountGroup: "g", generation: 2, adapter: "anthropic-claude", state: "connected", active: true };
const fault = (code, extra = {}) => Object.assign(new Error(code), { code, transient: false, ...extra });

/** `usage` is what the reading answers: an object, or a function that may throw; null is a good one. */
function world({ usage = null, admit = null, data = {}, attempts = 0, cancel = false, signal = new AbortController().signal, prepareSnapshot } = {}) {
	const seen = { starts: 0, minted: 0, reserved: 0, moved: [], records: [], said: [], logs: [], cleaned: 0, released: [], redisOps: [] };
	let clock = NOW;
	let answer = usage;
	const status = () => ({ state: "unknown", bindingValid: true });
	const subscriptionRuntime = makeSubscriptionRuntime({
		now: () => clock,
		lookup: () => ({ api: "anthropic-messages", baseUrl: "https://api.anthropic.com" }),
		packageRootFor: () => ({ root: "/x", digest: "d" }),
		auth: {
			check: async (provider) => (provider === "anthropic" ? { ok: true, managed: true, ...row } : { ok: true, managed: false }),
			status: async () => [row],
			prepareSnapshot: prepareSnapshot ?? (async () => ({ ok: true, snapshot: { ...row, env: { ANTHROPIC_OAUTH_TOKEN: "private-access" } } })),
			validateSnapshot: async () => true,
			usage: async () => {
				const given = typeof answer === "function" ? answer() : answer;
				return given ?? { kind: "observation", ...row, payload: {}, observedAt: clock };
			},
		},
		quota: {
			admit: async (_identity, policy) => admit ?? (policy.consumeTrial === false && answer !== null ? { ok: true, reason: "subscription-observation-required", requiresUsage: true, status: status() } : { ok: true, status: status() }),
			read: async () => ({ version: 1, state: "unknown" }), record: async () => ({ ok: true, status: status() }),
			releaseTrial: async (_identity, { attemptId }) => (seen.released.push(attemptId), { ok: true }),
		},
	});
	const redis = modelSelectionRedis();
	if (cancel) redis.store.set("cancel:req:gh-1", "1");
	redis.incr = async () => (seen.reserved++, 1);
	const processor = makeProcessor({
		redis, cancelJob: () => {}, stopContainer: () => {}, now: () => clock, recordRun: (r) => seen.records.push(r),
		getSettings: () => ({ provider: "anthropic", model: "sonnet", maxTurns: 5, dailyCap: 10, concurrency: 3, softHoldPct: null }),
		modelEndpoints: () => [], overlayModels: () => null,
		deps: {
			imagePreflight: async () => ({ ok: true, capabilities: ["exitAuth", "modelPolicy", "subscriptionAuth"] }), now: new Date(clock), mintToken: async () => (seen.minted++, "token"), isDefaultBranchProtected: async () => true,
			prepareWorkspace: async () => ({ workspaceDir: "/w", jobDir: "/j" }), cleanup: async () => { seen.cleaned++; }, comment: async (_job, text) => seen.said.push(text), log: (event, fields) => seen.logs.push([event, fields]),
			runContainer: async () => (seen.starts++, { code: 0, aborted: false }), subscriptionRuntime,
		},
	});
	const job = {
		queueName: "github", id: "gh-1", timestamp: NOW, attemptsMade: attempts, name: "github", opts: { attempts: 2 },
		data: { kind: "github", repo: "org/repo", provider: "anthropic", model: "sonnet", models: ["anthropic/sonnet"], target: { type: "issue", number: 1 }, ...data },
		moveToDelayed: async (until) => seen.moved.push(until), updateData: async (next) => { job.data = next; },
	};
	return { job, seen, at: (ms) => { clock = ms; }, now: () => clock, answers: (next) => { answer = next; }, run: () => processor(job, "lock", signal) };
}

const COUNT = (w) => [w.job.data.subscriptionUsageHeldMs, w.job.data.subscriptionUsageLastMs];

const PASSING = [
	["no reason named", { kind: "unavailable" }],
	["a network that did not answer the credential's renewal", { kind: "unavailable", reason: "auth-network-unavailable" }],
	["the provider did not answer, a 429 or a 5xx", () => { throw fault("auth-usage-unavailable", { transient: true }); }],
	["an answer that could not be read", () => { throw fault("auth-response-invalid", { uncertain: true }); }],
];
for (const [name, usage] of PASSING) test(`a passing fault of the usage read is waited for, with no attempt and nothing taken: ${name}`, async () => {
	const w = world({ usage });
	await assert.rejects(w.run(), { name: "DelayedError" });
	assert.deepEqual(w.seen.moved, [NOW + SUBSCRIPTION_USAGE_RECHECK_MS], "asked again in a minute");
	assert.deepEqual([w.seen.starts, w.seen.reserved, w.seen.records.length, w.seen.said.length], [0, 0, 0, 0], "no container, no slot, no record, no comment");
	assert.deepEqual([w.job.data.subscriptionUsageHeldMs, w.job.data.subscriptionUsageLastMs], [0, NOW]);
	const [, line] = w.seen.logs.find(([event]) => event === "subscription_usage_hold");
	assert.deepEqual([line.connection, line.heldForMs, line.delayMs], ["claude-main", 0, 60_000]);
	// The reading is back: the same attempt starts.
	w.at(NOW + 60_000);
	w.answers(null);
	assert.equal((await w.run()).outcome, "completed");
	assert.equal(w.seen.starts, 1);
	assert.deepEqual(COUNT(w), [undefined, undefined], "and the count ends");
});

const NOT_PASSING = [
	["a refused sign-in", { kind: "unavailable", reason: "auth-reauth-required" }],
	["a renewal nobody can vouch for", { kind: "unavailable", reason: "auth-refresh-uncertain" }],
	["an adapter with no usage read", { kind: "unavailable", reason: "auth-usage-unsupported" }],
	["a changed binding", { kind: "observation", ...row, accountGroup: "another", payload: {}, observedAt: NOW }],
	["a refusal of the request itself (401, 403)", () => { throw fault("auth-usage-unavailable"); }],
	["an error that says nothing of itself", () => { throw new Error("ECONNRESET"); }],
	["a word this build does not know", { kind: "unavailable", reason: "auth-something-new" }],
];
for (const [name, usage] of NOT_PASSING) test(`today's result stays where the fault does not pass: ${name}`, async () => {
	const w = world({ usage });
	await assert.rejects(w.run(), (error) => error.name === "InfraRetry" && error.reason === "container-never-started");
	assert.deepEqual([w.seen.moved.length, w.seen.starts], [0, 0]);
	assert.deepEqual(COUNT(w), [undefined, undefined]);
});

test("the pace slows to five minutes, and after six hours the job ends with its own reason and nothing spent", async () => {
	const w = world({ usage: { kind: "unavailable" } });
	const delays = [];
	let error = null;
	for (let i = 0; i < 200 && error === null; i++) {
		const before = w.seen.moved.length;
		await w.run().catch((e) => { if (e.name !== "DelayedError") error = e; });
		if (w.seen.moved.length === before) break;
		delays.push(w.seen.moved.at(-1) - w.now());
		w.at(w.seen.moved.at(-1));
	}
	assert.equal(w.now() - NOW, SUBSCRIPTION_USAGE_HOLD_MAX_MS, "the last look falls on the end");
	assert.equal(delays[0], SUBSCRIPTION_USAGE_RECHECK_MS);
	assert.equal(Math.max(...delays), SUBSCRIPTION_USAGE_RECHECK_MAX_MS);
	assert.ok(delays.length < 90, `${delays.length} looks in six hours`);
	assert.deepEqual([error?.name, error?.reason, error?.budgetReserved], ["UnrecoverableError", "subscription-usage-unread", false]);
	assert.deepEqual([w.seen.starts, w.seen.reserved, w.seen.records.length], [0, 0, 1]);
	const record = buildRecord(w.seen.records[0]);
	assert.deepEqual([record.outcome, record.reason, record.budgetReserved], ["failed", "subscription-usage-unread", false]);
});

/** Looks until the job ends or `most` looks were made, each `late` ms after the time it was asked for. */
async function look(w, { late = 0, most = 200 } = {}) {
	for (let i = 0; i < most; i++) {
		const error = await w.run().then((result) => assert.fail(JSON.stringify(result)), (e) => e);
		if (error.name !== "DelayedError") return error;
		w.at(w.seen.moved.at(-1) + late);
	}
	return null;
}

test("looks that a busy queue makes late still reach the end", async () => {
	// Five minutes late is ten minutes between two looks, six is eleven: past the most one look adds.
	for (const [minutes, hours] of [[5, 6.2], [6, 6.7], [60, 40]]) {
		const w = world({ usage: { kind: "unavailable" } });
		assert.equal((await look(w, { late: minutes * 60_000 }))?.reason, "subscription-usage-unread", `${minutes} minutes late`);
		assert.ok(w.now() - NOW >= SUBSCRIPTION_USAGE_HOLD_MAX_MS && w.now() - NOW < hours * HOUR, `${minutes} minutes late: ended after ${(w.now() - NOW) / HOUR} hours`);
	}
});

test("a worker that was off for a day does not end the job at its first look", async () => {
	const w = world({ usage: { kind: "unavailable" }, data: { subscriptionUsageHeldMs: 5 * HOUR, subscriptionUsageLastMs: NOW - 24 * HOUR } });
	await assert.rejects(w.run(), { name: "DelayedError" });
	assert.deepEqual([COUNT(w), w.seen.moved], [[5 * HOUR + 10 * 60_000, NOW], [NOW + SUBSCRIPTION_USAGE_RECHECK_MAX_MS]]);
	// The arithmetic alone: half a pair, or no count at all, starts at nothing, and a last look ahead of the clock adds nothing.
	for (const [held, last] of [[undefined, NOW], [HOUR, undefined], ["1", NOW], [-1, NOW], [HOUR, NOW + 0.5]]) assert.equal(usageHold({ held, last, now: NOW }).heldMs, 0, JSON.stringify([held, last]));
	assert.equal(usageHold({ held: HOUR, last: NOW + 10, now: NOW }).heldMs, HOUR);
});

test("only a usage that was read ends the count", async () => {
	const data = { subscriptionUsageHeldMs: 5 * HOUR, subscriptionUsageLastMs: NOW - 60_000 };
	const full = { ok: false, reason: "subscription-quota", until: NOW + HOUR, status: { state: "exhausted", bindingValid: true, until: NOW + HOUR } };
	const read = world({ data, admit: full });
	await assert.rejects(read.run(), { name: "DelayedError" });
	assert.deepEqual(COUNT(read), [undefined, undefined], "a plan that is read, and full");
	// Any other wait or fault in between says nothing of the plan.
	const refused = world({ data, usage: { kind: "unavailable", reason: "auth-reauth-required" } });
	await assert.rejects(refused.run(), { name: "InfraRetry" });
	assert.deepEqual(COUNT(refused), [5 * HOUR, NOW - 60_000]);
	// A write that fails takes nothing from the job: it starts.
	const deaf = world({ data });
	deaf.job.updateData = async () => { throw new Error("no Valkey"); };
	assert.equal((await deaf.run()).outcome, "completed");
	assert.deepEqual([usageRead({ ok: false, wait: "subscription-reserve" }), usageRead({ ok: false, wait: "subscription-owner" }), usageRead({ ok: false, unavailable: true }), usageRead(null)], [true, false, false, false]);
});

test("a recovery waits on past the six hours: its own deadline bounds it, and its checkpoint stays", async () => {
	const w = world({ usage: { kind: "unavailable" }, data: { recoveryOf: "github-gh-1", subscriptionUsageHeldMs: 6 * HOUR - 60_000, subscriptionUsageLastMs: NOW - 60_000 } });
	assert.equal(await look(w, { most: 100 }), null, "never ended");
	assert.ok(w.now() - NOW > 8 * HOUR);
	assert.equal(w.seen.moved.at(-1) - w.seen.moved.at(-2), SUBSCRIPTION_USAGE_RECHECK_MAX_MS);
	assert.deepEqual([w.seen.starts, w.seen.records.length, w.seen.said.length], [0, 0, 0], "no end, so nothing takes its checkpoint");
});

test("the words of the end are true for a job whose earlier try ran in a container", () => {
	const words = FAILED_COMMENT_BY_REASON[SUBSCRIPTION_USAGE_UNREAD];
	assert.doesNotMatch(words, /never run|nothing was spent|before it started/i);
	assert.match(words, /If an earlier try of this job ran, look at what it left/);
});

test("a cancel while the job waits ends it as cancelled, and an attempt that is being stopped is not put back to wait", async () => {
	const asked = world({ usage: { kind: "unavailable" }, cancel: true });
	const result = await asked.run();
	assert.deepEqual([result.outcome, result.reason, result.budgetReserved], ["policy", "operator-cancel", false]);
	assert.deepEqual([asked.seen.moved.length, asked.seen.starts], [0, 0]);
	const stopping = new AbortController();
	const cut = world({ signal: stopping.signal, usage: () => { stopping.abort("operator-cancel"); throw fault("auth-usage-unavailable", { transient: true }); } });
	assert.equal((await cut.run()).reason, "operator-cancel");
	assert.equal(cut.seen.moved.length, 0);
	const shutdown = new AbortController();
	const halted = world({ signal: shutdown.signal, usage: () => { shutdown.abort("shutdown"); throw fault("auth-usage-unavailable", { transient: true }); } });
	await assert.rejects(halted.run(), { name: "InfraRetry", reason: "container-never-started" });
	assert.deepEqual([halted.seen.moved.length, halted.job.data.subscriptionUsageHeldMs], [0, undefined], "a worker that stops says nothing of the provider");
});

test("a stored exhaustion with a reset ahead is waited for as before, without a reading", async () => {
	const w = world({ usage: () => assert.fail("nothing to read"), admit: { ok: false, reason: "subscription-quota", until: NOW + HOUR, status: { state: "exhausted", bindingValid: true, until: NOW + HOUR } } });
	await assert.rejects(w.run(), { name: "DelayedError" });
	assert.deepEqual(COUNT(w), [undefined, undefined], "its own wait, not this one's count");
	assert.equal(w.seen.logs.some(([event]) => event === "subscription_usage_hold"), false);
});

test("a trial the attempt claimed goes back before it waits", async () => {
	const w = world({ usage: { kind: "observation", ...row, payload: {}, observedAt: NOW }, prepareSnapshot: async () => { throw fault("auth-network-unavailable", { transient: true }); } });
	await assert.rejects(w.run(), { name: "DelayedError" });
	assert.equal(w.seen.released.length, 1);
});

test("what passes is a closed list, and only a reading's own unreadable answer is on it", () => {
	const answer = { ok: false, managed: true, unavailable: true, reason: "auth-usage-unavailable", why: "unavailable" };
	assert.equal(passingUsageAnswer(answer), true);
	for (const why of ["subscription-stale-state", "subscription-stale-evidence", "auth-usage-unavailable"]) assert.equal(passingUsageAnswer({ ...answer, why }), true, why);
	for (const why of ["subscription-stale-binding", "auth-binding-changed", "auth-provider-refused", "auth-connection-missing", "auth-store-unavailable", "auth-snapshot-too-short", "unknown", undefined]) assert.equal(passingUsageAnswer({ ...answer, why }), false, String(why));
	assert.equal(passingUsageAnswer({ ...answer, reason: "auth-store-unavailable" }), false);
	assert.equal(passingUsageAnswer({ ok: true, snapshots: [] }), false);
	assert.equal(passingUsageError(fault("auth-response-invalid", { uncertain: true })), false, "a credential's renewal that could not be read is uncertain");
	assert.equal(passingUsageError(fault("auth-response-invalid", { usageOf: "claude-main" })), true);
	assert.equal(passingUsageError(null), false);
});

test("an older console, which does not know the word, still reads the job's record: an unknown reason, and no models", () => {
	// The record as this worker writes it, read by the rules an older reader has: a word outside its table is unknown.
	const values = DEFER_FIELDS.map((field) => ({ why: "subscription-later-word", at: String(NOW), until: String(NOW + 60_000), connection: "claude-main", models: "anthropic/sonnet|subscription-later-word|-" })[field] ?? null);
	const read = parseDefer(values);
	assert.deepEqual([read.known, read.bucket, read.until, read.connection, read.models], [false, "unknown", NOW + 60_000, "claude-main", undefined]);
});
