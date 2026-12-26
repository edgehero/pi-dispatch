import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { pauseUntilMs } from "../src/pause-windows.mjs";

// index.mjs imports bullmq; skip below the node floor / without deps, hard-fail in CI (mirrors settings-pickup).
let mod;
let importError;
try {
	mod = await import("../src/index.mjs");
} catch (error) {
	importError = error;
}
if (!mod && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") {
	throw new Error(`pause-gate tests are REQUIRED here but bullmq could not import.\n${importError}`);
}
const skip = mod ? false : `bullmq not installed (node ${process.version} < 22.19.0); CI runs these`;

// A redis whose incr spies reserveBudget: incrCalls MUST stay 0 on the defer path (no budget slot burned).
function fakeRedis() {
	const redis = { incrCalls: 0 };
	redis.incr = async () => (redis.incrCalls++, 1);
	redis.decr = async () => 0;
	redis.expire = async () => {};
	return redis;
}

// A BullMQ-shaped job whose moveToDelayed records the (timestamp, token) it was deferred with.
function spyJob(data) {
	const moves = [];
	return {
		job: {
			id: "d-guid",
			attemptsMade: 0,
			name: data.kind,
			data,
			moveToDelayed: async (ts, tok) => moves.push({ ts, tok }),
		},
		moves,
	};
}

function harness({ pauseUntil, redis = fakeRedis() }) {
	const seen = { containerCalls: 0 };
	const processor = mod.makeProcessor({
		cancelJob: () => {},
		stopContainer: () => {},
		redis,
		getSettings: () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, weeklyCap: null, monthlyCap: null, concurrency: 3, softHoldPct: null }),
		applyConcurrency: () => {},
		pauseUntil,
		now: () => NOW, // fixed clock so the defer guard shares the predicate's clock (else it rots past NOW)
		recordRun: () => {},
		timeoutMs: 100000,
		deps: {
			mintToken: async () => "tok",
			isDefaultBranchProtected: async () => true,
			prepareWorkspace: async () => ({ workspaceDir: "/w", jobDir: "/j" }),
			runContainer: async () => (seen.containerCalls++, { code: 0, aborted: false, turns: 3 }),
			cleanup: async () => {},
			comment: async () => {},
			log: () => {},
		},
	});
	return { processor, seen, redis };
}

const NOW = Date.UTC(2026, 6, 23, 23, 0); // 2026-07-23 23:00 UTC — inside a 22:00–06:00 window
const windows = pauseUntilMs; // (alias for readability)

test("a job whose scope is in a pause window is moved to delayed, spends no budget, and never starts a container", { skip }, async () => {
	// Real predicate + real windows + a github job whose repo matches — proves the job.data scope wiring too.
	const pw = [{ scope: "acme/web", from: "22:00", to: "06:00", tz: "UTC", fromMin: 1320, toMin: 360 }];
	const { job, moves } = spyJob({ kind: "github", repo: "acme/web", target: { number: 1 }, flow: "fix", trigger: { deliveryId: "d", sender: { id: 1 } } });
	const { processor, seen, redis } = harness({ pauseUntil: (j) => windows(pw, j, NOW) });

	await assert.rejects(() => processor(job, "the-token", new AbortController().signal), (err) => err.name === "DelayedError", "defers via a DelayedError");

	assert.equal(moves.length, 1, "moveToDelayed was called exactly once");
	assert.equal(moves[0].tok, "the-token", "with the worker's token");
	assert.equal(moves[0].ts, Date.UTC(2026, 6, 24, 6, 0), "until the window end (06:00 next day)");
	assert.equal(redis.incrCalls, 0, "NO budget slot reserved on the defer path (before reserveBudget)");
	assert.equal(seen.containerCalls, 0, "no container started");
});

test("a job whose scope is NOT paused proceeds normally to the container", { skip }, async () => {
	const { job, moves } = spyJob({ kind: "local", folder: "/srv/site", flow: "tidy", task: "t" });
	// A window for a DIFFERENT scope -> this job is not paused.
	const pw = [{ scope: "other/repo", from: "22:00", to: "06:00", tz: "UTC", fromMin: 1320, toMin: 360 }];
	const { processor, seen } = harness({ pauseUntil: (j) => windows(pw, j, NOW) });

	const result = await processor(job, "tok", new AbortController().signal);

	assert.equal(moves.length, 0, "not deferred");
	assert.equal(result.outcome, "completed", "ran to completion");
	assert.equal(seen.containerCalls, 1, "the container started");
});

test("the default pauseUntil is a no-op, so an unwired processor never defers", { skip }, async () => {
	const { job, moves } = spyJob({ kind: "local", folder: "/srv/site", flow: "tidy", task: "t" });
	const processor = mod.makeProcessor({
		cancelJob: () => {}, stopContainer: () => {}, redis: fakeRedis(),
		getSettings: () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, weeklyCap: null, monthlyCap: null, concurrency: 3, softHoldPct: null }),
		recordRun: () => {}, timeoutMs: 100000,
		deps: { mintToken: async () => "tok", isDefaultBranchProtected: async () => true, prepareWorkspace: async () => ({ workspaceDir: "/w", jobDir: "/j" }), runContainer: async () => ({ code: 0, aborted: false, turns: 3 }), cleanup: async () => {}, comment: async () => {}, log: () => {} },
	});
	const result = await processor(job, "tok", new AbortController().signal);
	assert.equal(moves.length, 0);
	assert.equal(result.outcome, "completed");
});

test("a paused job records why it waits (issue #737): the pause window, until its end, with the pickup project", { skip }, async () => {
	const { withDeferRecords, deferRecordOf } = await import("./helpers/defer-redis.mjs");
	const { parseProjects } = await import("../src/projects.mjs");
	const pw = [{ scope: "acme/web", from: "22:00", to: "06:00", tz: "UTC", fromMin: 1320, toMin: 360 }];
	const redis = withDeferRecords(fakeRedis());
	let reads = 0;
	const shop = parseProjects(JSON.stringify({ version: 1, projects: [{ id: "shop", members: ["github:acme/web"] }] }), "projects.json");
	const processor = mod.makeProcessor({
		cancelJob: () => {},
		stopContainer: () => {},
		redis,
		getSettings: () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, weeklyCap: null, monthlyCap: null, concurrency: 3, softHoldPct: null }),
		pauseUntil: (j) => windows(pw, j, NOW),
		projects: () => (reads++, shop),
		hostName: "mini1",
		now: () => NOW,
		recordRun: () => {},
		timeoutMs: 100000,
		deps: { log: () => {} },
	});
	const { job, moves } = spyJob({ kind: "github", repo: "acme/web", target: { number: 1 }, flow: "fix", trigger: { deliveryId: "d", sender: { id: 1 }, matched: { index: 2 } } });
	await assert.rejects(() => processor(job, "the-token", new AbortController().signal), (err) => err.name === "DelayedError");
	const end = Date.UTC(2026, 6, 24, 6, 0);
	assert.deepEqual(moves, [{ ts: end, tok: "the-token" }], "the move is the one it always was");
	const record = deferRecordOf(redis, job.id);
	assert.deepEqual([record.why, record.bucket, record.until, record.at, record.project, record.host, record.trigger], ["pause-window", "pause", end, NOW, "shop", "mini1", 2]);
	// The project is resolved ABOVE the pause gate now, still once per pickup.
	assert.equal(reads, 1);
	assert.equal(redis.incrCalls, 0, "and still nothing reserved");
});

test("the processor's deferral writer logs through deps.log: a write that keeps failing says defer_reason_unwritten once, and the jobs still move", { skip }, async () => {
	const { withDeferRecords } = await import("./helpers/defer-redis.mjs");
	const pw = [{ scope: "acme/web", from: "22:00", to: "06:00", tz: "UTC", fromMin: 1320, toMin: 360 }];
	const redis = withDeferRecords(fakeRedis(), { exec: async () => Promise.reject(Object.assign(new Error("connection reset"), { code: "ECONNRESET" })) });
	const logs = [];
	const processor = mod.makeProcessor({
		cancelJob: () => {},
		stopContainer: () => {},
		redis,
		getSettings: () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, weeklyCap: null, monthlyCap: null, concurrency: 3, softHoldPct: null }),
		pauseUntil: (j) => windows(pw, j, NOW),
		now: () => NOW,
		recordRun: () => {},
		timeoutMs: 100000,
		deps: { log: (event, fields) => logs.push({ event, fields }) },
	});
	const end = Date.UTC(2026, 6, 24, 6, 0);
	for (const id of ["d-1", "d-2"]) {
		const { job, moves } = spyJob({ kind: "github", repo: "acme/web", target: { number: 1 }, flow: "fix", trigger: { deliveryId: id, sender: { id: 1 }, matched: { index: 0 } } });
		job.id = id;
		await assert.rejects(() => processor(job, "tok", new AbortController().signal), (err) => err.name === "DelayedError");
		assert.deepEqual(moves, [{ ts: end, tok: "tok" }], `${id}: moved all the same`);
	}
	assert.deepEqual(logs.filter((l) => l.event.startsWith("defer_reason_")), [{ event: "defer_reason_unwritten", fields: { why: "pause-window", reason: "ECONNRESET" } }], "one line for the episode, in the worker's log");
});

test("a workflow step whose dispatcher a person paused records dispatcher-paused with its id, never a pause window (issue #1298)", { skip }, async () => {
	const { withDeferRecords, deferRecordOf } = await import("./helpers/defer-redis.mjs");
	const ref = { dispatcherId: "release-watch", wfId: "wf-1", step: 1, attempt: 0 };
	const answers = [
		{ deferUntil: NOW + 300_000, why: "dispatcher-paused", dispatcher: "release-watch" },
		{ deferUntil: NOW + 7 * 3600_000, window: "0123456789abcdef" },
	];
	const redis = withDeferRecords(fakeRedis());
	const processor = mod.makeProcessor({
		cancelJob: () => {},
		stopContainer: () => {},
		redis,
		getSettings: () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, weeklyCap: null, monthlyCap: null, concurrency: 3, softHoldPct: null }),
		now: () => NOW,
		recordRun: () => {},
		timeoutMs: 100000,
		deps: { workflowRuntime: { resolve: async () => answers.shift() }, log: () => {} },
	});
	const first = spyJob({ kind: "dispatcher-step", workflowStep: ref });
	first.job.id = "wf-step-1";
	await assert.rejects(() => processor(first.job, "tok", new AbortController().signal), (err) => err.name === "DelayedError");
	const paused = deferRecordOf(redis, "wf-step-1");
	assert.deepEqual([paused.why, paused.bucket, paused.until, paused.dispatcher], ["dispatcher-paused", "pause", NOW + 300_000, "release-watch"]);
	// A pause window over the step (its runtime's own judgement) is a pause window, to its end, and names that window and no dispatcher.
	const second = spyJob({ kind: "dispatcher-step", workflowStep: ref });
	second.job.id = "wf-step-2";
	await assert.rejects(() => processor(second.job, "tok", new AbortController().signal), (err) => err.name === "DelayedError");
	const windowed = deferRecordOf(redis, "wf-step-2");
	assert.deepEqual([windowed.why, windowed.until, windowed.window, Object.hasOwn(windowed, "dispatcher")], ["pause-window", NOW + 7 * 3600_000, "0123456789abcdef", false]);
	// Issue #1586: a dispatcher's decision waits the same way.
	const decided = mod.makeProcessor({
		cancelJob: () => {},
		stopContainer: () => {},
		redis,
		getSettings: () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, weeklyCap: null, monthlyCap: null, concurrency: 3, softHoldPct: null }),
		now: () => NOW,
		recordRun: () => {},
		timeoutMs: 100000,
		deps: { dispatcherRuntime: { resolve: async () => ({ deferUntil: NOW + 3600_000, window: "fedcba9876543210" }) }, log: () => {} },
	});
	const third = spyJob({ kind: "dispatcher-decision", dispatcherDecision: { dispatcherId: "infra-dispatch", eventId: "ev-1" } });
	third.job.id = "decision-1";
	await assert.rejects(() => decided(third.job, "tok", new AbortController().signal), (err) => err.name === "DelayedError");
	const held = deferRecordOf(redis, "decision-1");
	assert.deepEqual([held.why, held.until, held.window], ["pause-window", NOW + 3600_000, "fedcba9876543210"]);
});

test("the pause gate records the window that holds the job, by its digest, where the wiring hands pauseHold (issue #1298)", { skip }, async () => {
	const { withDeferRecords, deferRecordOf } = await import("./helpers/defer-redis.mjs");
	const { pauseHoldOf, pauseWindowDigest } = await import("../src/pause-windows.mjs");
	const pw = [{ scope: "acme/web", from: "22:00", to: "06:00", tz: "UTC", fromMin: 1320, toMin: 360 }];
	const redis = withDeferRecords(fakeRedis());
	const processor = mod.makeProcessor({
		cancelJob: () => {},
		stopContainer: () => {},
		redis,
		getSettings: () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, weeklyCap: null, monthlyCap: null, concurrency: 3, softHoldPct: null }),
		pauseUntil: (j) => windows(pw, j, NOW),
		pauseHold: (j) => pauseHoldOf(pw, j, NOW),
		now: () => NOW,
		recordRun: () => {},
		timeoutMs: 100000,
		deps: { log: () => {} },
	});
	const { job } = spyJob({ kind: "github", repo: "acme/web", target: { number: 1 }, flow: "fix", trigger: { deliveryId: "d", sender: { id: 1 } } });
	await assert.rejects(() => processor(job, "tok", new AbortController().signal), (err) => err.name === "DelayedError");
	const record = deferRecordOf(redis, job.id);
	assert.deepEqual([record.why, record.until, record.window], ["pause-window", Date.UTC(2026, 6, 24, 6, 0), pauseWindowDigest(pw[0])]);
});

test("createWorker hands pauseHold to the processor, and start.mjs hands it to createWorker (issue #1298)", () => {
	const index = readFileSync(new URL("../src/index.mjs", import.meta.url), "utf8");
	const create = index.slice(index.indexOf("export function createWorker("));
	assert.match(create.slice(0, create.indexOf("\n")), /\bpauseHold = null,/, "createWorker takes it");
	assert.match(create, /\n\t+pauseHold,\n/, "and passes it on to makeProcessor");
	const start = readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8");
	assert.match(start, /pauseHold: \(job, now\) => \(heldByEverything\(job\) \? pauseHoldOfEverything\(pauseWindows\.current, now\) : pauseHoldOf\(pauseWindows\.current, job, now\)\),/);
});

test("start.mjs hands both dispatcher runtimes the windows over everything, from the live-reloaded file (issue #1586)", () => {
	const start = readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8");
	for (const make of ["makeDispatcherRuntime({ store", "makeWorkflowRuntime({ store"]) {
		const call = start.slice(start.indexOf(make), start.indexOf("\n", start.indexOf(make)));
		assert.match(call, /pauseHold: \(at\) => pauseHoldOfEverything\(pauseWindows\.current, at\)/, make);
	}
});
