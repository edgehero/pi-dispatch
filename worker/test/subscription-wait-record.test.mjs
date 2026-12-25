import assert from "node:assert/strict";
import { test } from "node:test";
import { SubscriptionWait } from "../src/subscription-wait.mjs";
import { deferRecordOf, withDeferRecords } from "./helpers/defer-redis.mjs";

// Issue #1298: a subscription wait the processor's pre-spend prepare raises names its connection on the job's wait
// record, so a page can say which sign-in or which account's window holds the job. index.mjs imports bullmq, so these
// skip below the node floor and are required in CI.
let mod;
let importError;
try {
	mod = await import("../src/index.mjs");
} catch (error) {
	importError = error;
}
if (!mod && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error(`subscription-wait-record tests are REQUIRED here but bullmq could not import.\n${importError}`);
const skip = mod ? false : `bullmq not installed (node ${process.version} < 22.19.0); CI runs these`;

const NOW = Date.UTC(2026, 11, 8, 9, 0);

test("each subscription wait from the prepare records its reason and the connection that made it wait", { skip }, async () => {
	for (const [wait, extra, named] of [
		["subscription-auth", {}, true],
		["subscription-quota", { resetAt: NOW + 3_600_000 }, true],
		["subscription-reserve", { resetAt: NOW + 86_400_000 }, true],
		["subscription-owner", {}, false],
		["subscription-usage", {}, true],
	]) {
		const redis = withDeferRecords({ incr: async () => 1, decr: async () => 0, expire: async () => {} });
		const processor = mod.makeProcessor({
			cancelJob: () => {},
			stopContainer: () => {},
			redis,
			getSettings: () => ({ provider: "openai", model: "gpt-5.5", maxTurns: 30, dailyCap: 10, weeklyCap: null, monthlyCap: null, concurrency: 3, softHoldPct: null }),
			now: () => NOW,
			recordRun: () => {},
			timeoutMs: 100000,
			deps: {
				observationPreflight: async () => ({ ok: true }),
				prepareWorkspace: async () => {
					throw new SubscriptionWait({ wait, until: NOW + 60_000, connection: "chatgpt-main", ...extra });
				},
				runContainer: async () => assert.fail("never run"),
				cleanup: async () => {},
				comment: async () => {},
				log: () => {},
			},
		});
		const job = { id: `sub-${wait}`, attemptsMade: 0, name: "local", data: { kind: "local", folder: "/srv/site", flow: "tidy", task: "t", provider: "openai", model: "gpt-5.5" }, moveToDelayed: async () => {}, updateData: async () => {} };
		await assert.rejects(() => processor(job, "tok", new AbortController().signal), (err) => err.name === "DelayedError", wait);
		const record = deferRecordOf(redis, job.id);
		assert.equal(record.why, wait);
		assert.equal(record.until, NOW + 60_000, wait);
		assert.deepEqual(record.models.map((model) => [model.ref, model.blocker]), [["openai/gpt-5.5", wait]], `${wait}: the model it holds`);
		assert.equal(record.connection, named ? "chatgpt-main" : undefined, `${wait}: ${named ? "names" : "does not name"} the connection`);
		if (extra.resetAt) assert.equal(record.resetAt, extra.resetAt, wait);
	}
});

test("a SubscriptionWait keeps the connection it is given, and only a string", () => {
	assert.equal(new SubscriptionWait({ wait: "subscription-auth", until: NOW, connection: "chatgpt-main" }).connection, "chatgpt-main");
	assert.equal(new SubscriptionWait({ wait: "subscription-auth", until: NOW }).connection, null);
	assert.equal(new SubscriptionWait({ wait: "subscription-auth", until: NOW, connection: 7 }).connection, null);
});
