import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { parseConnection } from "../src/connection.mjs";
// processor.mjs pulls in no bullmq, so this import is safe below the node floor where index.mjs skips.
import { InfraRetry } from "../src/processor.mjs";
// run-history.mjs pulls in only node:fs/node:path -- safe below the node floor alongside processor.mjs.
import { buildRecord, makeRecordWriter } from "../src/run-history.mjs";
import { makeBackendRegistry } from "../src/backend-registry.mjs";
// dollar-budget.mjs pulls in node:crypto and two leaf modules, no bullmq.
import { valkeyEndpointTag } from "../src/dollar-budget.mjs";

// index.mjs imports bullmq, so this skips below the node floor / without deps and runs in CI,
// where PI_DISPATCH_REQUIRE_WORKER_TESTS=1 turns a skip into a hard failure.
let mod;
let importError;
try {
	mod = await import("../src/index.mjs");
} catch (error) {
	importError = error;
}
if (!mod && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") {
	throw new Error(`worker wiring tests are REQUIRED here but bullmq could not import.\n${importError}`);
}
const skip = mod ? false : `bullmq not installed (node ${process.version} < 22.19.0); CI runs these`;

test("createWorker registers a win32-guarded SIGBREAK shutdown alongside SIGTERM/SIGINT", () => {
	// The signal registration lives inside createWorker, AFTER `new Worker(...)`. Constructing a real
	// Worker to observe the registration at runtime leaves a dangling ioredis reconnect handle that keeps
	// `node --test` from exiting (verified), so this asserts the contract against the source instead:
	// SIGTERM/SIGINT register unconditionally, SIGBREAK only on win32, and all three route to the same
	// `shutdown` closure (Windows never delivers an external SIGTERM; SIGBREAK covers console-close).
	// No bullmq import here, so this runs even below the node floor where the other tests skip.
	const src = readFileSync(new URL("../src/index.mjs", import.meta.url), "utf8");
	// `process.on`, never a one-shot listener (issue #1465): stop-signals.test.mjs says why and holds every tree to it.
	assert.match(src, /process\.on\("SIGTERM", shutdown\)/, "SIGTERM must route to shutdown");
	assert.match(src, /process\.on\("SIGINT", shutdown\)/, "SIGINT must route to shutdown");
	assert.match(
		src,
		/process\.platform === "win32"\)\s*\{?\s*process\.on\("SIGBREAK", shutdown\)/,
		"SIGBREAK must be win32-guarded and route to the same shutdown closure",
	);
});

test("the processor declares arity 3 -- the silent trap that would disable the timeout", { skip }, () => {
	// BullMQ only allocates an AbortController when processor.length >= 3. If a refactor drops the
	// unused `token` param, the 30-minute timeout and shutdown abort silently stop working. This is
	// the single most important assertion in the worker's wiring, because nothing at runtime reports
	// its failure -- the container just runs unbounded.
	const processor = mod.makeProcessor({
		cancelJob: () => {},
		stopContainer: () => {},
		redis: {},
		getSettings: () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, concurrency: 3 }),
		deps: {},
		recordRun: () => {},
	});
	assert.equal(processor.length, 3, "processor must declare (job, token, signal) or the abort dies");
});

test("the timeout fires cancelJob after timeoutMs", { skip }, async () => {
	// AWAITS THE EVENT, never a fixed wall-clock wait (PR #520 round 2). It used to sleep 60 ms against a 20 ms timer,
	// but the timer is armed only after the pickup gates, so on a loaded machine those gates alone could outrun the
	// sleep and the assertion read `null` (seen once in review, on main too). Waiting for cancelJob itself is exact. A
	// timer that never fires must FAIL, and nothing else would make it: no --test-timeout is set, and an unresolved await
	// only ends the file when the event loop drains. So the wait is raced against an explicit, generous bound (10 s, 500
	// times the timer), which a working timer never comes near and a broken one always reaches.
	let cancelled = null;
	let fired;
	const cancelledOnce = new Promise((resolve) => (fired = resolve));
	const processor = mod.makeProcessor({
		cancelJob: (id, reason) => {
			cancelled = { id, reason };
			fired();
		},
		stopContainer: () => {},
		redis: { async incr() { return 1; }, async expire() {} },
		getSettings: () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, concurrency: 3 }),
		timeoutMs: 20,
		deps: {
			mintToken: async () => "t",
			isDefaultBranchProtected: async () => true,
			prepareWorkspace: async () => ({}),
			// a real container exits when docker stop runs; mirror that -- reject on abort.
			runContainer: ({ signal }) =>
				new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("stopped")), { once: true })),
			cleanup: async () => {},
			comment: async () => {},
		},
	});

	const ac = new AbortController();
	const job = { id: "j1", data: { kind: "github", repo: "o/r" } };
	const running = processor(job, "tok", ac.signal).catch(() => {});
	let bound;
	const outcome = await Promise.race([cancelledOnce.then(() => "cancelled"), new Promise((resolve) => (bound = setTimeout(() => resolve("bound"), 10_000)))]);
	clearTimeout(bound);
	assert.equal(outcome, "cancelled", "the job timer never fired cancelJob within the bound");
	assert.equal(cancelled?.id, "j1");
	assert.equal(cancelled?.reason, "job-timeout-30m");
	ac.abort(); // let the hung runContainer's abort path settle
	await running;
});

/** Issue #888: a processor whose container calls `onArmed(args)` once it starts, then waits for the abort. */
function watchedProcessor({ timeoutMs = 20, jobLimits = () => ({}), minuteMs = 60_000, onStart = () => {}, capabilities = ["idleWatch"], extraDeps = {}, now = null, redis = {} }) {
	const cancels = [];
	let fired;
	const cancelled = new Promise((resolve) => (fired = resolve));
	const processor = mod.makeProcessor({
		cancelJob: (id, reason) => {
			cancels.push(reason);
			fired(reason);
		},
		stopContainer: () => {},
		redis: { async incr() { return 1; }, async expire() {}, ...redis },
		getSettings: () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, concurrency: 3 }),
		timeoutMs,
		jobLimits,
		minuteMs,
		...(now ? { now } : {}),
		deps: {
			mintToken: async () => "t",
			isDefaultBranchProtected: async () => true,
			prepareWorkspace: async () => ({}),
			imagePreflight: async () => ({ ok: true, image: "i", capabilities }),
			runContainer: (args) =>
				new Promise((_, reject) => {
					args.signal.addEventListener("abort", () => reject(new Error("stopped")), { once: true });
					onStart(args);
				}),
			cleanup: async () => {},
			comment: async () => {},
			...extraDeps,
		},
	});
	return { processor, cancels, cancelled };
}

const within = (promise, ms) => {
	let bound;
	return Promise.race([promise, new Promise((resolve) => (bound = setTimeout(() => resolve("bound"), ms)))]).finally(() => clearTimeout(bound));
};

test("issue #888: once the activity watch is armed the wall clock is handed over, and the watch's own stop cancels under its name", { skip }, async () => {
	let args = null;
	let started;
	const startedOnce = new Promise((resolve) => (started = resolve));
	const keys = [];
	const { processor, cancels, cancelled } = watchedProcessor({
		redis: { set: async (key) => void keys.push(["set", key]), del: async (key) => void keys.push(["del", key]) },
		onStart: (a) => {
			args = a;
			a.onActivityArmed?.();
			started();
		},
	});
	const ac = new AbortController();
	const running = processor({ id: "j1", data: { kind: "github", repo: "o/r" } }, "tok", ac.signal).catch(() => {});
	assert.notEqual(await within(startedOnce, 10_000), "bound", "the container never started");
	assert.deepEqual(args.activityWatch, { idleMs: 15 * 60_000, stallMs: null, keepWallClock: false, why: null }, "regular jobs have only the idle limit by default");
	args.noteNoStep({ lastStepAt: Date.now() - 61 * 60_000, by: ["network"] });
	args.noteNoStep(null);
	assert.deepEqual(keys, [["set", "run:no-step:j1"], ["del", "run:no-step:j1"]], "issue #1634: what the backstop reads reaches the run's own key");
	// Five times the 20 ms wall clock: handed over, it never fires.
	assert.equal(await within(cancelled, 100), "bound", `the wall clock fired after the hand-over: ${cancels}`);
	args.requestStop("idle");
	assert.equal(await within(cancelled, 10_000), "idle");
	ac.abort();
	await running;
});

test("issue #888: a job no watch covers keeps the wall clock (an image without idleWatch)", { skip }, async () => {
	let args = null;
	const { processor, cancelled } = watchedProcessor({ capabilities: [], onStart: (a) => (args = a) });
	const ac = new AbortController();
	const running = processor({ id: "j2", data: { kind: "github", repo: "o/r" } }, "tok", ac.signal).catch(() => {});
	assert.equal(await within(cancelled, 10_000), "job-timeout-30m");
	assert.equal(args?.activityWatch, undefined, "the runner is asked for nothing");
	ac.abort();
	await running;
});

test("issue #888: a job holding a forge token that expires keeps the wall clock beside the watch", { skip }, async () => {
	let args = null;
	const { processor, cancelled } = watchedProcessor({
		extraDeps: { tokenExpiresAt: async () => Date.now() + 3_600_000 },
		// run-container.mjs's own rule: a watch that must keep the wall clock never hands it over.
		onStart: (a) => {
			args = a;
			if (a.activityWatch?.keepWallClock !== true) a.onActivityArmed?.();
		},
	});
	const ac = new AbortController();
	const running = processor({ id: "j3", data: { kind: "github", repo: "o/r" } }, "tok", ac.signal).catch(() => {});
	assert.equal(await within(cancelled, 10_000), "job-timeout-30m");
	assert.equal(args?.activityWatch?.keepWallClock, true, "the watch still runs, so an idle job still ends sooner");
	ac.abort();
	await running;
});

test("issue #888, part 3: on an image that applies renewals, an expiring forge token is handed to the container for renewal", { skip }, async () => {
	let args = null;
	const minted = [];
	const { processor, cancelled } = watchedProcessor({
		capabilities: ["idleWatch", "credentialRefresh"],
		extraDeps: { tokenExpiresAt: async () => 9_000_000_000_000, refreshForgeToken: async (job) => (minted.push(job.repo), { token: "ghs_new", expiresAt: 9_100_000_000_000 }) },
		onStart: (a) => (args = a),
	});
	const ac = new AbortController();
	const running = processor({ id: "j5", data: { kind: "github", repo: "o/r" } }, "tok", ac.signal).catch(() => {});
	assert.equal(await within(cancelled, 10_000), "job-timeout-30m", "this fake container never arms the watch, so the clock still runs");
	assert.equal(args.activityWatch.keepWallClock, true, "kept unless the container can arm the renewal");
	assert.equal(args.activityWatch.why, "forge-token");
	assert.equal(args.credentialRefresh.forge.expiresAt, 9_000_000_000_000);
	assert.deepEqual(args.credentialRefresh.subscriptions, []);
	assert.deepEqual(await args.credentialRefresh.forge.mint(), { token: "ghs_new", expiresAt: 9_100_000_000_000 });
	assert.deepEqual(minted, ["o/r"], "the job's own repository");
	ac.abort();
	await running;
});

test("issue #888, part 3: without the image's capability, or without a way to renew, nothing is handed over", { skip }, async () => {
	for (const [capabilities, extraDeps] of [[["idleWatch"], { tokenExpiresAt: async () => 9_000_000_000_000, refreshForgeToken: async () => ({}) }], [["idleWatch", "credentialRefresh"], { tokenExpiresAt: async () => 9_000_000_000_000 }]]) {
		let args = null;
		const { processor, cancelled } = watchedProcessor({ capabilities, extraDeps, onStart: (a) => (args = a) });
		const ac = new AbortController();
		const running = processor({ id: "j6", data: { kind: "github", repo: "o/r" } }, "tok", ac.signal).catch(() => {});
		await within(cancelled, 10_000);
		assert.equal(args.credentialRefresh, undefined, JSON.stringify(capabilities));
		assert.equal(args.activityWatch.keepWallClock, true);
		ac.abort();
		await running;
	}
});

test("issue #1857: once the run that goes on from an answer has output, what was asked behind that answer opens; no other run says so", { skip }, async () => {
	for (const questionContinuation of [{ id: "a".repeat(64), generation: 1 }, undefined]) {
		const went = [];
		let begun;
		const begins = new Promise((resolve) => (begun = resolve));
		const record = { id: "a".repeat(64), generation: 1, state: "claimed", options: "free-text", mode: "fresh", kind: "github", repo: "o/r", target: { type: "issue", number: 1 }, answer: { text: "yes" } };
		const { processor } = watchedProcessor({
			onStart: (a) => { a.onActivityArmed?.(); begun(); },
			extraDeps: { questionRuntime: { before: async () => ({ continuation: { record, jobId: "j9", question: {}, commentBody: "yes" } }), started: async () => ({ ok: true, at: 1 }), notStarted: async () => {}, settles: async () => ({ own: null, entries: [] }), giveBack: async () => ({ kept: true }), wentOn: async (data) => went.push(data.questionContinuation) } },
		});
		const ac = new AbortController();
		const running = processor({ id: "j9", data: { kind: "github", repo: "o/r", target: { type: "issue", number: 1 }, ...(questionContinuation ? { questionContinuation } : {}) } }, "tok", ac.signal).catch(() => {});
		assert.notEqual(await within(begins, 10_000), "bound", "the container never started");
		assert.deepEqual(went, questionContinuation ? [questionContinuation] : []);
		ac.abort();
		await running;
	}
});

test("issue #888: a ceiling cancels as max-minutes, whatever the watch does", { skip }, async () => {
	const { processor, cancelled } = watchedProcessor({ timeoutMs: 60_000, jobLimits: () => ({ maxMinutes: 1 }), minuteMs: 20, onStart: (a) => a.onActivityArmed?.() });
	const ac = new AbortController();
	const running = processor({ id: "j4", data: { kind: "github", repo: "o/r" } }, "tok", ac.signal).catch(() => {});
	assert.equal(await within(cancelled, 10_000), "max-minutes");
	ac.abort();
	await running;
});

test("issue #1055: a ceiling reaches the container as its whole length and a reader of what is left of it, on the processor's clock; no ceiling, no reader", { skip }, async () => {
	let t = 1_000_000;
	for (const [maxMinutes, expect] of [[60, true], [null, false]]) {
		let seen = null;
		let started;
		const ran = new Promise((resolve) => (started = resolve));
		const { processor } = watchedProcessor({ timeoutMs: 600_000, jobLimits: () => ({ maxMinutes }), now: () => t, onStart: (args) => { seen = args; started(); } });
		const ac = new AbortController();
		const running = processor({ id: `j-time-${maxMinutes}`, data: { kind: "github", repo: "o/r" } }, "tok", ac.signal).catch(() => {});
		await within(ran, 10_000);
		assert.equal(Object.hasOwn(seen, "timeLimit"), expect, String(maxMinutes));
		if (expect) {
			assert.equal(seen.timeLimit.limitMs, 60 * 60_000);
			assert.equal(seen.timeLimit.left(), 60 * 60_000, "all of it, at the clock the timer was armed on");
			t += 90_000;
			assert.equal(seen.timeLimit.left(), 60 * 60_000 - 90_000, "the clone and the checks before the container count, as they count for the timer");
		}
		ac.abort();
		await running;
	}
});

test("an abort stops the container", { skip }, async () => {
	let stopped = null;
	const processor = mod.makeProcessor({
		cancelJob: () => {},
		stopContainer: (name, forJob) => (stopped = { name, forJob }),
		redis: { async incr() { return 1; }, async expire() {} },
		getSettings: () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, concurrency: 3 }),
		timeoutMs: 100000,
		deps: {
			mintToken: async () => "t",
			isDefaultBranchProtected: async () => true,
			prepareWorkspace: async () => ({}),
			runContainer: ({ signal }) =>
				new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("stopped")), { once: true })),
			cleanup: async () => {},
			comment: async () => {},
		},
	});
	const ac = new AbortController();
	const running = processor({ id: "j2", data: { kind: "github", repo: "o/r" } }, "tok", ac.signal).catch(() => {});
	// Let the job reach the running container before aborting -- in reality the container has been
	// up for minutes when the 30-min timeout fires.
	await new Promise((r) => setTimeout(r, 10));
	ac.abort();
	await new Promise((r) => setTimeout(r, 10));
	assert.equal(stopped?.name, "pi-job-j2");
	await running;
});

/** The cancel poll's deps (issue #287): a redis WITH get/set/del, and a runContainer that dies on abort. */
function cancelPollProcessor({ store, gets, mod: m, cancelled, records, hostName = "hostA", getSettings }) {
	let ac;
	const processor = m.makeProcessor({
		// The production binding aborts THIS worker's tracked entry; the fake mirrors that by aborting the
		// controller the test hands the processor, reason and all, and answering true the way bullmq does.
		cancelJob: (id, reason) => {
			cancelled.push({ id, reason });
			ac.abort(reason);
			return true;
		},
		stopContainer: () => {},
		redis: {
			async incr() {
				return 1;
			},
			async expire() {},
			async get(key) {
				gets.push(key);
				return store.has(key) ? store.get(key) : null;
			},
			async set(key, value) {
				store.set(key, value);
			},
			async del(key) {
				store.delete(key);
				return 1;
			},
		},
		getSettings: getSettings ?? (() => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, concurrency: 3 })),
		timeoutMs: 100000,
		cancelPollMs: 5,
		hostName,
		recordRun: (r) => records.push(r),
		deps: {
			mintToken: async () => "t",
			isDefaultBranchProtected: async () => true,
			prepareWorkspace: async () => ({}),
			// A cancelled container RESOLVES the way a real docker stop does -- { code: 137, aborted: true } --
			// so the wiring's abortReason mapping is exercised, not bypassed by a rejection.
			runContainer: ({ signal }) =>
				new Promise((resolve) => {
					if (signal.aborted) return resolve({ code: 137, aborted: true });
					signal.addEventListener("abort", () => resolve({ code: 137, aborted: true }), { once: true });
				}),
			cleanup: async () => {},
			comment: async () => {},
		},
	});
	return { run: (job, signal) => processor(job, "tok", signal), bind: (controller) => (ac = controller) };
}

test("a pending cancel:req fires cancelJob(id, operator-cancel), acks the host, consumes the request, and the record says operator-cancel", { skip }, async () => {
	const store = new Map([["cancel:req:j9", "operator-cancel"]]);
	const gets = [];
	const cancelled = [];
	const records = [];
	const { run, bind } = cancelPollProcessor({ store, gets, mod, cancelled, records });
	const ac = new AbortController();
	bind(ac);
	const result = await run({ id: "j9", data: { kind: "github", repo: "o/r" } }, ac.signal);
	assert.deepEqual(cancelled, [{ id: "j9", reason: "operator-cancel" }]);
	assert.equal(result.outcome, "policy");
	assert.equal(result.reason, "operator-cancel", "the record's whole point: it says an operator did it, not the timer");
	assert.equal(store.get("cancel:ack:j9"), "hostA", "the ack names the host so the operator's terminal can");
	assert.ok(!store.has("cancel:req:j9"), "the request is consumed, not left to fire again");
	assert.equal(records.at(-1)?.result?.reason, "operator-cancel");
	// The interval must die with the job: the GET count plateaus once the processor has returned.
	await new Promise((r) => setTimeout(r, 25));
	const after = gets.length;
	await new Promise((r) => setTimeout(r, 25));
	assert.equal(gets.length, after, "a poll outliving its job would read redis forever");
});

test("a run that was given away while this machine was cut off is stopped as one a person cancelled, and an attempt from after that is not", { skip }, async () => {
	const run = async (data, attemptsStarted) => {
		const store = new Map([["run:recover:away:gh-7", JSON.stringify({ job: "gh-7", starts: 2 })]]), cancelled = [], records = [];
		const made = cancelPollProcessor({ store, gets: [], mod, cancelled, records });
		const ac = new AbortController();
		made.bind(ac);
		const ran = made.run({ id: "gh-7", attemptsStarted, data: { kind: "github", repo: "o/r", ...data } }, ac.signal);
		await new Promise((r) => setTimeout(r, 60));
		const asked = [...cancelled];
		if (asked.length === 0) ac.abort("operator-cancel");
		return { asked, reason: (await ran).reason, acked: store.has("cancel:ack:gh-7"), kept: store.has("run:recover:away:gh-7") };
	};
	const armed = { recover: true };
	const given = await run(armed, 1);
	assert.deepEqual([given.asked, given.acked, given.kept], [[{ id: "gh-7", reason: "operator-cancel" }], false, true]);
	assert.deepEqual((await run(armed, 3)).asked, [], "a Retry of it is a run of its own");
	assert.deepEqual((await run({}, 1)).asked, [], "a run that keeps nothing is never given away");
});

test("the cancel poll with no pending request never cancels, and a redis without .get arms no poll at all", { skip }, async () => {
	const store = new Map();
	const gets = [];
	const cancelled = [];
	const records = [];
	const { run, bind } = cancelPollProcessor({ store, gets, mod, cancelled, records });
	const ac = new AbortController();
	bind(ac);
	// A short real run: resolve the container after a few poll ticks.
	const running = run({ id: "j10", data: { kind: "github", repo: "o/r" } }, ac.signal);
	await new Promise((r) => setTimeout(r, 20));
	ac.abort("shutdown");
	const result = await running;
	assert.ok(gets.length > 0, "the poll was armed (this test would be vacuous otherwise)");
	assert.deepEqual(cancelled, [], "a null GET must never raise the abort");
	assert.equal(result.reason, "worker-abort", "a shutdown abort stays worker-abort -- the match is closed");
	// The finally's clearInterval, pinned on the path where the tick never cleared itself: the other
	// test's plateau is satisfied by the tick's OWN clearInterval, so only this one would catch a
	// finally that forgot the poll.
	await new Promise((r) => setTimeout(r, 15));
	const after = gets.length;
	await new Promise((r) => setTimeout(r, 15));
	assert.equal(gets.length, after, "the poll dies with the job even when it never fired");
	// The existing timeout/abort tests pass a redis with only incr/expire; reaching here without a
	// TypeError from redis.get is itself the pin that the poll is guarded. Assert it explicitly anyway:
	const bare = mod.makeProcessor({
		cancelJob: () => {},
		stopContainer: () => {},
		redis: { async incr() { return 1; }, async expire() {} },
		getSettings: () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, concurrency: 3 }),
		timeoutMs: 100000,
		cancelPollMs: 5,
		deps: {
			mintToken: async () => "t",
			isDefaultBranchProtected: async () => true,
			prepareWorkspace: async () => ({}),
			runContainer: async () => ({ code: 0, aborted: false }),
			cleanup: async () => {},
			comment: async () => {},
		},
	});
	const ac2 = new AbortController();
	const r2 = await bare({ id: "j11", data: { kind: "github", repo: "o/r" } }, "tok", ac2.signal);
	assert.equal(r2.outcome, "completed", "a bare wiring runs byte-identically with no poll");
});

test("buildRecord never copies abortReason -- the discrimination is classification input, not record output", () => {
	const rec = buildRecord({
		job: { id: "j1", attemptsMade: 0, data: { kind: "github", repo: "o/r", target: { type: "issue", number: 5 } } },
		result: { outcome: "policy", reason: "operator-cancel", abortReason: "operator-cancel", exitCode: 137 },
		startedAt: "2026-09-09T10:00:00Z",
		endedAt: "2026-09-09T10:05:00Z",
		host: "hostA",
	});
	assert.equal(rec.reason, "operator-cancel");
	assert.ok(!("abortReason" in rec), "the record is an explicit literal; the signal's reason string must not ride into it");
});

test("shutdown closes each extraCloser after the worker drains", { skip }, async () => {
	// A cron scheduler (or any auxiliary resource) is handed to createWorker as an extraCloser so it
	// is torn down on SIGTERM/SIGINT alongside the worker. This proves close() runs during shutdown.
	const origExit = process.exit;
	const beforeTerm = new Set(process.listeners("SIGTERM"));
	const beforeInt = new Set(process.listeners("SIGINT"));
	let closed = false;
	let worker;
	try {
		process.exit = () => {}; // shutdown ends in process.exit(0); neutralise it for the test
		worker = mod.createWorker({
			connection: parseConnection("redis://127.0.0.1:1"),
			concurrency: 1,
			getSettings: () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, concurrency: 3 }),
			redis: {},
			deps: {},
			// #227. `createWorker` REFUSES a wiring without it: `stopContainer` is the only thing that
			// enforces REQ-JOB-TIMEOUT-30M, and a partial wiring used to be accepted silently -- so the
			// 30-minute kill was a control the backend table declared `enforced` while a caller could omit
			// it and every test that never aborts stayed green.
			stopContainer: async () => {},
			extraClosers: [{ close: async () => { closed = true; } }],
		});
		worker.on("error", () => {}); // swallow the connection-refused error against the dead port
		const shutdown = process.listeners("SIGTERM").find((l) => !beforeTerm.has(l));
		assert.ok(shutdown, "createWorker must register a SIGTERM shutdown handler");
		await shutdown();
		assert.equal(closed, true, "extraCloser.close() must run during shutdown");
	} finally {
		process.exit = origExit;
		for (const l of process.listeners("SIGTERM")) if (!beforeTerm.has(l)) process.removeListener("SIGTERM", l);
		for (const l of process.listeners("SIGINT")) if (!beforeInt.has(l)) process.removeListener("SIGINT", l);
		await Promise.resolve(worker?.close()).catch(() => {});
	}
});

test("shutdown releases the shared redis client AFTER every closer, by disconnect, never quit", { skip }, async () => {
	// ISSUE #300. The raw client createWorker receives is what the budget, the wait state, the leases,
	// the run mirror, the host registry, the stall guard and the scope-claim sweep all share, and nothing
	// in the product ever released it -- the test harness reached into the captured wiring instead, which
	// was the tell. The ORDER is the contract here: the client has no `.close`, so it cannot ride
	// `extraClosers` at all, and the natural wrapper would be drained CONCURRENTLY with
	// `registry.close()`, losing the DEL that keeps a stopped host from lingering as a ghost peer.
	const origExit = process.exit;
	const beforeTerm = new Set(process.listeners("SIGTERM"));
	const beforeInt = new Set(process.listeners("SIGINT"));
	const order = [];
	let worker;
	try {
		process.exit = () => {};
		worker = mod.createWorker({
			connection: parseConnection("redis://127.0.0.1:1"),
			concurrency: 1,
			getSettings: () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, concurrency: 3 }),
			redis: {
				disconnect: () => order.push("redis.disconnect"),
				quit: () => order.push("redis.quit"),
			},
			deps: {},
			stopContainer: async () => {},
			extraClosers: [
				// One SLOW closer, so a disconnect that merely comes later in source order still fails this:
				// it must come after the drain has RESOLVED, not after it was started.
				{ close: async () => { await new Promise((resolve) => setTimeout(resolve, 30)); order.push("closer.slow"); } },
				{ close: async () => order.push("closer.fast") },
			],
		});
		worker.on("error", () => {});
		const shutdown = process.listeners("SIGTERM").find((l) => !beforeTerm.has(l));
		await shutdown();
		assert.deepEqual(order.filter((o) => o.startsWith("redis")), ["redis.disconnect"], "disconnect, exactly once, and never quit: quit hangs on a server that accepts and goes mute");
		assert.equal(order.at(-1), "redis.disconnect", "the client is released LAST -- after the slow closer resolved, or the registry's DEL rides a dead connection");
		assert.ok(order.includes("closer.slow") && order.includes("closer.fast"), "both closers ran");
	} finally {
		process.exit = origExit;
		for (const l of process.listeners("SIGTERM")) if (!beforeTerm.has(l)) process.removeListener("SIGTERM", l);
		for (const l of process.listeners("SIGINT")) if (!beforeInt.has(l)) process.removeListener("SIGINT", l);
		await Promise.resolve(worker?.close()).catch(() => {});
	}
});

test("createWorker exposes stop(): the shutdown minus the exit, for a boot that must undo itself", { skip }, async () => {
	// ISSUE #299. A refusal landing after the Worker exists has to stop a live, paid drain WITHOUT
	// exiting: the refusal's own error must reach the entry point's entryExitCode, and with every handle
	// released the process drains to that code on its own -- measured, worker.close() plus
	// redis.disconnect() reaches beforeExit where every other combination still holds the loop at 8s.
	const origExit = process.exit;
	const beforeTerm = new Set(process.listeners("SIGTERM"));
	const beforeInt = new Set(process.listeners("SIGINT"));
	const order = [];
	let exits = 0;
	let worker;
	try {
		process.exit = () => {
			exits += 1;
		};
		worker = mod.createWorker({
			connection: parseConnection("redis://127.0.0.1:1"),
			concurrency: 1,
			getSettings: () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, concurrency: 3 }),
			redis: { disconnect: () => order.push("redis") },
			deps: {},
			stopContainer: async () => {},
			extraClosers: [{ close: async () => order.push("closer") }],
		});
		worker.on("error", () => {});
		assert.equal(typeof worker.stop, "function", "stop rides the returned worker the way hostWorker does -- no caller's contract moves");
		await worker.stop();
		assert.deepEqual(order, ["closer", "redis"], "stop is the WHOLE teardown in the shutdown's own order: drain, then release");
		assert.equal(exits, 0, "and it does NOT exit -- an exit here would hand a supervisor 0 for a refused boot");

		const shutdown = process.listeners("SIGTERM").find((l) => !beforeTerm.has(l));
		await shutdown();
		assert.equal(exits, 1, "the signal path is stop() then exit, and a stop that already ran does not disarm it");
	} finally {
		process.exit = origExit;
		for (const l of process.listeners("SIGTERM")) if (!beforeTerm.has(l)) process.removeListener("SIGTERM", l);
		for (const l of process.listeners("SIGINT")) if (!beforeInt.has(l)) process.removeListener("SIGINT", l);
		await Promise.resolve(worker?.close()).catch(() => {});
	}
});

test("a closer pushed AFTER createWorker returns is still closed by the shutdown", { skip }, async () => {
	// `start.mjs` hands this array over BEFORE its three live-edit watches exist, then pushes their closers in
	// once they are armed -- which it may only do because this shutdown reads the array LATE, at signal time,
	// rather than keeping what it was handed. A refactor that snapshots or copies it at construction (a
	// spread, a freeze, a `slice`) would un-register all three watches in SILENCE: every other test here would
	// stay green, because they all hand `createWorker` a complete array up front and the start-wiring harness
	// drains the array it owns rather than the one the worker kept. That is how issue #295 survived the first
	// time, so the late read gets a test of its own rather than only a comment.
	const origExit = process.exit;
	const beforeTerm = new Set(process.listeners("SIGTERM"));
	const beforeInt = new Set(process.listeners("SIGINT"));
	let lateClosed = false;
	let worker;
	try {
		process.exit = () => {};
		const extraClosers = [];
		worker = mod.createWorker({
			connection: parseConnection("redis://127.0.0.1:1"),
			concurrency: 1,
			getSettings: () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, concurrency: 3 }),
			redis: {},
			deps: {},
			stopContainer: async () => {},
			extraClosers,
		});
		worker.on("error", () => {}); // swallow the connection-refused error against the dead port
		// AFTER the handoff, exactly as `startWorker` registers its watches.
		extraClosers.push({ close: async () => { lateClosed = true; } });
		const shutdown = process.listeners("SIGTERM").find((l) => !beforeTerm.has(l));
		assert.ok(shutdown, "createWorker must register a SIGTERM shutdown handler");
		await shutdown();
		assert.equal(lateClosed, true, "the shutdown must close what was registered after it was handed the list");
	} finally {
		process.exit = origExit;
		for (const l of process.listeners("SIGTERM")) if (!beforeTerm.has(l)) process.removeListener("SIGTERM", l);
		for (const l of process.listeners("SIGINT")) if (!beforeInt.has(l)) process.removeListener("SIGINT", l);
		await Promise.resolve(worker?.close()).catch(() => {});
	}
});

test("a closer that throws SYNCHRONOUSLY, and an absent one, never strand the closers after them", { skip }, async () => {
	// The comment on that loop promised per-item isolation for "one failing or absent closer" long before the
	// code delivered it (issue #295): `Promise.resolve(c.close?.())` does not catch a SYNCHRONOUS throw, and
	// `c.close` on a null entry throws before `Promise.resolve` is even reached. Either escaped the `.map()`
	// callback, rejected the shutdown, and skipped the `process.exit(0)` after it -- so every closer past the
	// bad one never ran, including `registry.close()`, the DEL that keeps a stopped host from lingering as a
	// ghost peer for its full TTL. Both bad shapes are reachable: `registry` comes from an injected factory,
	// and the three live-edit file watchers now ride this same list.
	const origExit = process.exit;
	const beforeTerm = new Set(process.listeners("SIGTERM"));
	const beforeInt = new Set(process.listeners("SIGINT"));
	let closed = false;
	let exitCode = null;
	let worker;
	try {
		process.exit = (code) => {
			exitCode = code;
		};
		worker = mod.createWorker({
			connection: parseConnection("redis://127.0.0.1:1"),
			concurrency: 1,
			getSettings: () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, concurrency: 3 }),
			redis: {},
			deps: {},
			stopContainer: async () => {},
			// The good closer is LAST on purpose: it is only reached if neither bad entry stopped the loop.
			extraClosers: [
				{
					close: () => {
						throw new Error("a closer that fails before it returns a promise");
					},
				},
				null,
				{ close: async () => { closed = true; } },
			],
		});
		worker.on("error", () => {}); // swallow the connection-refused error against the dead port
		const shutdown = process.listeners("SIGTERM").find((l) => !beforeTerm.has(l));
		assert.ok(shutdown, "createWorker must register a SIGTERM shutdown handler");
		await assert.doesNotReject(() => shutdown(), "a bad closer must not reject the shutdown itself");
		assert.equal(closed, true, "the closer AFTER the bad ones must still run");
		assert.equal(exitCode, 0, "and the shutdown must still reach its own exit");
	} finally {
		process.exit = origExit;
		for (const l of process.listeners("SIGTERM")) if (!beforeTerm.has(l)) process.removeListener("SIGTERM", l);
		for (const l of process.listeners("SIGINT")) if (!beforeInt.has(l)) process.removeListener("SIGINT", l);
		await Promise.resolve(worker?.close()).catch(() => {});
	}
});

test("createWorker NAMES the BullMQ Worker when given one, and omits the option when not", { skip }, async () => {
	// Naming is what makes `getWorkers()` rows tell hosts apart -- bullmq appends `:w:<name>` to the client
	// name and `moveToActive` stamps `processedBy` onto each active job's hash. Conditional, so a bare
	// createWorker still builds a byte-identical options object.
	const base = {
		connection: parseConnection("redis://127.0.0.1:1"),
		concurrency: 1,
		getSettings: () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, concurrency: 3 }),
		redis: {},
		deps: {},
		stopContainer: async () => {}, // required: see the note at the first createWorker above
	};
	const beforeTerm = new Set(process.listeners("SIGTERM"));
	const beforeInt = new Set(process.listeners("SIGINT"));
	let named;
	let unnamed;
	try {
		named = mod.createWorker({ ...base, name: "host-a1" });
		named.on("error", () => {});
		assert.equal(named.opts.name, "host-a1");

		unnamed = mod.createWorker(base);
		unnamed.on("error", () => {});
		assert.ok(!("name" in unnamed.opts), "no name given, no name key -- the seam stays optional for a bare wiring, though start.mjs always supplies one");
	} finally {
		for (const l of process.listeners("SIGTERM")) if (!beforeTerm.has(l)) process.removeListener("SIGTERM", l);
		for (const l of process.listeners("SIGINT")) if (!beforeInt.has(l)) process.removeListener("SIGINT", l);
		await Promise.resolve(named?.close()).catch(() => {});
		await Promise.resolve(unnamed?.close()).catch(() => {});
	}
});

test("issue #1594: no job a worker takes, from the shared queue or its own, finishes with a rule that removes another's", { skip }, async () => {
	const beforeTerm = new Set(process.listeners("SIGTERM"));
	const beforeInt = new Set(process.listeners("SIGINT"));
	let worker;
	try {
		worker = mod.createWorker({ connection: parseConnection("redis://127.0.0.1:1"), concurrency: 1, getSettings: () => ({}), redis: {}, deps: {}, stopContainer: async () => {}, name: "mini3", hostQueue: "pi-jobs@mini3" });
		for (const w of [worker, worker.hostWorker]) {
			w.on("error", () => {});
			const job = w.createJob({ name: "local", data: "{}", opts: JSON.stringify({ attempts: 2, removeOnComplete: { age: 86_400 }, removeOnFail: { age: 604_800, count: 5000 } }), attemptsMade: 0 }, "local-1");
			assert.equal(job.id, "local-1");
			assert.deepEqual([job.opts.attempts, job.opts.removeOnComplete, job.opts.removeOnFail], [2, { age: 2_678_400, own: 86_400 }, { age: 2_678_400, own: 604_800 }], w.name);
			const bare = w.createJob({ name: "local", data: "{}", opts: "{}" }, "local-2").opts;
			assert.deepEqual([bare.removeOnComplete, bare.removeOnFail], [undefined, undefined], "a job with no rule gets none");
		}
	} finally {
		for (const l of process.listeners("SIGTERM")) if (!beforeTerm.has(l)) process.removeListener("SIGTERM", l);
		for (const l of process.listeners("SIGINT")) if (!beforeInt.has(l)) process.removeListener("SIGINT", l);
		await Promise.resolve(worker?.close()).catch(() => {});
		await Promise.resolve(worker?.hostWorker?.close()).catch(() => {});
	}
});

// The full BullMQ job object the processor hands to recordRun -- id/attemptsMade/name/data are the
// fields buildRecord (start.mjs) reads, so recordRun must receive `job`, not `job.data`.
const fakeJob = () => ({ id: "j1", attemptsMade: 0, name: "github", data: { kind: "github", repo: "o/r", flow: "fix", target: { type: "issue", number: 1 } } });
const isoRoundtrips = (s) => typeof s === "string" && new Date(s).toISOString() === s;

test("recordRun fires once on the SUCCESS (return) path with { job, result, startedAt, endedAt }", { skip }, async () => {
	const calls = [];
	const job = fakeJob();
	const processor = mod.makeProcessor({
		cancelJob: () => {},
		stopContainer: () => {},
		redis: { async incr() { return 1; }, async expire() {} },
		getSettings: () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, concurrency: 3 }),
		timeoutMs: 100000,
		recordRun: (rec) => calls.push(rec),
		deps: {
			mintToken: async () => "t",
			isDefaultBranchProtected: async () => true,
			prepareWorkspace: async () => ({}),
			runContainer: async () => ({ code: 0, aborted: false, turns: 3 }),
			cleanup: async () => {},
			comment: async () => {},
		},
	});

	const result = await processor(job, "tok", new AbortController().signal);

	assert.equal(calls.length, 1, "recordRun must fire exactly once");
	const rec = calls[0];
	assert.equal(rec.job, job, "recordRun receives the FULL job object, not job.data");
	assert.equal(rec.result, result, "recordRun.result is the runJob return value");
	assert.equal(rec.result.outcome, "completed");
	assert.equal(rec.error, undefined, "no error on the success path");
	assert.ok(isoRoundtrips(rec.startedAt), "startedAt is an ISO string");
	assert.ok(isoRoundtrips(rec.endedAt), "endedAt is an ISO string");
});

test("recordRun fires with { job, error } BEFORE an UnrecoverableError propagates (non-infra throw)", { skip }, async () => {
	const calls = [];
	const job = fakeJob();
	const boom = new Error("container boom");
	const processor = mod.makeProcessor({
		cancelJob: () => {},
		stopContainer: () => {},
		redis: { async incr() { return 1; }, async expire() {} },
		getSettings: () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, concurrency: 3 }),
		timeoutMs: 100000,
		recordRun: (rec) => calls.push(rec),
		deps: {
			mintToken: async () => "t",
			isDefaultBranchProtected: async () => true,
			prepareWorkspace: async () => ({}),
			runContainer: async () => { throw boom; },
			cleanup: async () => {},
			comment: async () => {},
		},
	});

	await assert.rejects(
		() => processor(job, "tok", new AbortController().signal),
		(e) => e.name === "UnrecoverableError",
		"a non-infra throw must surface as UnrecoverableError (no retry)",
	);
	assert.equal(calls.length, 1, "recordRun must fire before the throw propagates");
	const rec = calls[0];
	assert.equal(rec.job, job);
	assert.equal(rec.error, boom, "recordRun.error is the original thrown error, pre-wrap");
	assert.equal(rec.result, undefined, "no result on the throw path");
	assert.ok(isoRoundtrips(rec.startedAt) && isoRoundtrips(rec.endedAt), "both timestamps are ISO strings");
});

test("recordRun fires and the InfraRetry still propagates (retryable, not UnrecoverableError)", { skip }, async () => {
	const calls = [];
	const job = fakeJob();
	const processor = mod.makeProcessor({
		cancelJob: () => {},
		stopContainer: () => {},
		redis: { async incr() { return 1; }, async expire() {}, async decr() {} },
		getSettings: () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, concurrency: 3 }),
		timeoutMs: 100000,
		recordRun: (rec) => calls.push(rec),
		deps: {
			mintToken: async () => "t",
			isDefaultBranchProtected: async () => true,
			prepareWorkspace: async () => ({}),
			// exit 1 => runJob throws InfraRetry; the processor must rethrow it unwrapped so BullMQ retries.
			runContainer: async () => ({ code: 1, aborted: false, turns: 2 }),
			cleanup: async () => {},
			comment: async () => {},
		},
	});

	await assert.rejects(
		() => processor(job, "tok", new AbortController().signal),
		(e) => e instanceof InfraRetry,
		"an InfraRetry must propagate unwrapped (retryable), never become UnrecoverableError",
	);
	assert.equal(calls.length, 1, "recordRun must fire on the infra-retry path too");
	assert.equal(calls[0].job, job);
	assert.ok(calls[0].error instanceof InfraRetry, "recordRun.error is the InfraRetry");
});

test("an attempt its machine lost is asked about before anything says that the job ended, an earlier one too where nobody saw its container end (#1422)", { skip }, async () => {
	const { isFinalOutcome } = await import("../src/inbox-settle.mjs");
	for (const [made, container, says, want] of [
		[0, async () => ({ code: 125, aborted: false, detached: true }), { cause: "disk-full" }, { asked: [["container-detached", { asked: true }]], final: false, discarded: true, waits: true, noted: false }],
		[0, async () => ({ code: 125, aborted: false, detached: true }), null, { asked: [["container-detached", { asked: true }]], final: false, discarded: false, waits: "the queue's", noted: true }],
		[0, null, { cause: "disk-full" }, { asked: [], final: false, discarded: false, waits: "the queue's", noted: true }],
		[1, async () => ({ code: 125, aborted: false, detached: true }), { cause: "disk-full" }, { asked: [["container-detached", { asked: true }]], final: false, discarded: false, waits: true, noted: false }],
		[1, async () => ({ code: 125, aborted: false, detached: true }), null, { asked: [["container-detached", { asked: true }]], final: true, discarded: false, waits: false, noted: false }],
		[1, null, { cause: "disk-full" }, { asked: [["container-never-started", { asked: false }]], final: false, discarded: false, waits: true, noted: false }],
	]) {
		const asked = [], records = [];
		let discarded = false, noted = false, thrown;
		const job = { ...fakeJob(), attemptsMade: made, opts: { attempts: 2, backoff: { type: "fixed", delay: 60_000 } }, discard: () => { discarded = true; } };
		const processor = mod.makeProcessor({
			cancelJob: () => {}, stopContainer: () => {},
			redis: { async incr() { return 1; }, async expire() {}, async decr() {}, multi() { noted = true; throw new Error("not here"); } },
			getSettings: () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, concurrency: 3 }),
			timeoutMs: 100000,
			recordRun: ({ error }) => records.push(isFinalOutcome({ job, error })),
			deps: {
				mintToken: async () => "t", isDefaultBranchProtected: async () => true, cleanup: async () => {}, comment: async () => {},
				prepareWorkspace: async () => { if (container === null) throw new InfraRetry("no docker", { reason: "container-never-started" }); return {}; },
				runContainer: container,
				hostWait: async (_job, error, options) => { assert.equal(records.length, 0); asked.push([error.reason, options]); return says; },
			},
		});
		await assert.rejects(() => processor(job, "tok", new AbortController().signal), (e) => { thrown = e; return e instanceof InfraRetry; });
		assert.deepEqual({ asked, final: records[0], discarded, waits: made === 0 && thrown.hostWait === undefined ? "the queue's" : Boolean(thrown.hostWait), noted }, want);
	}
});

test("collectChain receives the REAL BullMQ job (id + data), not runJob's effectiveJob", { skip }, async () => {
	// runJob's own `job` is the effectiveJob (a spread of job.data, no `.id`/`.data`). collectChain
	// (outbox.mjs) needs the parent's real `.id` and `.data.kind`/`.data.chainDepth`, so makeProcessor must
	// inject the real wrapper -- mirroring the name/signal injection into runContainer. This locks that.
	let received;
	const job = { id: "local-parent-1", attemptsMade: 0, name: "local", data: { kind: "local", folder: "/p", chainDepth: 1 } };
	const processor = mod.makeProcessor({
		cancelJob: () => {},
		stopContainer: () => {},
		redis: { async incr() { return 1; }, async expire() {} },
		getSettings: () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, concurrency: 3 }),
		timeoutMs: 100000,
		deps: {
			mintToken: async () => "t",
			isDefaultBranchProtected: async () => true,
			prepareWorkspace: async () => ({ jobDir: "/j", workspace: "/p", outboxDir: "/j/outbox", sha: "s" }),
			runContainer: async () => ({ code: 0, aborted: false, turns: 1 }),
			collectChain: async (ctx) => {
				received = ctx;
				return { enqueued: 1, refused: 0 };
			},
			cleanup: async () => {},
			comment: async () => {},
		},
	});

	const result = await processor(job, "tok", new AbortController().signal);

	assert.equal(result.outcome, "completed");
	assert.equal(result.chainEnqueued, 1, "the completed result carries collectChain's enqueued count");
	assert.equal(received.job, job, "collectChain must receive the FULL BullMQ job (with .id/.data), not the effectiveJob");
	assert.equal(received.job.id, "local-parent-1");
	assert.equal(received.job.data.kind, "local");
	assert.equal(received.prepared.outboxDir, "/j/outbox", "prepared threads through to collectChain");
});

test("runContainer receives the real BullMQ job id as jobId, which names the live transcript stream (#643)", { skip }, async () => {
	let received;
	const job = { id: "repeat:sched:1700000000000", attemptsMade: 0, name: "github", data: { kind: "github", repo: "o/r" } };
	const processor = mod.makeProcessor({
		cancelJob: () => {},
		stopContainer: () => {},
		redis: { async incr() { return 1; }, async expire() {} },
		getSettings: () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, concurrency: 3 }),
		timeoutMs: 100000,
		deps: {
			mintToken: async () => "t",
			isDefaultBranchProtected: async () => true,
			prepareWorkspace: async () => ({ jobDir: "/j", workspace: "/j/w", sha: "s" }),
			runContainer: async (ctx) => ((received = ctx), { code: 0, aborted: false, turns: 1 }),
			cleanup: async () => {},
			comment: async () => {},
		},
	});
	await processor(job, "tok", new AbortController().signal);
	assert.equal(received.jobId, "repeat:sched:1700000000000", "the stream key and the run record key come from the same id");
});

test("prepareWorkspace receives (effectiveJob, token, { queueJobId: <real BullMQ job id> })", { skip }, async () => {
	// runJob's own `job` is the effectiveJob (a spread of job.data, no `.id`). prepare needs the real
	// wrapper's id to derive a cron job's scheduled-for instant from the deterministic
	// repeat:<id>:<millis> jobId (DES-CRON-VIA-BULLMQ-SCHEDULER), so makeProcessor must inject it as
	// `queueJobId` -- mirroring the collectChain injection above. This locks that.
	let received;
	const job = {
		id: "repeat:t:1758868620000",
		attemptsMade: 0,
		name: "local",
		data: { kind: "local", folder: "/p", trigger: { id: "t", pattern: "0 3 * * *" } },
	};
	const processor = mod.makeProcessor({
		cancelJob: () => {},
		stopContainer: () => {},
		redis: { async incr() { return 1; }, async expire() {} },
		getSettings: () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, concurrency: 3 }),
		timeoutMs: 100000,
		deps: {
			mintToken: async () => "t",
			isDefaultBranchProtected: async () => true,
			prepareWorkspace: async (j, t, opts) => {
				received = { job: j, token: t, opts };
				return { jobDir: "/j", workspace: "/p", sha: "s" };
			},
			runContainer: async () => ({ code: 0, aborted: false, turns: 1 }),
			cleanup: async () => {},
			comment: async () => {},
		},
	});

	const result = await processor(job, "tok", new AbortController().signal);

	assert.equal(result.outcome, "completed");
	// BOTH keys, not an exact-shape deepEqual on `{ queueJobId }` alone. That assertion is what let a real
	// defect live: the wrapper REPLACED runJob's third argument instead of extending it, so `piVersion`
	// never arrived, `readCanonical`'s `if (piVersion === null) return COLD("pi-version-changed")` fired on
	// every job, and every `run.resume` cold-started while reporting success -- with this test green,
	// because it pinned the replaced shape as correct.
	assert.equal(received.opts.queueJobId, "repeat:t:1758868620000", "the real wrapper's id reaches prepare as queueJobId");
	assert.ok("piVersion" in received.opts, "and runJob's own options survive the wrapper (REQ-RESUMABLE-SESSION)");
	assert.notEqual(received.job, job, "prepare receives the effectiveJob (a spread of job.data), not the raw wrapper");
	assert.equal(received.job.kind, "local");
	assert.deepEqual(received.job.trigger, { id: "t", pattern: "0 3 * * *" }, "the cron-only trigger data field rides the effectiveJob");
	assert.equal(received.token, null, "an unflagged local job stays tokenless");
});

test("a schedule's run due after its automation was switched off here is refused before anything is spent, though it was queued before (#1359)", { skip }, async () => {
	const { makeCheckSwitchedOff, makeSwitchedOffSince } = await import("../src/triggers-file.mjs");
	const at = Date.parse("2026-12-15T10:00:00.000Z");
	const entry = { on: { type: "cron", id: "nightly", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/srv/docs", flow: "docs", task: "Update the docs" } };
	const ran = [];
	const run = async (off, due) => {
		const fs = { readFileSync: () => JSON.stringify({ ...(off && { version: 21 }), triggers: [{ ...entry, ...(off && { off: true }) }] }), statSync: () => ({ mtimeMs: at, ctimeMs: at }) };
		const processor = mod.makeProcessor({
			cancelJob: () => {},
			stopContainer: () => {},
			redis: { async incr() { ran.push("budget"); return 1; }, async expire() {} },
			getSettings: () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, concurrency: 3 }),
			timeoutMs: 100000,
			now: () => at,
			deps: {
				checkSwitchedOff: makeCheckSwitchedOff({ since: makeSwitchedOffSince({ triggersPath: "/t.json", fs }) }),
				isDefaultBranchProtected: async () => true,
				prepareWorkspace: async () => ({}),
				runContainer: async () => { ran.push("container"); return { code: 0, aborted: false, turns: 1 }; },
				cleanup: async () => {},
				comment: async () => {},
			},
		});
		const job = { id: `repeat:nightly:${due}`, timestamp: at - 3_600_000, attemptsMade: 0, name: "local", data: { ...entry.run, trigger: { id: "nightly", pattern: "0 3 * * *" } } };
		const result = await processor(job, "tok", new AbortController().signal);
		return [result.outcome, result.reason ?? null, ran.splice(0)];
	};
	assert.deepEqual(await run(true, at + 3_600_000), ["policy", "automation-off", []]);
	assert.deepEqual(await run(true, at - 60_000), ["completed", null, ["budget", "container"]], "due before the switch");
	assert.deepEqual(await run(false, at + 3_600_000), ["completed", null, ["budget", "container"]]);
});

test("checkOnceSpent receives (effectiveJob, { queueJobId: <real BullMQ job id> })", { skip }, async () => {
	// runJob's own `job` is the effectiveJob (a spread of job.data, no `.id`), and the one-shot check
	// needs the REAL wrapper's id to excuse this delivery's own earlier attempt -- without it, attempt
	// two of the delivery that spent the trigger reads its own mark as foreign and attempts:2 silently
	// becomes attempts:1. makeProcessor must inject it, mirroring prepareWorkspace's queueJobId
	// injection above. This locks that.
	let received;
	const job = {
		id: "gh-42-1699999",
		attemptsMade: 1,
		name: "github",
		data: { kind: "github", repo: "o/r", flow: "deploy", target: { type: "issue", number: 40 }, trigger: { matched: { index: 1, type: "issue", action: "closed", number: 40, once: true } } },
	};
	const processor = mod.makeProcessor({
		cancelJob: () => {},
		stopContainer: () => {},
		redis: { async incr() { return 1; }, async expire() {} },
		getSettings: () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, concurrency: 3 }),
		timeoutMs: 100000,
		deps: {
			checkOnceSpent: async (j, opts) => {
				received = { job: j, opts };
				return { ok: true };
			},
			mintToken: async () => "t",
			isDefaultBranchProtected: async () => true,
			prepareWorkspace: async () => ({}),
			runContainer: async () => ({ code: 0, aborted: false, turns: 1 }),
			cleanup: async () => {},
			comment: async () => {},
		},
	});

	const result = await processor(job, "tok", new AbortController().signal);

	assert.equal(result.outcome, "completed");
	assert.deepEqual(received.opts, { queueJobId: "gh-42-1699999" }, "the real wrapper's id reaches the check as queueJobId");
	assert.notEqual(received.job, job, "the check receives the effectiveJob (a spread of job.data), not the raw wrapper");
	assert.equal(received.job.kind, "github");
	assert.equal(received.job.trigger.matched.once, true, "the matched one-shot facts ride the effectiveJob");
	assert.equal(received.job.id, undefined, "the effectiveJob has no id of its own -- that is why the injection exists");
});

// End-to-end money-path acceptance: compose the REAL recordRun = writeRecord(buildRecord(...)) over a
// fake fs and drive makeProcessor per outcome, asserting the SERIALIZED bytes. This is the only place
// the whole record path (processor wrapper -> buildRecord -> writeRecord) is exercised end-to-end, so
// it is where "the record path never breaks the retry contract" is actually proven, not asserted piece
// by piece. writeThrows models a real ENOSPC/EACCES from writeFileSync so (c)/(c2) exercise the
// never-throw writer THROUGH makeProcessor, not a stub of it. The writer puts the bytes in a temporary file beside the
// record and renames it over `<jobId>.json` (issue #761), so `writes` holds what a RENAME landed, by its final path.
function makeRealRecordRun({ writeThrows = false } = {}) {
	const writes = [];
	const pending = new Map();
	const fakeFs = {
		mkdirSync: () => {},
		writeFileSync: (path, data, options) => {
			if (writeThrows) throw new Error("ENOSPC");
			assert.equal(options?.flag, "wx", "the record's own path is never written directly");
			pending.set(path, data);
		},
		renameSync: (from, to) => {
			assert.ok(to.endsWith(".json") && from.startsWith(`${to}.`) && from.endsWith(".tmp"), "renamed from a temporary file beside the record");
			writes.push({ path: to, data: pending.get(from) });
			pending.delete(from);
		},
		unlinkSync: (path) => pending.delete(path),
	};
	const writeRecord = makeRecordWriter({ logsDir: "/logs", fs: fakeFs, log: () => {} });
	// The default venue is passed exactly as start.mjs's closure passes it (#277).
	const recordRun = (a) => writeRecord(buildRecord({ ...a, defaultBackend: "local" }));
	return { recordRun, writes };
}

// The full BullMQ job wrapper carrying user-authored PII (title/body) the record must never serialise.
// trigger.matched rides along so (a) can prove the attribution SPLIT end-to-end: index/type persist,
// the collaborator-applied label never does (INT-RUN-HISTORY-FILE-CONTRACT, issue #54).
const secretJob = (id = "j1") => ({
	id,
	attemptsMade: 0,
	name: "github",
	data: {
		kind: "github",
		repo: "o/r",
		flow: "fix",
		target: { type: "issue", number: 1, title: "SECRET_T", body: "SECRET_B" },
		trigger: { kind: "issues", matched: { index: 0, type: "label", label: "SECRET_LABEL" } },
	},
});

// A processor wired to the real recordRun. `runContainer`/`redis` are overridable so the infra-exit
// paths (b)/(c2) reuse the same construction with a different container exit.
function realRecordProcessor(recordRun, { runContainer, redis, containerName } = {}) {
	return mod.makeProcessor({
		cancelJob: () => {},
		stopContainer: () => {},
		...(containerName ? { containerName } : {}),
		redis: redis ?? { async incr() { return 1; }, async expire() {}, async decr() {} },
		getSettings: () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, concurrency: 3 }),
		timeoutMs: 100000,
		recordRun,
		deps: {
			mintToken: async () => "t",
			isDefaultBranchProtected: async () => true,
			prepareWorkspace: async () => ({}),
			runContainer: runContainer ?? (async () => ({ code: 0, aborted: false, turns: 3 })),
			cleanup: async () => {},
			comment: async () => {},
			log: () => {},
		},
	});
}

test("(a) completed run: real writer serialises a PII-free record to <jobId>.json", { skip }, async () => {
	const { recordRun, writes } = makeRealRecordRun();
	const job = secretJob("j1");
	const processor = realRecordProcessor(recordRun);

	await processor(job, "tok", new AbortController().signal);

	assert.equal(writes.length, 1, "exactly one record is written on the success path");
	assert.equal(writes[0].path, join("/logs", "j1.json"), "path is the sanitized <jobId>.json under logsDir");
	const rec = JSON.parse(writes[0].data);
	assert.equal(rec.outcome, "completed");
	assert.equal(rec.target, "o/r#1", "GitHub target is repo#issue, never the payload text");
	assert.equal(rec.exitCode, 0);
	assert.equal(rec.turns, 3);
	assert.equal(rec.budgetReserved, true);
	// The usage-ledger trio (INT-RUN-HISTORY-FILE-CONTRACT) rides the serialized bytes end-to-end:
	// provider/model are the HOST-effective values the overlay fill resolved (here the settings, since
	// the job data names none), and usage is null-defaulted -- this container reported no ledger, and
	// null-with-the-key-present is the contract's normal case, not an error.
	assert.equal("usage" in rec && "provider" in rec && "model" in rec, true, "the record carries all three additive keys");
	assert.equal(rec.provider, "anthropic", "provider is the overlay-resolved host fact, never a container string");
	assert.equal(rec.model, "m");
	assert.equal(rec.usage, null);
	// Trigger attribution rides the serialized bytes end-to-end, split exactly as the contract says:
	// the integer and the enum persist, the collaborator-applied label does not.
	assert.equal(rec.triggerIndex, 0, "matched.index persists, and index 0 is 0, never null");
	assert.equal(rec.triggerType, "label");
	// The venue rides the serialized bytes end to end (#277): a trigger naming none records the default it
	// resolved to, never an absent key.
	assert.equal(rec.backend, "local");
	// buildRecord reads only stable non-PII fields, so the serialized bytes carry neither title nor body.
	assert.equal(writes[0].data.includes("SECRET_T"), false, "issue title must not leak into the record bytes");
	assert.equal(writes[0].data.includes("SECRET_B"), false, "issue body must not leak into the record bytes");
	assert.equal(writes[0].data.includes("SECRET_LABEL"), false, "the matched label must not leak into the record bytes");
});

test("(a2) a venue this worker never built is refused AND recorded, not retried as an infra failure (#277)", { skip }, async () => {
	// The container name comes from the REAL registry, as start.mjs wires it, and that registry holds only
	// `local`. Its `containerName` throws for `far` -- a job a newer producer enqueued for a venue this build
	// does not know -- and that throw used to skip runJob and every recordRun: no record, no refusal, a retry.
	const local = {
		name: "local",
		runContainer: async () => ({ code: 0 }),
		imagePreflight: async () => ({}),
		egressPreflight: async () => ({}),
		stopContainer: async () => {},
		reap: async () => ({ reaped: true }),
		listJobContainers: async () => [],
		containerGone: async () => true,
		neverStartedExits: [125, 126, 127],
		containerName: (id) => `pi-job-${id}`,
	};
	const registry = makeBackendRegistry({ bundles: [local], defaultName: "local" });
	assert.throws(() => registry.containerName({ id: "j-far", backend: "far" }), /no backend named "far"/, "the precondition: the registry refuses the name");

	const { recordRun, writes } = makeRealRecordRun();
	const job = secretJob("j-far");
	job.data.backend = "far";
	let ran = false;
	const processor = realRecordProcessor(recordRun, {
		containerName: registry.containerName,
		runContainer: async () => ((ran = true), { code: 0, aborted: false, turns: 1 }),
	});

	const res = await processor(job, "tok", new AbortController().signal);

	assert.equal(res.reason, "backend-unblessed");
	assert.equal(ran, false, "refused before any container");
	assert.equal(writes.length, 1);
	const rec = JSON.parse(writes[0].data);
	assert.equal(rec.outcome, "policy");
	assert.equal(rec.backend, "far", "the one fact the refusal is about; the default would claim a venue the registry never chose");
});

test("(a3) a REGISTERED venue whose containerName throws is not swallowed: nothing is reserved and nothing runs (#277)", { skip }, async () => {
	// The pickup catch is for the registry's refusal of an unheld venue ONLY. A broken adapter's own throw
	// caught there would run the job under a null container name that the timeout could not stop by name.
	const broken = {
		name: "local",
		runContainer: async () => ({ code: 0 }),
		imagePreflight: async () => ({}),
		egressPreflight: async () => ({}),
		stopContainer: async () => {},
		reap: async () => ({ reaped: true }),
		listJobContainers: async () => [],
		containerGone: async () => true,
		neverStartedExits: [125, 126, 127],
		containerName: () => {
			throw new Error("adapter: cannot name this job");
		},
	};
	const registry = makeBackendRegistry({ bundles: [broken], defaultName: "local", blessed: ["local"] });
	const { recordRun } = makeRealRecordRun();
	let ran = false;
	let reserved = 0;
	const processor = realRecordProcessor(recordRun, {
		containerName: registry.containerName,
		runContainer: async () => ((ran = true), { code: 0, aborted: false, turns: 1 }),
		redis: { async incr() { reserved++; return 1; }, async expire() {}, async decr() {} },
	});
	await assert.rejects(() => processor(secretJob("j-broken"), "tok", new AbortController().signal), /adapter: cannot name this job/);
	assert.equal(ran, false, "no container starts under a name nothing could stop");
	assert.equal(reserved, 0, "and no budget is reserved for it");
});

test("(b) infra exit 1: a failed record is written on the catch path BEFORE InfraRetry rethrows", { skip }, async () => {
	const { recordRun, writes } = makeRealRecordRun();
	const job = secretJob("j1");
	const processor = realRecordProcessor(recordRun, { runContainer: async () => ({ code: 1, aborted: false, turns: 2 }) });

	await assert.rejects(
		() => processor(job, "tok", new AbortController().signal),
		(e) => e.name === "InfraRetry",
		"exit 1 must surface as the retryable InfraRetry",
	);
	assert.equal(writes.length, 1, "the record is written before the rethrow");
	const rec = JSON.parse(writes[0].data);
	assert.equal(rec.outcome, "failed", "the error path records outcome=failed");
	assert.equal(rec.exitCode, 1);
});

test("(c) try-path writer failure NEVER converts a completed run into a failure/retry", { skip }, async () => {
	const { recordRun, writes } = makeRealRecordRun({ writeThrows: true });
	const job = secretJob("j1");
	const processor = realRecordProcessor(recordRun);

	// A throwing writer on the success path must be swallowed by writeRecord: no throw, no
	// UnrecoverableError, and the processor resolves to the same completed result a healthy run yields.
	const result = await processor(job, "tok", new AbortController().signal);

	assert.equal(result.outcome, "completed");
	assert.equal(result.exitCode, 0);
	assert.equal(result.turns, 3);
	assert.equal(result.budgetReserved, true);
	assert.equal(writes.length, 0, "the throwing writer recorded nothing");
});

test("(c2) catch-path writer failure still propagates the retryable InfraRetry unswallowed", { skip }, async () => {
	const { recordRun, writes } = makeRealRecordRun({ writeThrows: true });
	const job = secretJob("j1");
	const processor = realRecordProcessor(recordRun, { runContainer: async () => ({ code: 1, aborted: false, turns: 2 }) });

	await assert.rejects(
		() => processor(job, "tok", new AbortController().signal),
		(e) => e.name === "InfraRetry",
		"a writer failure on the catch path must not swallow the retryable error",
	);
	assert.equal(writes.length, 0, "the throwing writer recorded nothing");
});

test("(d) a colon-bearing scheduled id sanitizes in the filename but stays raw in the body", { skip }, async () => {
	const { recordRun, writes } = makeRealRecordRun();
	const job = secretJob("repeat:sched:123");
	const processor = realRecordProcessor(recordRun);

	await processor(job, "tok", new AbortController().signal);

	assert.equal(writes[0].path, join("/logs", "repeat_sched_123.json"), "colon (illegal on NTFS) collapses to _ in the filename");
	assert.equal(JSON.parse(writes[0].data).jobId, "repeat:sched:123", "the record body keeps the raw id");
});

test("(e) a burst of distinct ids writes one distinct file each through the same writer", { skip }, async () => {
	const { recordRun, writes } = makeRealRecordRun();
	const processor = realRecordProcessor(recordRun);

	for (const id of ["j1", "j2", "j3"]) {
		await processor(secretJob(id), "tok", new AbortController().signal);
	}

	assert.equal(writes.length, 3, "one record per job, none dropped or collided");
	const paths = writes.map((w) => w.path);
	assert.equal(new Set(paths).size, 3, "the three paths are distinct");
	assert.ok(paths.includes(join("/logs", "j1.json")));
	assert.ok(paths.includes(join("/logs", "j2.json")));
	assert.ok(paths.includes(join("/logs", "j3.json")));
});

test("createWorker REFUSES a wiring with no stopContainer, rather than failing 30 minutes in (#227)", async () => {
	// `stopContainer` is the only thing that enforces REQ-JOB-TIMEOUT-30M, and it is what the backend table
	// declares as `abortable: enforced`. A wiring that omitted it used to be accepted silently: the throw
	// then landed inside an AbortSignal listener, where it surfaces as an uncaughtException and takes the
	// whole worker process down mid-job, killing every other in-flight job on the host. Losing the kill for
	// one job is bad; losing the process is worse. Two call sites in THIS file omitted it and stayed green,
	// because neither ever aborts.
	const mod = await import("../src/index.mjs");
	assert.throws(
		() => mod.createWorker({ connection: parseConnection("redis://127.0.0.1:1"), concurrency: 1, getSettings: () => ({}), redis: {}, deps: {} }),
		/stopContainer is required -- it is the only thing that enforces the 30-minute job timeout/,
	);
});

test("an abort whose stop does NOT take still frees the slot, and says so (#227)", async () => {
	// The hole this closes: `makeRunContainer`'s promise settles only on the docker child's close or error,
	// and nothing else ends that await -- so a stop that does not take (an unreachable daemon, a bundle
	// whose stop is a no-op) left the container running, `docker run` never exiting, and the processor
	// awaiting FOREVER. An active job renewing its lock, holding its in-flight slot, its host slot, its
	// scope lease and its budget reservation, with nothing in the log and nothing in the record.
	// REQ-JOB-TIMEOUT-30M's Acceptance says "the slot is freed", and it was not.
	const mod = await import("../src/index.mjs");
	const logs = [];
	const controller = new AbortController();
	// A runContainer that never settles, which is exactly what a live container looks like to the worker.
	const never = new Promise(() => {});
	const bounded = mod.__boundAfterAbortForTests(never, controller.signal, { id: "j1" }, (event, fields) => logs.push([event, fields]));
	controller.abort();
	// The grace timer is unref'd on purpose (the worker must be able to exit with only this wait left), and `never`
	// holds nothing, so run alone this test's loop empties before the 0 ms grace fires and node:test cancels it as
	// still pending; in the full file it passed only on whatever handle another test happened to leave alive.
	const keepAlive = setInterval(() => {}, 1000);
	let out;
	try {
		out = await bounded;
	} finally {
		clearInterval(keepAlive);
	}
	assert.equal(out.aborted, true, "classified as an abort, so the processor treats it as POLICY and does not retry");
	assert.equal(out.code, 137, "the same shape a killed container returns, so nothing downstream needs to know the difference");
	assert.equal(logs[0][0], "stop_did_not_take", "a host whose daemon ignores a stop is a fact an operator must learn somewhere");
	assert.equal(logs[0][1].job, "j1");
});

test("giving up on a container whose stop did not take finishes its live publisher, before the job dir goes (#644)", { skip }, async () => {
	// The hole: the publisher (and so the progress key's heartbeat) ended only on the CLI child's close or error, which
	// never comes for this container, so the key was rewritten as running for its whole 7-day window.
	const order = [];
	const finished = [];
	const ac = new AbortController();
	const processor = mod.makeProcessor({
		cancelJob: () => {},
		stopContainer: () => {},
		redis: { async incr() { return 1; }, async expire() {} },
		getSettings: () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, concurrency: 3 }),
		abortGraceMs: 0,
		timeoutMs: 100000,
		recordRun: () => order.push("record"),
		deps: {
			mintToken: async () => "t",
			isDefaultBranchProtected: async () => true,
			prepareWorkspace: async () => ({ workspaceDir: "/w", jobDir: "/j" }),
			runContainer: async ({ onLive }) => {
				onLive(async (outcome) => {
					await new Promise((r) => setTimeout(r, 5));
					finished.push(outcome);
					order.push("finish");
				});
				ac.abort("job-timeout-30m");
				return new Promise(() => {});
			},
			cleanup: async () => order.push("cleanup"),
			comment: async () => {},
		},
	});
	const result = await processor({ id: "j3", data: { kind: "github", repo: "o/r", target: { number: 1 } } }, "tok", ac.signal);
	assert.equal(result.outcome, "policy");
	assert.deepEqual(finished, ["unknown"], "ended once, with the outcome nothing observed");
	assert.equal(order[0], "finish", "awaited before the processor records or removes the job directory");
});

test("a stop that DOES take settles normally and logs nothing about the grace (#227)", async () => {
	const mod = await import("../src/index.mjs");
	const logs = [];
	const controller = new AbortController();
	const bounded = mod.__boundAfterAbortForTests(Promise.resolve({ code: 137, aborted: true }), controller.signal, { id: "j2" }, (e) => logs.push(e));
	controller.abort();
	assert.deepEqual(await bounded, { code: 137, aborted: true });
	assert.deepEqual(logs, [], "the bound is a backstop, not a second code path");
});

test("the abort resolves the venue from job.DATA, not the BullMQ wrapper (#227)", async () => {
	// The bug this pins shipped: `onAbort` passed the BullMQ `Job` -- whose own keys are `id` and `data` --
	// to a registry that reads `job.backend`. So the venue was ALWAYS undefined, resolution fell to
	// `?? defaultName`, and every abort went to the default backend. The fail-closed throw could never fire,
	// because "names nothing" is exactly the case it permits, so there was no signal at all: `docker stop`
	// on a host that never held the container, rejecting into a log line while the real one kept running and
	// kept spending -- and the local reaper cannot see a remote venue's containers either.
	//
	// `runContainer` and the two preflights dispatched correctly the whole time, because `runJob` is handed
	// `effectiveJob`, a spread of `job.data`. That asymmetry is what hid it.
	const mod = await import("../src/index.mjs");
	let seen = null;
	const processor = mod.makeProcessor({
		cancelJob: () => {},
		stopContainer: (name, forJob) => (seen = { name, backend: forJob?.backend }),
		containerName: (forJob) => `pi-job-${forJob?.id}-${forJob?.backend ?? "default"}`,
		redis: { async incr() { return 1; }, async expire() {} },
		getSettings: () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, concurrency: 3 }),
		timeoutMs: 100000,
		deps: {
			log: () => {},
			// `far` has to be blessed, or the pre-spend gate refuses it before the abort is ever armed --
			// which is itself the right behaviour, and is why this test has to opt in.
			blessedBackends: ["local", "far"],
			imagePreflight: async () => ({}),
			runContainer: async ({ signal }) =>
				new Promise((resolve) => {
					signal.addEventListener("abort", () => resolve({ code: 137, aborted: true, turns: null, tokens: null, session: null, usage: null, context: null }), { once: true });
				}),
			prepareWorkspace: async () => ({ jobDir: "/j", workspace: "/w" }),
			cleanup: async () => {},
			comment: async () => {},
		},
		recordRun: () => {},
	});
	const controller = new AbortController();
	const job = { id: "j9", data: { id: "j9", kind: "local", folder: "/p", flow: "f", task: "t", backend: "far" } };
	const run = processor(job, "tok", controller.signal);
	await new Promise((r) => setImmediate(r));
	controller.abort();
	await run.catch(() => {});
	assert.equal(seen?.backend, "far", "the abort must reach the venue the trigger named, not the default");
	assert.match(seen?.name ?? "", /-far$/, "and the NAME must be built by that same venue");
});

test("the prepareWorkspace wrapper EXTENDS runJob's options instead of replacing them (#227)", async () => {
	// The bug this pins made every `run.resume` cold-start on every wired worker, silently. `runJob` calls
	// `prepareWorkspace(job, token, { piVersion })`, and the wrapper passed only `{ queueJobId }` -- so
	// `piVersion` arrived undefined, defaulted to null, and `readCanonical`'s pi-version gate is
	// `if (piVersion === null) return COLD("pi-version-changed")`. The stamp `promoteSession` wrote was
	// correct the whole time; the comparison never happened. REQ-RESUMABLE-SESSION was inert.
	//
	// It survived because the processor tests inject `prepareWorkspace` directly and never reach this
	// wrapper -- so the assertion has to be on what the WRAPPER forwards, not on what runJob passes.
	const mod = await import("../src/index.mjs");
	let opts = null;
	const processor = mod.makeProcessor({
		cancelJob: () => {},
		stopContainer: async () => {},
		redis: { async incr() { return 1; }, async expire() {} },
		getSettings: () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, concurrency: 3 }),
		timeoutMs: 100000,
		deps: {
			log: () => {},
			// The image declares a version; the processor threads it into prepareWorkspace's options.
			imagePreflight: async () => ({ piVersion: "1.2.3" }),
			prepareWorkspace: async (_j, _t, o) => {
				opts = o;
				throw new Error("stop here");
			},
			comment: async () => {},
			cleanup: async () => {},
		},
		recordRun: () => {},
	});
	await processor({ id: "j1", data: { id: "j1", kind: "local", folder: "/p", flow: "f", task: "t" } }, "tok", new AbortController().signal).catch(() => {});
	assert.equal(opts?.piVersion, "1.2.3", "the image's pi version must survive the wrapper, or no session ever resumes");
	assert.equal(opts?.queueJobId, "j1", "and the wrapper's own injection is still there");
});

test("issue #596, phase 2: createWorker builds ONE host budget, ticks it off the job path, and stops the tick on shutdown", { skip }, async () => {
	const origExit = process.exit;
	const beforeTerm = new Set(process.listeners("SIGTERM"));
	const beforeInt = new Set(process.listeners("SIGINT"));
	let reads = 0;
	let worker;
	try {
		process.exit = () => {};
		worker = mod.createWorker({
			connection: parseConnection("redis://127.0.0.1:1"),
			concurrency: 1,
			getSettings: () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, concurrency: 3 }),
			redis: {},
			deps: {},
			stopContainer: async () => {},
			hostBudget: { settings: { memory: { mode: "auto" }, cpus: { mode: "auto" }, reserveMemory: { mode: "auto" }, reserveCpus: { mode: "auto" } }, readFacts: async () => (reads++, { memTotalMiB: 16384, hostCpus: 4 }), tickMs: 5 },
		});
		worker.on("error", () => {});
		assert.ok(worker.hostBudget, "built, with a single queue too");
		await worker.hostBudget.ready;
		assert.deepEqual(worker.hostBudget.current(), { memMiB: 16384 - 1638, cpuCenti: 300 });
		// the job count is the budget's third dimension, against the worker's live concurrency (1 here).
		assert.equal(worker.hostBudget.gate({ id: "a", size: { memMiB: 512, cpuCenti: 25 } }).admitted, true);
		assert.equal(worker.hostBudget.gate({ id: "b", size: { memMiB: 512, cpuCenti: 25 } }).why, "count", "memory and CPU are free; the count is not");
		worker.hostBudget.release("a");
		worker.hostBudget.forget("b");
		await new Promise((r) => setTimeout(r, 60));
		assert.ok(reads >= 3, `the tick re-reads the facts (${reads} reads)`);
		const shutdown = process.listeners("SIGTERM").find((l) => !beforeTerm.has(l));
		await shutdown();
		const after = reads;
		await new Promise((r) => setTimeout(r, 40));
		assert.ok(reads <= after + 1, "stopped with the worker");
	} finally {
		process.exit = origExit;
		for (const l of process.listeners("SIGTERM")) if (!beforeTerm.has(l)) process.removeListener("SIGTERM", l);
		for (const l of process.listeners("SIGINT")) if (!beforeInt.has(l)) process.removeListener("SIGINT", l);
		await Promise.resolve(worker?.close()).catch(() => {});
	}
});

// Issue #761: the settled record's `dollars.reservedIn.valkey` is the tag of the Valkey createWorker's own connection
// dials (`valkeyEndpointTag(connection)`), the value doctor's `dollars.window-reset` computes from the same URL. Without
// it no record says where it was charged, and the check never fires. Driven through the processor createWorker hands
// BullMQ's Worker (read back as the Worker keeps it), with the real record writer. The window is the real clock's day; only
// the tag is asserted, which no instant changes.
test("createWorker's settled record carries reservedIn.valkey, the tag of the connection it was built with", { skip }, async () => {
	const store = new Map();
	const held = (k) => store.get(k) ?? 0;
	const redis = {
		async incr(k) { store.set(k, held(k) + 1); return held(k); },
		async decr(k) { store.set(k, held(k) - 1); return held(k); },
		async incrby(k, n) { store.set(k, held(k) + n); return held(k); },
		async decrby(k, n) { store.set(k, held(k) - n); return held(k); },
		async eval(_script, _n, k, delta) {
			if (!store.has(k)) return [1, 0];
			store.set(k, Math.max(0, held(k) + Number(delta)));
			return [0, held(k)];
		},
		async expire() {},
		async get() { return null; },
	};
	const { recordRun, writes } = makeRealRecordRun();
	// A database other than 0, so the tag is this connection's and not the default address's.
	const connection = parseConnection("redis://127.0.0.1:1/3");
	const beforeTerm = new Set(process.listeners("SIGTERM"));
	const beforeInt = new Set(process.listeners("SIGINT"));
	let worker;
	try {
		worker = mod.createWorker({
			connection,
			concurrency: 1,
			// A daily dollar cap and a per-job cap: the job reserves in the deployment's day window.
			getSettings: () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, concurrency: 3, dailyCostUsd: 10, maxCostUsd: 2 }),
			redis,
			deps: { mintToken: async () => "t", isDefaultBranchProtected: async () => true, prepareWorkspace: async () => ({}), runContainer: async () => ({ code: 0, aborted: false, turns: 3 }), cleanup: async () => {}, comment: async () => {}, log: () => {} },
			recordRun,
			stopContainer: async () => {},
		});
		worker.on("error", () => {});
		assert.equal(typeof worker.processFn, "function", "the processor createWorker handed BullMQ's Worker");
		await worker.processFn(secretJob("j-tag"), "tok", new AbortController().signal);
		assert.equal(writes.length, 1);
		const { dollars } = JSON.parse(writes[0].data);
		assert.equal(dollars.settledMicros, 2_000_000, "the floor: no meter, so the reservation is charged");
		assert.equal(dollars.reservedIn.valkey, valkeyEndpointTag(connection));
		assert.match(dollars.reservedIn.valkey, /^[0-9a-f]{16}$/);
		assert.notEqual(dollars.reservedIn.valkey, valkeyEndpointTag(parseConnection("redis://127.0.0.1:1")), "database 3's tag, not database 0's");
	} finally {
		for (const l of process.listeners("SIGTERM")) if (!beforeTerm.has(l)) process.removeListener("SIGTERM", l);
		for (const l of process.listeners("SIGINT")) if (!beforeInt.has(l)) process.removeListener("SIGINT", l);
		await Promise.resolve(worker?.close()).catch(() => {});
	}
});

// Issue #1023: a named worker runs two processors, one per queue, over one set of slots. What it remembers of the jobs
// waiting for a busy scope has to be one memory as well: with one per processor a scope had two cadences, and a take on
// one queue left the other queue's waiters asking at the ceiling. Driven through the processors createWorker hands
// BullMQ's Workers (read back as each Worker keeps its own), on `Date.now` moved by the test, which is the clock a
// processor reads when createWorker builds it.
test("createWorker gives the processors of both its queues one memory of the jobs waiting for a scope (#1023)", { skip }, async (t) => {
	const { makeInFlight, parseScopedLimits } = await import("../src/scoped-limits.mjs");
	const NOW = Date.UTC(2026, 7, 29, 12, 0);
	const S = 1000;
	const hostQueue = "pi-jobs@mini1";
	const limits = parseScopedLimits(JSON.stringify({ version: 2, limits: [{ scope: "project:shop", concurrent: 1 }] }), "sl.json");
	const projects = [{ id: "shop", members: ["/srv/shop-a", "github:acme/web"] }];
	const jobOf = (id, queueName, data) => {
		const moves = [];
		return { job: { id, queueName, attemptsMade: 0, name: data.kind, data, moveToDelayed: async (ts) => moves.push(ts) }, moves };
	};
	const inFlight = makeInFlight();
	const logs = [];
	const beforeTerm = new Set(process.listeners("SIGTERM"));
	const beforeInt = new Set(process.listeners("SIGINT"));
	let worker;
	t.mock.timers.enable({ apis: ["Date"], now: NOW });
	/** One pickup at `at` that a gate defers: how far out the job was moved. */
	const deferredAt = async (processFn, spy, at) => {
		t.mock.timers.setTime(at);
		await assert.rejects(() => processFn(spy.job, "tok", new AbortController().signal), (e) => e.name === "DelayedError");
		return spy.moves.at(-1) - at;
	};
	try {
		worker = mod.createWorker({
			connection: parseConnection("redis://127.0.0.1:1"),
			name: "mini1",
			hostQueue,
			concurrency: 1,
			getSettings: () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, concurrency: 3 }),
			redis: { async incr() { return 1; }, async decr() { return 0; }, async expire() {} },
			inFlight,
			scopedLimits: () => limits,
			projects: () => projects,
			deps: { log: (event, fields) => logs.push({ event, fields }) },
			stopContainer: async () => {},
		});
		worker.on("error", () => {});
		worker.hostWorker.on("error", () => {});
		assert.notEqual(worker.hostWorker.processFn, worker.processFn, "a processor per queue");
		assert.ok(inFlight.tryAcquire("project:shop", 1), "the project's one slot is held");
		// A local run of the project waits on the host queue: ten deferrals of 5s, so the slot has been waited for 50s.
		const local = jobOf("c-1", hostQueue, { kind: "local", folder: "/srv/shop-a", flow: "tidy", task: "t" });
		for (let at = NOW; at < NOW + 50 * S; at += 5 * S) assert.equal(await deferredAt(worker.hostWorker.processFn, local, at), 5 * S);
		// A forge job of the project then arrives on the shared queue, through the other processor.
		const forge = jobOf("f-1", "pi-jobs", { kind: "github", repo: "acme/web", target: { number: 1 }, flow: "fix", trigger: { deliveryId: "f-1", sender: { id: 1 } } });
		assert.equal(await deferredAt(worker.processFn, forge, NOW + 52 * S), 10 * S, "the slot's delay, not a first 5s of the shared queue's own");
		assert.deepEqual(logs.filter((l) => l.event === "scope_busy_deferred").map((l) => l.fields), [
			{ jobId: "c-1", kind: "local", delayMs: 5 * S, ledger: "project" },
			{ jobId: "f-1", kind: "forge", delayMs: 10 * S, ledger: "project" },
		]);
		assert.equal(inFlight.count("project:shop"), 1, "and no deferral kept a slot");
	} finally {
		for (const l of process.listeners("SIGTERM")) if (!beforeTerm.has(l)) process.removeListener("SIGTERM", l);
		for (const l of process.listeners("SIGINT")) if (!beforeInt.has(l)) process.removeListener("SIGINT", l);
		await Promise.resolve(worker?.close()).catch(() => {});
		await Promise.resolve(worker?.hostWorker?.close()).catch(() => {});
	}
});

test("issue #1104: the order of the bounds: a killed client's whole close path ends before the abort grace, and the grace before the worker's shutdown bound", { skip }, async () => {
	const { RUN_CLIENT_KILL_MS, TEARDOWN_STEP_AFTER_KILL_MS } = await import("../src/run-container.mjs");
	const { STOP_TIMEOUT_MS } = await import("../src/backend-local.mjs");
	const { FINISH_TIMEOUT_MS } = await import("../src/live-transcript.mjs");
	const { SINK_FINISH_TIMEOUT_MS } = await import("../src/run-progress.mjs");
	const { CONSUMER_SHUTDOWN_MS } = await import("../src/consumer-supervision.mjs");
	// The kill, then the close path's own bounded steps: the live publisher's finish (stream, then sink) and the job
	// network's two teardown steps.
	const killPath = RUN_CLIENT_KILL_MS + FINISH_TIMEOUT_MS + SINK_FINISH_TIMEOUT_MS + 2 * TEARDOWN_STEP_AFTER_KILL_MS;
	assert.ok(RUN_CLIENT_KILL_MS > 5_000, "after the stop's own five seconds of grace (`stop -t 5`)");
	assert.ok(STOP_TIMEOUT_MS > 5_000 && STOP_TIMEOUT_MS <= RUN_CLIENT_KILL_MS, "the stop has its grace, and ends no later than the kill, so a shutdown leaves no local or podman stop child (OpenShell's stop has the reaper's own 30 s bound)");
	assert.ok(killPath < mod.ABORT_GRACE_MS, `the kill path (${killPath} ms) ends before the grace (${mod.ABORT_GRACE_MS} ms), so its result is the one classified`);
	// Issue #1508: the issue's working marker. A stopping worker sends the removal without waiting for it (processor.mjs
	// `runJob`, working-label.test.mjs), so the run's end adds nothing; the one wait a stop can still meet is an add already
	// under way as the container was about to start, and it ends before the grace too.
	const { WORKING_LABEL_BOUND_MS } = await import("../src/processor.mjs");
	assert.ok(WORKING_LABEL_BOUND_MS < mod.ABORT_GRACE_MS, `the marker's add (${WORKING_LABEL_BOUND_MS} ms) ends before the grace (${mod.ABORT_GRACE_MS} ms)`);
	// The service managers' bounds: systemd's TimeoutStopSec in both unit copies and the installer's render, and
	// launchd's ExitTimeOut, each SIGKILLs a worker still draining after it.
	const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
	const managers = [CONSUMER_SHUTDOWN_MS];
	for (const unit of ["../../deploy/worker.service", "../deploy/worker.service"]) managers.push(Number(read(unit).match(/^TimeoutStopSec=(\d+)$/m)[1]) * 1000);
	for (const plist of ["../../deploy/com.pi-dispatch.worker.plist", "../deploy/com.pi-dispatch.worker.plist"]) managers.push(Number(read(plist).match(/<key>ExitTimeOut<\/key>\s*<integer>(\d+)<\/integer>/)[1]) * 1000);
	managers.push(Number(read("../src/service.mjs").match(/"TimeoutStopSec=(\d+)"/)[1]) * 1000);
	const shutdown = Math.min(...managers);
	assert.ok(mod.ABORT_GRACE_MS + 5_000 <= shutdown, `the grace (${mod.ABORT_GRACE_MS} ms) ends 5 s before the first shutdown bound (${shutdown} ms), so a shutdown during a wedge records its jobs first`);
});
