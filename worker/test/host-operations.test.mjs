import assert from "node:assert/strict";
import { test } from "node:test";
import { EXIT_WORKER_RESTART } from "../src/exit-code.mjs";
import { egressOps, makeHostOperations, managerOf, receiverOps } from "../src/host-operations.mjs";
import { makeWorkerRestart } from "../src/worker-restart.mjs";
import { changedKeys, makeRestartNeededWatch, readFileKeys } from "../src/restart-needed.mjs";
import { validHostResult } from "../src/setup-contract.mjs";

// Issue #1293 (INT-HOST-REQUESTS): what a host's worker does for each request, with every dependency a fake.

const instant = 1_800_000_000_000;
const valid = (op, phase, got) => validHostResult({ version: 1, id: "a".repeat(32), op, phase, ...got });

function spawnerFake({ starts = true } = {}) {
	let running = false;
	const s = { runs: 0, isRunning: () => running, runOnce() { s.runs++; if (starts) running = true; return Promise.resolve(); }, finish() { running = false; } };
	return s;
}

test("doctor: the plan names the bounded run and when it last published; the apply starts it once and answers running while it goes", async () => {
	const spawner = spawnerFake();
	const ops = makeHostOperations({ host: "worker-a", doctor: () => spawner, doctorEveryHours: 24, readLastDoctor: async () => ({ at: instant - 3_600_000, byWorker: true }) });
	const plan = await ops.plan("doctor", {});
	assert.equal(plan.state, "planned");
	assert.deepEqual(plan.plan, { boundSec: 120, running: false, lastAt: instant - 3_600_000, lastByWorker: true, everyHours: 24 });
	assert.match(plan.digest, /^[a-f0-9]{64}$/);
	assert.equal(valid("doctor", "plan", plan), true);
	assert.equal(spawner.runs, 0, "a plan starts nothing");
	assert.deepEqual(await ops.apply("doctor", {}, "b".repeat(64)), { state: "refused", reason: "plan-stale" });
	assert.equal(spawner.runs, 0, "a stale apply starts nothing");
	const applied = await ops.apply("doctor", {}, plan.digest);
	assert.deepEqual(applied, { state: "applied", reason: "ready", effects: ["start-doctor"] });
	assert.equal(spawner.runs, 1);
	assert.deepEqual(await ops.apply("doctor", {}, plan.digest), { state: "unchanged", reason: "running" }, "one at a time");
	assert.equal(spawner.runs, 1);
	// A run that never started (the spawn failed) is said, and nothing ran.
	const dead = makeHostOperations({ host: "worker-a", doctor: () => spawnerFake({ starts: false }) });
	assert.deepEqual(await dead.apply("doctor", {}, (await dead.plan("doctor", {})).digest), { state: "refused", reason: "process-failed" });
	assert.equal((await makeHostOperations({ host: "worker-a" }).plan("doctor", {})).reason, "unavailable", "no spawner, no doctor");
	// When it last ran is shown, never bound: a scheduled run between the preview and the confirm does not stale it.
	let last = instant - 10;
	const moving = makeHostOperations({ host: "worker-a", doctor: () => spawnerFake(), readLastDoctor: async () => ({ at: last, byWorker: true }) });
	const before = await moving.plan("doctor", {});
	last = instant;
	assert.equal((await moving.apply("doctor", {}, before.digest)).state, "applied");
});

function restartWorld({ managed = true, jobs = [{ id: "gh-1", at: instant - 60_000 }, { id: "gh-2", at: instant - 5_000 }], platform = "linux" } = {}) {
	const scheduled = [];
	let underWay = false;
	const restart = { underWay: () => underWay, schedule(args) { if (underWay) return false; underWay = true; scheduled.push(args); return true; } };
	let list = jobs;
	const ops = makeHostOperations({ host: "worker-a", restart, runningJobs: () => list, managed, platform, now: () => instant });
	return { ops, scheduled, setJobs: (next) => { list = next; } };
}

test("worker-restart: refused not-managed with no service manager; drained binds no jobs, now binds the ones it interrupts; applied first, scheduled once", async () => {
	const unmanaged = restartWorld({ managed: false });
	const refusal = await unmanaged.ops.plan("worker-restart", { mode: "now" });
	assert.deepEqual([refusal.state, refusal.reason, refusal.plan.managed], ["refused", "not-managed", false]);
	assert.equal(valid("worker-restart", "plan", refusal), true);
	assert.deepEqual([(await unmanaged.ops.apply("worker-restart", { mode: "now" }, "a".repeat(64))).reason, unmanaged.scheduled.length], ["not-managed", 0]);

	const w = restartWorld();
	const drained = await w.ops.plan("worker-restart", { mode: "drained", deadlineMin: 30 });
	assert.equal(drained.state, "planned");
	assert.deepEqual(drained.plan, { mode: "drained", deadlineMin: 30, managed: true, manager: "systemd", jobs: [{ id: "gh-1", ageSec: 60 }, { id: "gh-2", ageSec: 5 }], jobsMore: 0, underWay: false, exitCode: EXIT_WORKER_RESTART });
	assert.equal(valid("worker-restart", "plan", drained), true);
	w.setJobs([{ id: "gh-3", at: instant }]);
	assert.equal((await w.ops.plan("worker-restart", { mode: "drained", deadlineMin: 30 })).digest, drained.digest, "a drained restart waits for whatever runs, so a new job does not stale it");
	const now = await w.ops.plan("worker-restart", { mode: "now" });
	w.setJobs([{ id: "gh-4", at: instant }]);
	assert.deepEqual(await w.ops.apply("worker-restart", { mode: "now" }, now.digest), { state: "refused", reason: "plan-stale" }, "now binds the jobs it interrupts");
	assert.equal(w.scheduled.length, 0);
	const applied = await w.ops.apply("worker-restart", { mode: "drained", deadlineMin: 30 }, drained.digest);
	assert.deepEqual(applied, { state: "applied", reason: "ready", effects: ["restart-scheduled"] });
	assert.deepEqual(w.scheduled, [{ mode: "drained", deadlineMs: 30 * 60_000 }]);
	assert.deepEqual(await w.ops.apply("worker-restart", { mode: "drained", deadlineMin: 30 }, drained.digest), { state: "unchanged", reason: "restarting" }, "a second while one is under way");
	assert.deepEqual([(await w.ops.plan("worker-restart", { mode: "now" })).state, w.scheduled.length], ["unchanged", 1]);
	// Twenty jobs listed, the rest counted; the manager each platform's unit names.
	const many = restartWorld({ jobs: Array.from({ length: 25 }, (_, i) => ({ id: `gh-${i}`, at: instant - i * 1000 })) });
	const listed = await many.ops.plan("worker-restart", { mode: "now" });
	assert.deepEqual([listed.plan.jobs.length, listed.plan.jobsMore], [20, 5]);
	assert.deepEqual(["linux", "darwin", "win32", "aix"].map(managerOf), ["systemd", "launchd", "nssm", null]);
});

test("receiver-restart: reuses the setup path's plan and run, refuses where none is installed, and holds the setup lock while it acts", async () => {
	const calls = [];
	let active = true;
	const planService = async (argv, deps) => { calls.push(["plan", argv, deps.cwd]); return { operation: argv[0], which: "receiver", path: "/u/pi-dispatch-receiver.service", text: "unit", before: "unit", active, loaded: true, effects: ["restart-receiver"] }; };
	const runService = async (argv, deps) => { calls.push(["run", argv, deps.setupExpected?.operation]); return 0; };
	const locks = [];
	const ops = makeHostOperations({ host: "worker-a", platform: "linux", receiver: receiverOps({ serviceDeps: { cwd: "/deploy" }, planService, runService }), lock: () => { const held = { released: false, release() { held.released = true; } }; locks.push(held); return held; } });
	const plan = await ops.plan("receiver-restart", {});
	assert.deepEqual(plan.plan, { installed: true, running: true, manager: "systemd" });
	assert.equal(valid("receiver-restart", "plan", plan), true);
	assert.equal(locks.length, 0, "a plan takes no lock");
	const applied = await ops.apply("receiver-restart", {}, plan.digest);
	assert.deepEqual(applied, { state: "applied", reason: "ready", effects: ["restart-receiver"] });
	assert.deepEqual(calls.filter((c) => c[0] === "run"), [["run", ["restart", "--receiver"], "restart"]], "run with the plan it showed as setupExpected");
	assert.deepEqual(locks.map((l) => l.released), [true], "the lock is taken for the apply and released");
	active = false;
	assert.equal((await ops.apply("receiver-restart", {}, plan.digest)).reason, "plan-stale", "a receiver that stopped since the preview stales it");
	const none = makeHostOperations({ host: "worker-a", receiver: { plan: async () => ({ refusal: "missing-service" }) } });
	const missing = await none.plan("receiver-restart", {});
	assert.deepEqual([missing.reason, missing.plan.installed], ["missing-service", false]);
	assert.equal(valid("receiver-restart", "plan", missing), true);
	const busy = makeHostOperations({ host: "worker-a", receiver: receiverOps({ serviceDeps: {}, planService, runService }), lock: () => ({ refusal: "setup-busy" }) });
	assert.deepEqual(await busy.apply("receiver-restart", {}, plan.digest), { state: "refused", reason: "setup-busy" });
	assert.equal((await makeHostOperations({ host: "worker-a" }).plan("receiver-restart", {})).reason, "unsupported");
});

test("egress-start: the setup child's start-only path, its refusals passed on, a running proxy said as running", async () => {
	const ctx = { dir: "/deploy" };
	const seen = [];
	let state = { effects: ["start-proxy"], inputs: { state: null }, egress: { bin: "docker", running: false } };
	const ops = makeHostOperations({ host: "worker-a", egress: egressOps({ ctx, planEgress: async (c) => { seen.push(["plan", c]); return state; }, applyEgress: async (plan, c) => { seen.push(["apply", c]); return { state: "applied", reason: "ready", effects: plan.effects }; } }) });
	const plan = await ops.plan("egress-start", {});
	assert.deepEqual(plan.plan, { running: false, engine: "docker", effects: ["start-proxy"] });
	assert.equal(valid("egress-start", "plan", plan), true);
	assert.deepEqual(await ops.apply("egress-start", {}, plan.digest), { state: "applied", reason: "ready", effects: ["start-proxy"] });
	assert.ok(seen.every(([, c]) => c === ctx), "the planner and the starter get the setup child's context");
	state = { refusal: "remote-runtime" };
	assert.deepEqual(await ops.plan("egress-start", {}), { state: "refused", reason: "remote-runtime" });
});

test("an operation outside the list is unsupported, for a plan and an apply", async () => {
	const ops = makeHostOperations({ host: "worker-a" });
	assert.deepEqual(await ops.plan("exec", {}), { state: "refused", reason: "unsupported" });
	assert.deepEqual(await ops.apply("exec", {}, "a".repeat(64)), { state: "refused", reason: "unsupported" });
});

// ---- the restart itself -----------------------------------------------------------------------------------------------

function restartRig({ finishAfterMs = 0 } = {}) {
	const events = [];
	const timers = [];
	let clock = 0;
	const setTimeoutFn = (fn, ms) => { const t = { at: clock + ms, fn, done: false }; timers.push(t); return t; };
	const clearTimeoutFn = (t) => { if (t) t.done = true; };
	const advance = async (ms) => {
		const until = clock + ms;
		for (;;) {
			const next = timers.filter((t) => !t.done && t.at <= until).sort((a, b) => a.at - b.at)[0];
			if (!next) break;
			clock = next.at;
			next.done = true;
			next.fn();
			for (let i = 0; i < 20; i++) await Promise.resolve();
		}
		clock = until;
		for (let i = 0; i < 20; i++) await Promise.resolve();
	};
	// A paid consumer of this process, and the SHARED queue it consumes, which the restart must never pause.
	const queue = { paused: 0, pause() { queue.paused++; events.push("queue.pause"); } };
	let finish;
	const finished = new Promise((resolve) => { finish = resolve; });
	const worker = (name) => ({ name, queue, pause() { events.push(`${name}.pause`); }, whenCurrentJobsFinished(reconnect) { events.push(`${name}.wait:${reconnect}`); return finished; } });
	const workers = [worker("shared"), worker("host")];
	const supervisor = { stop() { events.push("supervisor.stop"); } };
	let exitCode = null;
	const restart = makeWorkerRestart({ supervisor, workers: () => workers, stop: async () => { events.push("stop"); }, exit: (code) => { exitCode = code; events.push(`exit:${code}`); }, setTimeoutFn, clearTimeoutFn, startDelayMs: 10 });
	return { restart, events, advance, finish, queue, exitCode: () => exitCode };
}

test("a drained restart pauses only this process's consumers, waits for their jobs, then stops and exits 75; never the shared queue", async () => {
	const r = restartRig();
	assert.equal(r.restart.schedule({ mode: "drained", deadlineMs: 60_000 }), true);
	assert.equal(r.restart.underWay(), true);
	assert.equal(r.restart.schedule({ mode: "now" }), false, "one at a time");
	assert.deepEqual(r.events, [], "nothing happens before the answer is written");
	await r.advance(10);
	assert.deepEqual(r.events, ["supervisor.stop", "shared.wait:false", "host.wait:false"], "a local pause first, then a wait on this process's own jobs");
	await r.advance(30_000);
	assert.equal(r.exitCode(), null, "still waiting for the jobs it runs");
	r.finish();
	await r.advance(1);
	assert.deepEqual(r.events.slice(-2), ["stop", `exit:${EXIT_WORKER_RESTART}`]);
	assert.equal(r.queue.paused, 0, "the shared queue is never paused");
	assert.ok(!r.events.some((e) => e.endsWith(".pause")), "no consumer's own pause that waits either: it would end the consumer's connection");
});

test("past its deadline a drained restart restarts anyway; a restart now does not wait at all", async () => {
	const late = restartRig();
	late.restart.schedule({ mode: "drained", deadlineMs: 60_000 });
	await late.advance(10);
	await late.advance(59_000);
	assert.equal(late.exitCode(), null);
	await late.advance(1_000);
	assert.equal(late.exitCode(), EXIT_WORKER_RESTART, "restarted at the deadline with jobs still running");
	assert.equal(late.queue.paused, 0);
	const now = restartRig();
	now.restart.schedule({ mode: "now" });
	await now.advance(10);
	assert.deepEqual(now.events, ["supervisor.stop", "stop", `exit:${EXIT_WORKER_RESTART}`]);
	assert.equal(now.queue.paused, 0);
	assert.equal(restartRig().restart.schedule({ mode: "later" }), false);
});

// ---- restart needed -----------------------------------------------------------------------------------------------------

test("restartNeeded: file to file, names only, unknown where either read failed", () => {
	const reads = [];
	const files = [{ env: { PI_JOB_IMAGE: "a:1", PI_CONCURRENCY: "3" }, unread: [], hazardSkipped: [] }];
	const read = (opts) => { reads.push(opts); return files.at(-1); };
	const keys = ["PI_JOB_IMAGE", "PI_CONCURRENCY", "PI_LOGS_DIR"];
	const watch = makeRestartNeededWatch({ read: () => readFileKeys({ dir: "/deploy", keys, read }), setIntervalFn: () => ({ unref() {} }), clearIntervalFn: () => {} });
	assert.deepEqual(watch.names(), []);
	assert.deepEqual(reads[0].env, {}, "the file alone: this process's environment (a secrets manager's start script) is never compared");
	files.push({ env: { PI_JOB_IMAGE: "a:2", PI_CONCURRENCY: "3", PI_LOGS_DIR: "/l" }, unread: [], hazardSkipped: [] });
	watch.tick();
	assert.deepEqual(watch.names(), ["PI_JOB_IMAGE", "PI_LOGS_DIR"], "sorted names, never a value");
	assert.doesNotMatch(JSON.stringify(watch.names()), /a:2|\/l/);
	files.push({ env: { PI_JOB_IMAGE: "a:1", PI_CONCURRENCY: "3" }, unread: [{ key: "PI_CONCURRENCY" }], hazardSkipped: [] });
	watch.tick();
	assert.deepEqual(watch.names(), ["PI_CONCURRENCY"], "a line the loader cannot vouch for differs from one it read");
	files.push({ untrusted: true, env: {} });
	watch.tick();
	assert.equal(watch.names(), null, "a file that could not be read is unknown, never none");
	assert.equal(changedKeys(null, {}), null);
});

// ---- security review of #1293 ------------------------------------------------------------------------------------------------

test("a restart whose stop never settles still exits 75 at its bound, and says which ended it", async () => {
	const run = async (stop) => {
		const lines = [];
		let exitCode = null;
		const timers = [];
		const setTimeoutFn = (fn, ms) => { const t = { fn, ms, done: false }; timers.push(t); return t; };
		const clearTimeoutFn = (t) => { if (t) t.done = true; };
		const restart = makeWorkerRestart({ supervisor: { stop() {} }, workers: () => [], stop, exit: (code) => { exitCode = code; }, log: (event, data) => lines.push([event, data]), setTimeoutFn, clearTimeoutFn, startDelayMs: 0, stopBoundMs: 30_000 });
		restart.schedule({ mode: "now" });
		const fire = async (ms) => { for (const t of timers.filter((x) => !x.done && x.ms === ms)) { t.done = true; t.fn(); } for (let i = 0; i < 20; i++) await Promise.resolve(); };
		await fire(0);
		return { lines, exitCode: () => exitCode, fire, restart };
	};
	const hung = await run(() => new Promise(() => {}));
	assert.equal(hung.exitCode(), null, "it waits for the stop first");
	await hung.fire(30_000);
	assert.equal(hung.exitCode(), EXIT_WORKER_RESTART, "the bound ends a stop that never settles");
	assert.deepEqual(hung.lines.at(-1), ["worker_restart_exit", { endedBy: "bound", exitCode: EXIT_WORKER_RESTART }]);
	const clean = await run(async () => {});
	assert.equal(clean.exitCode(), EXIT_WORKER_RESTART);
	assert.deepEqual(clean.lines.at(-1), ["worker_restart_exit", { endedBy: "stopped", exitCode: EXIT_WORKER_RESTART }]);
	const thrown = await run(async () => { throw new Error("close failed"); });
	assert.equal(thrown.exitCode(), EXIT_WORKER_RESTART, "a stop that throws still exits 75");
});

test("the restart plan counts every running job, publishes an id unsafe to show as its digest, and binds them all", async () => {
	const w = restartWorld({ jobs: [{ id: "gh-1", at: instant - 60_000 }, { id: "weird id; rm -rf /", at: instant - 30_000 }, { at: instant - 1_000 }] });
	const plan = await w.ops.plan("worker-restart", { mode: "now" });
	assert.equal(plan.plan.jobs.length + plan.plan.jobsMore, 3, "every job the worker runs is counted");
	const ids = plan.plan.jobs.map((j) => j.id);
	assert.equal(ids[0], "gh-1", "oldest first");
	assert.match(ids[1], /^sha256:[0-9a-f]{16}$/, "an id unsafe to show is published as its digest");
	assert.equal(ids[2], "unnamed-3", "a pickup with no id is still counted");
	assert.ok(!JSON.stringify(plan.plan).includes("rm -rf"), "and never itself");
	assert.equal(valid("worker-restart", "plan", plan), true);
	w.setJobs([{ id: "gh-1", at: instant - 60_000 }, { id: "weird id; rm -rf / 2", at: instant - 30_000 }, { at: instant - 1_000 }]);
	assert.equal((await w.ops.apply("worker-restart", { mode: "now" }, plan.digest)).reason, "plan-stale", "a job off the charset is bound too");
});

test("the restart plan binds this process's boot: a preview from before a restart, or a second apply after one, is refused plan-stale", async () => {
	const before = makeHostOperations({ host: "worker-a", managed: true, platform: "linux", restart: { underWay: () => false, schedule: () => true }, runningJobs: () => [], now: () => instant });
	const after = makeHostOperations({ host: "worker-a", managed: true, platform: "linux", restart: { underWay: () => false, schedule: () => true }, runningJobs: () => [], now: () => instant });
	for (const input of [{ mode: "now" }, { mode: "drained", deadlineMin: 5 }]) {
		const old = await before.plan("worker-restart", input);
		assert.notEqual(old.digest, (await after.plan("worker-restart", input)).digest, `${input.mode}: two boots, two digests`);
		assert.deepEqual(await after.apply("worker-restart", input, old.digest), { state: "refused", reason: "plan-stale" }, `${input.mode}: the fresh worker is not restarted again`);
		assert.equal((await before.apply("worker-restart", input, old.digest)).state, "applied");
	}
	const pinned = (bootId) => makeHostOperations({ host: "worker-a", managed: true, platform: "linux", restart: { underWay: () => false, schedule: () => true }, bootId });
	assert.equal((await pinned("x").plan("worker-restart", { mode: "now" })).digest, (await pinned("x").plan("worker-restart", { mode: "now" })).digest, "one boot, one digest");
});
