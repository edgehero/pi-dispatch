import assert from "node:assert/strict";
import { test } from "node:test";

// The worker's chokepoints of the job lifecycle feed (issue #1136, `INT-JOB-LIFECYCLE-FEED`), each through an injected
// feed that records its lines: `deferTo` writes `deferred` after a move that succeeded; the processor's pickup writes
// the first-pickup `admitted` (cron yes, attempt 1 no, a recovery no, a receiver-queued job no) and every attempt's
// `started`; a park writes `parked`. The terminal record's `ended` is pinned in start-wiring.test.mjs, where `recordRun`
// lives. No Valkey: fake clients, fake containers.

// index.mjs imports bullmq; skip below the node floor / without deps, hard-fail in CI (mirrors pause-gate).
let mod;
let deferWrite;
let bullmq;
let importError;
try {
	mod = await import("../src/index.mjs");
	deferWrite = await import("../src/defer-write.mjs");
	bullmq = await import("bullmq");
} catch (error) {
	importError = error;
}
if (!mod && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") {
	throw new Error(`lifecycle feed worker tests are REQUIRED here but bullmq could not import.\n${importError}`);
}
const skip = mod ? false : `bullmq not installed (node ${process.version} < 22.19.0); CI runs these`;

const NOW = Date.UTC(2026, 10, 29, 23, 0);

function recorder() {
	const lines = [];
	return { lines, write: (event, fields) => (lines.push([event, fields]), true) };
}

function fakeRedis() {
	return { incr: async () => 1, decr: async () => 0, expire: async () => {}, get: async () => null };
}

const SETTINGS = () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, weeklyCap: null, monthlyCap: null, concurrency: 3, softHoldPct: null });

/** The processor with a fake container, the feed and a venue, and an optional pause window. */
function harness({ feed, pauseUntil = () => null, runContainer, extraDeps = {} }) {
	return mod.makeProcessor({
		cancelJob: () => {},
		stopContainer: () => {},
		redis: fakeRedis(),
		getSettings: SETTINGS,
		applyConcurrency: () => {},
		pauseUntil,
		now: () => NOW,
		recordRun: () => {},
		timeoutMs: 100000,
		deps: {
			mintToken: async () => "tok",
			isDefaultBranchProtected: async () => true,
			prepareWorkspace: async () => ({ workspaceDir: "/w", jobDir: "/j" }),
			runContainer: runContainer ?? (async () => ({ code: 0, aborted: false, turns: 1 })),
			cleanup: async () => {},
			comment: async () => {},
			log: () => {},
			lifecycleFeed: feed,
			defaultVenue: "local",
			...extraDeps,
		},
	});
}

/** A BullMQ-shaped cron job of the scheduler, at its first pickup unless told otherwise. */
const cronJob = (over = {}) => ({
	id: "repeat:nightly:1764457200000",
	name: "local",
	attemptsMade: 0,
	attemptsStarted: 1,
	data: { kind: "local", folder: "/srv/site", flow: "tidy", task: "t", trigger: { id: "nightly", pattern: "0 23 * * *" } },
	moveToDelayed: async () => {},
	...over,
});

test("a cron job at its first pickup is admitted by the worker, then started on the default venue at attempt 1", { skip }, async () => {
	const feed = recorder();
	await harness({ feed })(cronJob(), "tok", new AbortController().signal);
	const target = { folder: "/srv/site" };
	assert.deepEqual(feed.lines, [
		["admitted", { jobId: "repeat:nightly:1764457200000", kind: "local", trigger: "nightly", target, recoveryOf: null }],
		["started", { jobId: "repeat:nightly:1764457200000", venue: "local", attempt: 1, trigger: "nightly", target, recoveryOf: null }],
	]);
});

test("issue #1357: a run that starts hands its data to the title note once, and never waits for it", { skip }, async () => {
	const feed = recorder();
	const noted = [];
	const job = cronJob();
	job.timestamp = 1_700_000_000_000;
	await harness({ feed, extraDeps: { noteWorkTitle: (data, at) => { noted.push([feed.lines.at(-1)?.[0], data, at]); return new Promise(() => {}); } } })(job, "tok", new AbortController().signal);
	assert.deepEqual(noted, [["started", job.data, 1_700_000_000_000]], "with when the job was queued, which is when its title was read");
});

test("attempt 1, a later pickup and a recovery are not admitted again, and each start names its venue and attempt", { skip }, async () => {
	const feed = recorder();
	await harness({ feed })(cronJob({ attemptsMade: 1, attemptsStarted: 2 }), "tok", new AbortController().signal);
	await harness({ feed })(cronJob({ attemptsStarted: 3 }), "tok", new AbortController().signal);
	await harness({ feed })(cronJob({ id: "repeat:nightly:1764457200000.r1", data: { ...cronJob().data, backend: "podman", recoveryOf: "repeat:nightly:1764457200000" } }), "tok", new AbortController().signal);
	assert.deepEqual(feed.lines.map(([event, f]) => [event, f.venue, f.attempt, f.recoveryOf]), [
		["started", "local", 2, null],
		["started", "local", 1, null],
		["started", "podman", 1, "repeat:nightly:1764457200000"],
	]);
});

test("a forge job the receiver queued under its window is not admitted by the worker; a console re-run of it is", { skip }, async () => {
	const feed = recorder();
	const data = { kind: "github", repo: "acme/web", target: { type: "issue", number: 3 }, flow: "fix", trigger: { deliveryId: "d", sender: { id: 1 }, matched: { index: 0, type: "label" } } };
	const delivered = { id: "gh-d", name: "github", attemptsMade: 0, attemptsStarted: 1, deduplicationId: "acme/web#3:fix", data, moveToDelayed: async () => {} };
	await harness({ feed })(delivered, "tok", new AbortController().signal);
	const rerun = { ...delivered, id: "gh-console-00112233aabbccdd", data: { ...data, trigger: { ...data.trigger, deliveryId: "console-00112233aabbccdd" } } };
	await harness({ feed })(rerun, "tok", new AbortController().signal);
	assert.deepEqual(feed.lines.map(([event, f]) => `${event}:${f.jobId}`), ["started:gh-d", "admitted:gh-console-00112233aabbccdd", "started:gh-console-00112233aabbccdd"]);
	assert.deepEqual(feed.lines[0][1].target, { repo: "github:acme/web", type: "issue", number: 3 });
	assert.equal(feed.lines[0][1].trigger, 0);
});

test("a job deferred at its first pickup is admitted first, then its deferred line names the instant and the reason; it never starts", { skip }, async () => {
	const feed = recorder();
	const until = Date.UTC(2026, 10, 30, 6, 0);
	await assert.rejects(() => harness({ feed, pauseUntil: () => until })(cronJob(), "tok", new AbortController().signal), (err) => err.name === "DelayedError");
	assert.deepEqual(feed.lines, [
		["admitted", { jobId: "repeat:nightly:1764457200000", kind: "local", trigger: "nightly", target: { folder: "/srv/site" }, recoveryOf: null }],
		["deferred", { jobId: "repeat:nightly:1764457200000", until, why: "pause-window", trigger: "nightly", target: { folder: "/srv/site" }, recoveryOf: null }],
	]);
});

test("deferTo writes its deferred line only after a move that succeeded", { skip }, async () => {
	const feed = recorder();
	const { deferTo } = deferWrite.makeDeferTo({ DelayedError: bullmq.DelayedError, now: () => NOW, feed });
	const job = { id: "j1", data: { kind: "github", repo: "acme/web", target: { type: "pull_request", number: 4 }, trigger: { matched: { index: 1 } } }, moveToDelayed: async () => {} };
	await assert.rejects(() => deferTo(job, "tok", NOW + 30_000, "host-budget", { budgetWhy: "memory" }), (err) => err instanceof bullmq.DelayedError);
	assert.deepEqual(feed.lines, [["deferred", { jobId: "j1", until: NOW + 30_000, why: "host-budget", trigger: 1, target: { repo: "github:acme/web", type: "pull_request", number: 4 }, recoveryOf: null }]]);
	const lost = { ...job, moveToDelayed: async () => { throw new Error("Missing lock for job j1. moveToDelayed"); } };
	await assert.rejects(() => deferTo(lost, "tok", NOW + 30_000, "host-budget"), /Missing lock/);
	assert.equal(feed.lines.length, 1, "a move that failed describes no wait");
});

test("a park writes its parked line under the queue job's id, after the started line", { skip }, async () => {
	const feed = recorder();
	const data = { kind: "github", repo: "acme/web", target: { type: "issue", number: 3 }, flow: "ask", resume: true, awaitInput: true, trigger: { deliveryId: "d", sender: { id: 1 }, matched: { index: 5, type: "label" } } };
	const job = { id: "gh-d", name: "github", attemptsMade: 0, attemptsStarted: 1, data, deduplicationId: "acme/web#3:ask", removeDeduplicationKey: async () => true };
	const processor = harness({
		feed,
		runContainer: async () => ({ code: 0, aborted: false, turns: 1, tokens: null, session: { resumed: true, reason: "resumed" }, exitReason: "awaiting-input" }),
		extraDeps: {
			prepareWorkspace: async () => ({ workspaceDir: "/w", jobDir: "/j", session: { key: "abc", hostDir: "/j/session", resume: true, reason: "resumed", bytes: 1 } }),
			imagePreflight: async () => ({ ok: true, piVersion: "0.80.7", capabilities: ["awaitInput"] }),
			sessionsDir: "/srv/pi-sessions",
			promoteSession: () => ({ promoted: true, reason: "promoted", bytes: 1 }),
			parkedLabel: async () => {},
		},
	});
	const result = await processor(job, "tok", new AbortController().signal);
	assert.equal(result.reason, "awaiting-input");
	assert.deepEqual(feed.lines.map(([event]) => event), ["started", "parked"]);
	assert.deepEqual(feed.lines[1][1], { jobId: "gh-d", trigger: 5, target: { repo: "github:acme/web", type: "issue", number: 3 }, recoveryOf: null });
	// A run that ends without parking writes no parked line.
	const plain = recorder();
	await harness({ feed: plain, runContainer: async () => ({ code: 0, aborted: false, turns: 1, tokens: null, session: { resumed: true, reason: "resumed" }, exitReason: null }), extraDeps: { prepareWorkspace: async () => ({ workspaceDir: "/w", jobDir: "/j", session: { key: "abc", hostDir: "/j/session", resume: true, reason: "resumed", bytes: 1 } }), imagePreflight: async () => ({ ok: true, piVersion: "0.80.7", capabilities: ["awaitInput"] }), sessionsDir: "/srv/pi-sessions", promoteSession: () => ({ promoted: true, reason: "promoted", bytes: 1 }), parkedLabel: async () => {} } })(job, "tok", new AbortController().signal);
	assert.deepEqual(plain.lines.map(([event]) => event), ["started"]);
});

test("a lost-lock replay of a settled record tells the wiring its ended line was written, and writes no line of its own", { skip }, async () => {
	const feed = recorder();
	const ended = [];
	const record = { jobId: "repeat:nightly:1764457200000", attempt: 1, outcome: "completed", reason: null, startedAt: new Date(NOW - 60_000).toISOString(), endedAt: new Date(NOW - 1000).toISOString(), recordVersion: 1 };
	const processor = mod.makeProcessor({
		cancelJob: () => {},
		stopContainer: () => {},
		redis: fakeRedis(),
		getSettings: SETTINGS,
		now: () => NOW,
		recordRun: () => assert.fail("a replay writes no record"),
		settledRecord: async () => record,
		timeoutMs: 100000,
		deps: { runContainer: async () => assert.fail("a replay runs no container"), comment: async () => {}, log: () => {}, lifecycleFeed: feed, lifecycleEnded: (job) => ended.push(job.id) },
	});
	const result = await processor(cronJob({ stalledCounter: 1, attemptsStarted: 2, timestamp: NOW - 120_000 }), "tok", new AbortController().signal);
	assert.equal(result.outcome, "completed");
	assert.deepEqual(ended, ["repeat:nightly:1764457200000"]);
	assert.deepEqual(feed.lines, [], "no admitted (a later pickup) and no started (no attempt ran)");
});

test("a processor wired with no feed runs a job as before", { skip }, async () => {
	const result = await harness({ feed: undefined })(cronJob(), "tok", new AbortController().signal);
	assert.equal(result.outcome, "completed");
});
