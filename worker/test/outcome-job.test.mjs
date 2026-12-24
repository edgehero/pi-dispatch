import assert from "node:assert/strict";
import { test } from "node:test";
import { outcomesEnabled } from "../src/config.mjs";

let mod;
try { mod = await import("../src/index.mjs"); } catch (error) { if (error?.code !== "ERR_MODULE_NOT_FOUND" || process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw error; }
const skip = mod ? false : "the worker's packages are not installed";
const NOW = Date.UTC(2026, 11, 13, 12);

/** A worker's real pickup, recording everything that costs, with an outcome follower that records what it is told. */
function pickup(over = {}, outcomes = {}) {
	const seen = { ops: [], records: [], reserves: 0 };
	const processor = mod.makeProcessor({
		cancelJob: () => {}, stopContainer: () => {}, now: () => NOW,
		redis: { incr: async () => (seen.reserves++, 1), decr: async () => 0, expire: async () => {}, pexpire: async () => 1, pttl: async () => -1, get: async () => null, set: async () => "OK", del: async () => 1, hget: async () => null, hset: async () => 1, hdel: async () => 1, eval: async () => 1 },
		getSettings: () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, weeklyCap: null, monthlyCap: null, concurrency: 3, softHoldPct: null }),
		recordRun: (r) => seen.records.push(r), timeoutMs: 100_000,
		deps: {
			now: new Date(NOW),
			outcomes: { noteStart: (job) => { seen.ops.push(`start ${job.id}`); return new Promise(() => {}); }, step: async (outcome, opts) => { seen.ops.push([outcome.step, opts.last]); }, ...outcomes },
			checkProviderCredential: () => (seen.ops.push("credential"), { ok: true }), mintToken: async () => (seen.ops.push("mint"), "tok"), isDefaultBranchProtected: async () => true,
			prepareWorkspace: async () => (seen.ops.push("prepare"), { workspaceDir: "/w", jobDir: "/j" }), runContainer: async () => (seen.ops.push("container"), { code: 0, aborted: false, turns: 3 }),
			cleanup: async () => {}, comment: async () => {}, log: () => {}, isJobLive: async () => true, ...over,
		},
	});
	return { seen, pick: (data, job = {}) => processor({ id: "gh-1", name: data.kind, data, attemptsMade: 0, opts: { attempts: 2 }, timestamp: NOW, queueName: "pi-jobs", updateData: async () => {}, moveToDelayed: async () => {}, ...job }, "token", new AbortController().signal) };
}
const fix = { kind: "github", repo: "acme/web", target: { type: "issue", number: 7, title: "T", body: "B", url: "u" }, flow: "fix", trigger: { event: "issues", action: "labeled", deliveryId: "d1", matched: { index: 0, type: "label", label: "pi:fix" } } };

test("#1308 a run's start is marked last before its container, never waited for, and by no job that starts none", { skip }, async () => {
	const p = pickup();
	assert.equal((await p.pick(fix)).outcome, "completed", "the mark's own read may take for ever");
	assert.deepEqual(p.seen.ops, ["credential", "mint", "prepare", "start gh-1", "container"]);
	const refused = pickup({ checkProviderCredential: () => ({ ok: false, reason: "provider-key-missing" }) });
	await refused.pick(fix).catch(() => {});
	assert.equal(refused.seen.ops.some((op) => String(op).startsWith("start")), false);
	const without = pickup({ outcomes: undefined });
	assert.equal((await without.pick(fix)).outcome, "completed", "a worker with no follower");
});

test("#1308 a look is free: no slot, no reserve, no record, no container, and its last attempt says so", { skip }, async () => {
	const p = pickup();
	const look = { kind: "outcome", outcome: { step: "checks-1", subject: { runId: "gh-1" } } };
	const result = await p.pick(look);
	await p.pick(look, { attemptsMade: 1 });
	assert.deepEqual(p.seen, { ops: [["checks-1", false], ["checks-1", true]], records: [], reserves: 0 });
	assert.deepEqual([result.outcome, result.reason, result.budgetReserved], ["policy", null, false]);
	await assert.rejects(pickup({}, { step: async () => { throw new Error("valkey"); } }).pick(look), /valkey/, "one that could not be kept is tried again");
});

test("#1308 PI_OUTCOMES is on unless it is 0, and refuses any other word", () => {
	for (const raw of [undefined, "", "1"]) assert.equal(outcomesEnabled({ PI_OUTCOMES: raw }), true);
	assert.equal(outcomesEnabled({ PI_OUTCOMES: "0" }), false);
	for (const raw of ["false", "off", "2"]) assert.throws(() => outcomesEnabled({ PI_OUTCOMES: raw }), /PI_OUTCOMES/);
});
