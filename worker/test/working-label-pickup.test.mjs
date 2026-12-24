import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// Issue #1508: the working marker as the pickup (makeProcessor, index.mjs) hands it its two readers, `workingAborted` and
// `workingShuttingDown`. A stopping worker's job returns without waiting for the marker's removal, so the shutdown's bound
// stays the record's, and a job stopped before its container puts no marker on. index.mjs imports bullmq: skip below the
// node floor or without deps, and hard-fail where CI requires the worker tests (host-budget-gate.test.mjs's posture).
let mod;
let importError;
try {
	mod = await import("../src/index.mjs");
} catch (error) {
	importError = error;
}
if (!mod && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") {
	throw new Error(`the working marker's pickup tests are REQUIRED here but bullmq could not import.\n${importError}`);
}
const skip = mod ? false : `bullmq not installed (node ${process.version} < 22.19.0); CI runs these`;

const SETTINGS = () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, weeklyCap: null, monthlyCap: null, concurrency: 3, softHoldPct: null });

function fakeRedis() {
	const redis = { incrCalls: 0 };
	redis.incr = async () => (redis.incrCalls++, 1);
	redis.decr = async () => 0;
	redis.expire = async () => {};
	return redis;
}

function issueJob(id) {
	const data = { kind: "github", repo: "acme/web", target: { type: "issue", number: 12 }, flow: "fix", trigger: { deliveryId: id, sender: { id: 1 } } };
	const job = { id, attemptsMade: 0, stalledCounter: 0, name: "github", queueName: "pi-jobs", data, moveToDelayed: async () => {}, getState: async () => "active" };
	job.updateData = async (d) => (job.data = d);
	return job;
}

function processorOf({ shuttingDown = () => false, workingLabel, beforeContainer = () => {} }) {
	let ac = null;
	const records = [];
	const processor = mod.makeProcessor({
		cancelJob: () => true,
		stopContainer: () => {},
		redis: fakeRedis(),
		getSettings: SETTINGS,
		abortGraceMs: 60_000,
		now: () => Date.UTC(2026, 9, 6, 12, 0),
		recordRun: (r) => records.push(r),
		timeoutMs: 100_000,
		shuttingDown,
		deps: {
			mintToken: async () => "tok",
			isDefaultBranchProtected: async () => true,
			prepareWorkspace: async () => (beforeContainer(ac), { workspaceDir: "/w", jobDir: "/j" }),
			runContainer: async () => ({ code: 0, aborted: false, turns: 1, tokens: null }),
			cleanup: async () => {},
			comment: async () => {},
			workingLabel,
		},
	});
	return { records, run: (job) => processor(job, "tok", (ac = new AbortController()).signal) };
}

test("a stopping worker's job returns without waiting for the marker's removal, which is still sent", { skip }, async () => {
	let stopping = false;
	const asked = [];
	const h = processorOf({
		shuttingDown: () => stopping,
		// The add lands; the removal never answers, as a forge would not while the worker exits.
		workingLabel: (_job, on) => (asked.push(on), on ? ((stopping = true), Promise.resolve(true)) : new Promise(() => {})),
	});
	const started = Date.now();
	await h.run(issueJob("w-stop"));
	assert.ok(Date.now() - started < 5_000, "the run's end does not wait for the removal (its bound is 15 s)");
	assert.deepEqual(asked, [true, false]);
	assert.equal(h.records.length, 1, "the run is recorded");
});

test("a job stopped before its container puts no marker on, and a running worker waits for the removal", { skip }, async () => {
	const asked = [];
	const aborted = processorOf({ workingLabel: async (_job, on) => (asked.push(on), on), beforeContainer: (ac) => ac.abort("operator-cancel") });
	await aborted.run(issueJob("w-cancel")).catch(() => {});
	assert.equal(asked.includes(true), false, "no add for a job already stopped");
	// Not stopping: the removal is waited for, so it has landed when the run returns.
	const landed = [];
	const waits = processorOf({ workingLabel: (_job, on) => (on ? Promise.resolve(true) : new Promise((resolve) => setTimeout(() => (landed.push("off"), resolve(false)), 50))) });
	await waits.run(issueJob("w-wait"));
	assert.deepEqual(landed, ["off"]);
});

test("both pickup paths hand the processor the stop readers: a run gets both, an answer the shutdown's", { skip }, () => {
	const src = readFileSync(new URL("../src/index.mjs", import.meta.url), "utf8");
	assert.match(src, /workingAborted: \(\) => signal\.aborted === true,\n\t+workingShuttingDown: \(\) => shuttingDownNow\(\),/);
	const answerAt = src.indexOf("const answerOnly = async (job, token, said, step = runJob) => {");
	const answerEnd = src.indexOf(": recordBeforePickup(job, result);", answerAt);
	assert.ok(answerAt > 0 && src.slice(answerAt, answerEnd).includes("workingShuttingDown: () => {"), "the answer-only path passes it too");
});

test("an answer through the pickup's answer-only path: a stopping worker returns without waiting for the removal, a running one waits", { skip }, async () => {
	// A console answer (`questionAnswer`, no continuation) starts no container. With no question runtime wired it ends as a
	// refusal, which still asks, at its end, whether a marker kept for another job can come off (`ran: false`).
	const answer = (id) => {
		const job = issueJob(id);
		job.data = { ...job.data, questionAnswer: { questionId: "q", generation: 1, decision: "approve" } };
		return job;
	};
	let stopping = true;
	const asked = [];
	const h = processorOf({ shuttingDown: () => stopping, workingLabel: (_job, on, opts) => (asked.push([on, opts?.ran]), new Promise(() => {})) });
	const started = Date.now();
	const result = await h.run(answer("a-stop"));
	assert.equal(result.outcome, "policy");
	assert.ok(Date.now() - started < 5_000, "the answer path hands the shutdown reader");
	assert.deepEqual(asked, [[false, false]]);
	stopping = false;
	const landed = [];
	const waits = processorOf({ shuttingDown: () => stopping, workingLabel: () => new Promise((resolve) => setTimeout(() => (landed.push("off"), resolve(false)), 50)) });
	await waits.run(answer("a-wait"));
	assert.deepEqual(landed, ["off"], "not stopping: the answer's end waits for the removal");
});
