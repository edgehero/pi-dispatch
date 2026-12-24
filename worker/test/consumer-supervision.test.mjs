import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { drainFailedConsumer, FAILED_HOLD, makeConsumerSupervisor, makeConsumerFailureShutdown, REPLACE_MAX, REPLACE_PERIOD_MS, REPLACE_REST_MS } from "../src/consumer-supervision.mjs";

const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const turn = () => new Promise((r) => setImmediate(r));
function fixture() {
	let at = 1000;
	const failures = [], replaced = [];
	const advance = (ms) => { at += ms; };
	const supervisor = makeConsumerSupervisor({ now: () => at, monotonic: () => at, onFatal: (f) => failures.push(f), onReplaced: (f) => replaced.push(f), wait: async (ms) => { advance(ms); await turn(); } });
	const make = (role = "shared", options) => {
		const loop = deferred();
		const client = () => Object.assign(new EventEmitter(), { status: "ready" });
		const w = {
			connection: { _client: client() }, blockingConnection: { _client: client() },
			paused: false, isPaused() { return this.paused; }, isRateLimited: () => false,
			run: () => loop.promise, close: async () => loop.resolve(), pause() { this.paused = true; },
			_getNextJob: async () => null, moveToActive: async () => null, waitForJob: async () => 0,
			processFn: options?.process ?? (async (job, token, signal) => ({ job, token, signal })),
		};
		supervisor.attach(w, role, options);
		return { w, loop };
	};
	return { supervisor, failures, replaced, make, advance, clock: () => at, snapshot: () => JSON.parse(supervisor.snapshot(1000)).rows };
}

test("all three consumer roles fail on either terminal connection, never on a recoverable close", async () => {
	for (const role of ["shared", "host", "sandbox"]) for (const which of ["connection", "blockingConnection"]) {
		const f = fixture(), { w } = f.make(role);
		await turn();
		const c = w[which]._client;
		c.status = "reconnecting"; c.emit("close"); c.emit("reconnecting");
		await turn();
		assert.deepEqual(f.failures, []);
		assert.equal(f.snapshot()[0].connection, "reconnecting");
		c.status = "ready"; c.emit("ready");
		assert.equal(f.snapshot()[0].connection, "ready");
		c.emit("error", Object.assign(new Error("connect to redis://ada:hunter2@valkey:6379 refused"), {}));
		c.status = "end"; c.emit("end");
		await turn();
		// Issue #1595: the line names which of the two clients ended and the last error before it, with no password.
		assert.deepEqual(f.failures, [{ role, reason: "connection-ended", client: which === "connection" ? "queue" : "blocking", lastError: "connect to redis://[redacted]@valkey:6379 refused" }]);
		c.emit("end"); await w.close(); await turn();
		assert.equal(f.failures.length, 1);
	}
});

test("unexpected loop return and rejection fail; pause, stop and direct close are expected", async () => {
	for (const action of ["return", "reject", "pause", "stop", "close"]) {
		const f = fixture(), { w, loop } = f.make();
		await turn();
		if (action === "pause") w.pause();
		if (action === "stop") f.supervisor.stop();
		if (action === "close") await w.close();
		if (action === "reject") loop.reject(new Error("private error")); else loop.resolve();
		await turn();
		assert.equal(f.failures.length, ["return", "reject"].includes(action) ? 1 : 0, action);
	}
});

test("fetch success is distinct from attempts, and processing includes the whole preflight with signal intact", async () => {
	const f = fixture();
	const { w } = f.make();
	await w._getNextJob();
	assert.equal(f.snapshot()[0].lastSuccessAt, null);
	await w.moveToActive();
	f.advance(250);
	assert.equal(f.snapshot()[0].successAgeMs, 250);
	const signal = new AbortController().signal;
	const pending = w.processFn("job", "token", signal);
	assert.equal(f.snapshot()[0].active, 1);
	assert.deepEqual(await pending, { job: "job", token: "token", signal });
	assert.equal(f.snapshot()[0].active, 0);
	assert.equal(f.snapshot()[0].lastTakenAt, 1250);
	await w.close();
});

test("failure shutdown starts once and exits infra even when cleanup never settles", async () => {
	let fire, stopped = 0;
	const exits = [], logs = [];
	const shutdown = makeConsumerFailureShutdown({ stop: () => { stopped++; return new Promise(() => {}); }, exit: (c) => exits.push(c), log: (...x) => logs.push(x), setTimeoutFn: (fn) => { fire = fn; return 1; }, clearTimeoutFn: () => {}, timeoutMs: 7 });
	const first = shutdown({ role: "shared", reason: "loop-ended" });
	assert.equal(shutdown({ role: "host", reason: "connection-ended" }), first);
	await turn(); fire(); await first;
	assert.equal(stopped, 1);
	assert.deepEqual(exits, [1]);
	assert.deepEqual(logs[1], ["consumer_shutdown_timeout", { ms: 7 }]);
});

test("the observation adapter follows the pinned artifact's real consumer and connection path", () => {
	const root = dirname(createRequire(import.meta.url).resolve("bullmq/package.json"));
	const worker = readFileSync(join(root, "dist/esm/classes/worker.js"), "utf8");
	for (const text of ["this._getNextJob(client, bclient, token, { block: true })", "this.processFn = processor;", "this.processorAcceptsSignal = processor.length >= 3;", "this.processFn(job, token, signal)", "return Infinity;", "this.running = false;", "async moveToActive(client, token, name)", "async waitForJob(bclient, blockUntil)"]) assert.ok(worker.includes(text), text);
	const connection = readFileSync(join(root, "dist/esm/classes/redis-connection.js"), "utf8");
	assert.ok(connection.indexOf("this._client = createIORedisClient(ioredisClient)") < connection.indexOf("await RedisConnection.waitUntilReady(this._client)"));
	const adapter = readFileSync(join(root, "dist/esm/classes/ioredis-client.js"), "utf8");
	assert.ok(adapter.includes("Reflect.get(target, prop, target)"));
});


test("a loop restarted after local pause remains supervised", async () => {
	const f = fixture(), { w, loop } = f.make();
	await turn();
	w.pause(); loop.resolve(); await turn();
	assert.deepEqual(f.failures, []);
	w.paused = false;
	await w.run(); await turn();
	assert.deepEqual(f.failures, [{ role: "shared", reason: "loop-ended" }]);
});

test("issue #1567: a job that waits paused is no active one, its own end takes off nothing more, another's end its own, and one that works again counts again", async () => {
	const f = fixture(), { w } = f.make();
	const jobs = ["waits", "runs"].map((id) => w.processFn({ id }, "t"));
	assert.equal(f.snapshot()[0].active, 2);
	for (const [role, id] of [["shared", "waits"], ["shared", "waits"], ["nobody", "waits"]]) f.supervisor.waits(role, id, true);
	assert.equal(f.snapshot()[0].active, 1, "said twice, it counts once");
	f.supervisor.waits("shared", "waits", false);
	assert.equal(f.snapshot()[0].active, 2, "it works again");
	f.supervisor.waits("shared", "waits", true);
	await jobs[1];
	assert.equal(f.snapshot()[0].active, 0, "the job that ended took its own place off");
	await jobs[0];
	assert.equal(f.snapshot()[0].active, 0);
	assert.equal(f.supervisor.stopping(), false);
	f.supervisor.stop();
	assert.equal(f.supervisor.stopping(), true);
	await w.close();
});

/** Ends one of the two clients of `w` for good, as ioredis does. */
const end = (w, which = "blockingConnection") => { w[which]._client.status = "end"; w[which]._client.emit("end"); };
const turns = async (n) => { for (let i = 0; i < n; i++) await turn(); };
/** A sandbox consumer that is made anew when it dies, as start.mjs wires it. */
function side(f, options) {
	const made = [];
	const replace = () => { made.push(f.make("sandbox", { ...options, replace }).w); };
	replace();
	return made;
}
const row = (f, role) => f.snapshot().find((r) => r.role === role);

test("issue #1595: a side consumer that lost its connection is replaced, and the job queue's own goes on", async () => {
	const f = fixture(), job = deferred(), { w } = f.make("shared", { process: () => job.promise }), sides = side(f);
	await turn();
	const running = w.processFn({ id: "eight-hours" }, "t");
	end(sides[0]);
	await turns(3);
	assert.deepEqual([f.failures, sides.length], [[], 2]);
	assert.deepEqual(f.replaced, [{ role: "sandbox", reason: "connection-ended", client: "blocking", lastError: null, replaced: 1 }]);
	assert.deepEqual([row(f, "sandbox").state, row(f, "sandbox").connection, row(f, "shared").active], ["running", "ready", 1]);
	assert.equal(w.paused, false, "the job queue still takes jobs");
	sides[0].blockingConnection._client.emit("end");
	await turns(3);
	assert.equal(sides.length, 2, "the one that was replaced says nothing any more");
	job.resolve();
	await running;
});

test("issue #1595: a side consumer is replaced once what it does has ended, and what never ends is fatal", async () => {
	for (const ends of [true, false]) {
		const f = fixture(), work = deferred(), sides = side(f, { process: () => work.promise });
		await turn();
		const running = sides[0].processFn({ id: "prepare" }, "t");
		end(sides[0]);
		await turns(5);
		assert.deepEqual([sides.length, f.failures], [1, []], "two of one role never run beside each other");
		assert.equal(row(f, "sandbox").connection, "reconnecting", "on its way back, not failed");
		if (ends) { work.resolve(); await running; await turns(3); assert.deepEqual([sides.length, f.failures], [2, []]); continue; }
		f.advance(REPLACE_REST_MS);
		await turns(3);
		assert.equal(sides.length, 1);
		assert.deepEqual(f.failures.map((x) => [x.role, x.reason]), [["sandbox", "connection-ended"]]);
		assert.equal(row(f, "sandbox").state, "failed");
	}
});

test("issue #1595: a side consumer that dies more often than its limit is fatal, and one that dies now and then never is", async () => {
	const often = fixture(), sides = side(often);
	await turn();
	for (let i = 0; i <= REPLACE_MAX; i++) { assert.deepEqual(often.failures, []); end(sides.at(-1)); await turns(3); }
	assert.equal(sides.length, 1 + REPLACE_MAX);
	assert.equal(often.failures.length, 1);
	const seldom = fixture(), rare = side(seldom);
	await turn();
	for (let i = 0; i < 3 * REPLACE_MAX; i++) { end(rare.at(-1)); await turns(3); seldom.advance(REPLACE_PERIOD_MS / REPLACE_MAX); }
	assert.deepEqual([seldom.failures, rare.length], [[], 1 + 3 * REPLACE_MAX]);
});

test("issue #1595: a side consumer that cannot be made again is fatal and keeps its row, and a stop makes none", async () => {
	const f = fixture();
	const { w } = f.make("sandbox", { replace: () => { throw new Error("no"); } });
	await turn();
	end(w);
	await turns(3);
	assert.equal(f.failures.length, 1);
	assert.equal(row(f, "sandbox").state, "failed");
	const g = fixture(), work = deferred(), sides = side(g, { process: () => work.promise });
	await turn();
	const running = sides[0].processFn({ id: "prepare" }, "t");
	end(sides[0]);
	await turn();
	g.supervisor.stop();
	work.resolve();
	await running; await turns(3);
	assert.deepEqual([sides.length, g.failures], [1, []]);
});

test("issue #1595: before a restart that cannot be avoided the running jobs finish, no new one is taken, and a waiting run does not wake", async () => {
	const f = fixture(), job = deferred(), { w } = f.make("shared", { process: () => job.promise });
	f.make("host");
	await turn();
	const running = w.processFn({ id: "eight-hours" }, "t");
	end(w);
	await turn();
	assert.equal(f.failures.length, 1);
	let ended = null;
	const wait = async (ms) => { f.advance(ms); await turn(); };
	const drained = drainFailedConsumer(f.supervisor, { limitMs: 1e9, monotonic: f.clock, wait }).then((x) => { ended = x; });
	await turns(20);
	assert.equal(ended, null, "it waits for the job");
	assert.deepEqual([f.supervisor.holds(), f.supervisor.wakesHeld()], [[FAILED_HOLD], true]);
	assert.equal(await w.moveToActive(), undefined, "no new job");
	assert.equal(row(f, "shared").state, "failed", "doctor still hears of it");
	job.resolve();
	await running; await drained;
	assert.equal(ended, "idle");
});

test("issue #1595: the wait before a restart ends at its limit, as the process stops, and at once where the jobs' locks are renewed no more; a pickup that stopped ends it not", async () => {
	for (const [how, want] of [["limit", "limit"], ["stop", "stopped"], ["pickup", "limit"], ["locks", "locks-lost"], ["later", "locks-lost"], ["nothing", "idle"]]) {
		const f = fixture(), { w } = f.make("shared", { process: () => new Promise(() => {}) });
		await turn();
		if (how !== "nothing") void w.processFn({ id: "runs" }, "t");
		end(w, how === "locks" ? "connection" : "blockingConnection");
		await turn();
		const from = f.clock();
		let stopped = false;
		const wait = async (ms) => { f.advance(ms); if ((how === "stop" || how === "pickup") && f.clock() - from > 2000) { f.supervisor.stop(); stopped = how === "stop"; } if (how === "later" && f.clock() - from > 2000) w.connection._client.status = "end"; await turn(); };
		assert.equal(await drainFailedConsumer(f.supervisor, { stopped: () => stopped, limitMs: 60_000, monotonic: f.clock, wait }), want, how);
		const took = f.clock() - from;
		if (want === "limit") assert.ok(took >= 60_000 && took < 61_000, `${took}`);
		else assert.ok(took < 5000, `${how} took ${took}`);
	}
	// A dead lock connection of a consumer that runs nothing is no reason to end the other one's job.
	const f = fixture(), job = deferred(), shared = f.make("shared").w, host = f.make("host", { process: () => job.promise }).w;
	await turn();
	const running = host.processFn({ id: "runs" }, "t");
	end(shared, "connection");
	await turn();
	assert.equal(f.supervisor.locksLost(), false);
	job.resolve(); await running;
});

test("issue #1595: the failure shutdown drains before it stops, says how that ended, and a drain that throws still restarts", async () => {
	for (const [drain, ended] of [[async () => "idle", "idle"], [() => { throw new Error("no"); }, "failed"]]) {
		const order = [], exits = [];
		await makeConsumerFailureShutdown({ stop: async () => { order.push("stop"); }, drain: () => { order.push("drain"); return drain(); }, exit: (c) => exits.push(c), log: (event, x) => order.push([event, x.ended].filter(Boolean).join(" ")) })({ role: "shared", reason: "loop-ended" });
		assert.deepEqual([order, exits], [["consumer_failed", "drain", `consumer_failed_drained ${ended}`, "stop"], [1]]);
	}
});
