import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { tempDir } from "./helpers/temp-dir.mjs";
import { EXIT_WORKER_RESTART } from "../src/exit-code.mjs";
import { egressOps, makeHostOperations, managerOf, receiverOps } from "../src/host-operations.mjs";
import { detachableJobs } from "../src/bullmq-internals.mjs";
import { makeWorkerRestart } from "../src/worker-restart.mjs";
import { PLAIN_SETTINGS } from "../src/plain-settings.mjs";
import { bootRestartNeeded, changedKeys, makeRestartNeededWatch, readFileKeys } from "../src/restart-needed.mjs";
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

test("issue #1567: a job that waits in a paused sandbox is among those a restart now interrupts, and not among those a drained one waits for", async () => {
	const { ops } = restartWorld({ jobs: [{ id: "gh-1", at: instant - 60_000, paused: true }, { id: "gh-2", at: instant - 5_000, paused: false }] });
	const listed = async (input) => (await ops.plan("worker-restart", input)).plan.jobs.map((job) => job.id);
	assert.deepEqual([await listed({ mode: "now" }), await listed({ mode: "drained", deadlineMin: 10 })], [["gh-1", "gh-2"], ["gh-2"]]);
});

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

test("issue #1567: a drained restart also waits for a run that waited paused and went on, which its queue's loop knows nothing of, and for none that still waits", async () => {
	const worker = { processJob: (job) => job.work };
	const slots = detachableJobs(worker);
	let end;
	for (const [id, work] of [["works", new Promise((resolve) => (end = resolve))], ["waits", new Promise(() => {})]]) {
		void worker.processJob({ id, work }, "t");
		slots.leave(id);
	}
	slots.waits("works", false);
	let exitCode = null;
	const restart = makeWorkerRestart({ supervisor: { stop() {} }, workers: () => [{ whenCurrentJobsFinished: async () => {} }], atRest: () => slots.rest(), stop: async () => {}, exit: (code) => (exitCode = code), startDelayMs: 0 });
	restart.schedule({ mode: "drained", deadlineMs: 60_000 });
	const settled = () => new Promise((resolve) => setTimeout(resolve, 50));
	await settled();
	assert.equal(exitCode, null, "one works");
	end();
	await settled();
	assert.equal(exitCode, EXIT_WORKER_RESTART);
	// A run that waits and wakes after the restart was asked for is held back by the pickup's own `wakesHeld`, so this one stays at rest.
	assert.equal(await Promise.race([slots.rest().then(() => "rests"), settled()]), "rests");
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

test("issue #1632: a plain setting a machine's row says is one whose changed line the row names", async () => {
	const dir = tempDir("restart-plain-");
	const path = join(dir, ".env");
	for (const [key, [was, is]] of Object.entries({ PI_SANDBOX_IDLE_MINUTES: ["30", "45"], PI_LOG_RETENTION_DAYS: ["30", "60"], PI_EGRESS: ["0", "1"], PI_GLOBAL_ALLOW_EXTENSIONS: ["0", "1"] })) {
		writeFileSync(path, `${key}=${was}\n`, { mode: 0o600 });
		const watch = await bootRestartNeeded({ dir });
		writeFileSync(path, `${key}=${is}\n`, { mode: 0o600 });
		watch.tick();
		assert.deepEqual(watch.names(), [key]);
	}
	assert.deepEqual(Object.keys(PLAIN_SETTINGS).sort(), ["PI_EGRESS", "PI_GLOBAL_ALLOW_EXTENSIONS", "PI_LOG_RETENTION_DAYS", "PI_SANDBOX_IDLE_MINUTES"], "a fifth joins the list above too");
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

// ---- leftover-remove and import-pi (issue #1293 PR 6) ---------------------------------------------------------------------

/**
 * A host's runtimes as the leftover operation sees them: `rows` the job containers each venue lists, `held` the names a
 * running job holds now (changeable between the plan and the apply), `removes` every removal asked, and `answers` a
 * venue's answer per name (true by default: gone).
 */
function leftoverWorld({ rows = [{ name: "pi-job-gh-1", venue: "local" }, { name: "pi-job-gh-2", venue: "podman" }], held = [], unread = [], answers = {} } = {}) {
	const removes = [];
	const state = { rows, held: new Set(held), unread, throwList: false };
	const leftovers = {
		async list() {
			if (state.throwList) throw new Error("down");
			return { rows: state.rows, unread: state.unread };
		},
		held: () => state.held,
		async remove(name, venue) {
			removes.push([name, venue]);
			return Object.hasOwn(answers, name) ? answers[name] : true;
		},
	};
	return { ops: makeHostOperations({ host: "worker-a", leftovers }), removes, state };
}

test("leftover-remove: the plan lists what the runtimes report in the job namespace and no running job holds; the apply removes exactly those, each with its outcome", async () => {
	const w = leftoverWorld({ rows: [{ name: "pi-job-gh-2", venue: "podman" }, { name: "pi-job-gh-1", venue: "local" }, { name: "pi-job-live", venue: "local" }, { name: "my-pi-job-notes", venue: "local" }, { name: "pi-sandbox-gh-1", venue: "local" }, { name: "pi-resident-web", venue: "local" }], held: ["pi-job-live"] });
	const plan = await w.ops.plan("leftover-remove", { all: true });
	assert.equal(plan.state, "planned");
	assert.deepEqual(plan.plan, { scope: "all", leftovers: [{ name: "pi-job-gh-1", venue: "local" }, { name: "pi-job-gh-2", venue: "podman" }], more: 0, held: 1, unread: [] }, "sorted, the held one counted and never listed, a name only containing the prefix, a sandbox and a resident never ours");
	assert.equal(valid("leftover-remove", "plan", plan), true);
	assert.deepEqual(w.removes, [], "a plan removes nothing");
	assert.deepEqual(await w.ops.apply("leftover-remove", { all: true }, "c".repeat(64)), { state: "refused", reason: "plan-stale" });
	assert.deepEqual(w.removes, [], "a stale apply removes nothing");
	const applied = await w.ops.apply("leftover-remove", { all: true }, plan.digest);
	assert.equal(applied.state, "applied");
	assert.deepEqual(applied.effects, ["remove-leftover"]);
	assert.deepEqual(applied.plan.leftovers, [{ name: "pi-job-gh-1", venue: "local", outcome: "removed" }, { name: "pi-job-gh-2", venue: "podman", outcome: "removed" }]);
	assert.equal(valid("leftover-remove", "apply", applied), true);
	assert.deepEqual(w.removes, [["pi-job-gh-1", "local"], ["pi-job-gh-2", "podman"]], "exactly the planned ones, on their own venues");
	assert.ok(!w.removes.some(([n]) => n === "pi-job-live"), "a container a running job holds is never removed");
});

test("leftover-remove: one by name; a held one refused, a gone one unchanged, a new leftover since the preview stale; nothing outside the namespace is asked", async () => {
	const w = leftoverWorld({ held: ["pi-job-gh-2"] });
	const one = await w.ops.plan("leftover-remove", { name: "pi-job-gh-1" });
	assert.deepEqual([one.state, one.plan.scope, one.plan.leftovers], ["planned", "one", [{ name: "pi-job-gh-1", venue: "local" }]]);
	const held = await w.ops.plan("leftover-remove", { name: "pi-job-gh-2" });
	assert.deepEqual([held.state, held.reason, held.plan.held], ["refused", "leftover-held", 1]);
	assert.equal(valid("leftover-remove", "plan", held), true);
	const gone = await w.ops.plan("leftover-remove", { name: "pi-job-elsewhere" });
	assert.deepEqual([gone.state, gone.reason], ["unchanged", "leftover-gone"]);
	assert.deepEqual(await w.ops.apply("leftover-remove", { name: "pi-job-gh-2" }, held.digest ?? "d".repeat(64)), held, "the apply of a held one refuses as its plan does");
	assert.deepEqual(w.removes, []);
	// The input is the closed vocabulary's: a name outside the job namespace never reaches the operation.
	const { hostInputOf } = await import("../src/setup-contract.mjs");
	for (const bad of [{ name: "pi-sandbox-x" }, { name: "my-pi-job-x" }, { name: "pi-job-x; rm -rf /" }, { name: "pi-job-" }, { all: false }, { all: true, name: "pi-job-x" }, {}, { name: ["pi-job-x"] }]) assert.equal(hostInputOf("leftover-remove", bad), null, JSON.stringify(bad));
	assert.deepEqual(hostInputOf("leftover-remove", { name: "pi-job-repeat_a_1" }), { name: "pi-job-repeat_a_1" });
	// A leftover that appeared since the preview changes what Remove all would remove: stale, nothing removed.
	const all = await w.ops.plan("leftover-remove", { all: true });
	w.state.rows = [...w.state.rows, { name: "pi-job-gh-3", venue: "local" }];
	assert.deepEqual(await w.ops.apply("leftover-remove", { all: true }, all.digest), { state: "refused", reason: "plan-stale" });
	assert.deepEqual(w.removes, []);
});

test("leftover-remove: a job that takes a name between the plan and the apply keeps it; a venue that would not remove one, or did not answer, is said per container", async () => {
	const rows = [{ name: "pi-job-a", venue: "local" }, { name: "pi-job-b", venue: "openshell" }, { name: "pi-job-c", venue: "local" }];
	const removes = [];
	// The gate admits a retry of job `a` after the plan the apply takes again: its container name is held from then on, and
	// the apply asks again right before each removal.
	let asked = 0;
	const held = () => (++asked <= 2 ? new Set() : new Set(["pi-job-a"]));
	const ops = makeHostOperations({ host: "worker-a", leftovers: { list: async () => ({ rows, unread: [] }), held, remove: async (name, venue) => { removes.push([name, venue]); return name === "pi-job-b" ? false : name === "pi-job-c" ? null : true; } } });
	const plan = await ops.plan("leftover-remove", { all: true });
	const applied = await ops.apply("leftover-remove", { all: true }, plan.digest);
	assert.deepEqual(applied.plan.leftovers.map((l) => [l.name, l.outcome]), [["pi-job-a", "held"], ["pi-job-b", "running"], ["pi-job-c", "unknown"]]);
	assert.deepEqual([applied.state, applied.reason, applied.effects], ["refused", "leftover-held", []]);
	assert.ok(!removes.some(([n]) => n === "pi-job-a"), "the name a job took since the plan is never removed");
	assert.deepEqual(removes, [["pi-job-b", "openshell"], ["pi-job-c", "local"]]);
	assert.equal(valid("leftover-remove", "apply", applied), true);
	// Some removed and some not: partial, with the effect.
	const mixed = makeHostOperations({ host: "worker-a", leftovers: { list: async () => ({ rows, unread: [] }), held: () => new Set(), remove: async (name) => name !== "pi-job-b" } });
	const got = await mixed.apply("leftover-remove", { all: true }, (await mixed.plan("leftover-remove", { all: true })).digest);
	assert.deepEqual([got.state, got.reason, got.effects], ["partial", "process-failed", ["remove-leftover"]]);
});

test("leftover-remove: a venue that cannot be listed is named and never read as empty; no held names known, nothing planned; no seam, unsupported", async () => {
	const w = leftoverWorld({ rows: [{ name: "pi-job-a", venue: "local" }], unread: ["podman"] });
	const plan = await w.ops.plan("leftover-remove", { all: true });
	assert.deepEqual(plan.plan.unread, ["podman"]);
	assert.equal(plan.state, "planned");
	assert.deepEqual((await w.ops.plan("leftover-remove", { name: "pi-job-elsewhere" })).reason, "unavailable", "not listed on a venue that could not be listed is not known, never gone");
	const blind = leftoverWorld({ rows: [], unread: ["local"] });
	assert.equal((await blind.ops.plan("leftover-remove", { all: true })).reason, "unavailable");
	w.state.throwList = true;
	assert.equal((await w.ops.plan("leftover-remove", { all: true })).reason, "unavailable");
	const noHeld = makeHostOperations({ host: "worker-a", leftovers: { list: async () => ({ rows: [{ name: "pi-job-a", venue: "local" }], unread: [] }), held: () => { throw new Error("x"); }, remove: async () => true } });
	assert.equal((await noHeld.plan("leftover-remove", { all: true })).reason, "unavailable", "what the running jobs hold must be known before anything is planned");
	assert.equal((await makeHostOperations({ host: "worker-a" }).plan("leftover-remove", { all: true })).reason, "unsupported");
	// At most 32 per request, sorted; the rest counted for another Remove all.
	const many = leftoverWorld({ rows: Array.from({ length: 40 }, (_, i) => ({ name: `pi-job-${String(i).padStart(2, "0")}`, venue: "local" })) });
	const capped = await many.ops.plan("leftover-remove", { all: true });
	assert.deepEqual([capped.plan.leftovers.length, capped.plan.more, capped.plan.leftovers[0].name], [32, 8, "pi-job-00"]);
	assert.equal(valid("leftover-remove", "plan", capped), true);
});

function importWorld({ overlayDir = "/srv/deploy/pi-global", facts = { models: true, skills: 2, append: true, mcp: false, extensions: ["lint"], extensionsMore: 0, blocked: 1, disabled: 0, packages: ["pi-web"], packagesMore: 0 } } = {}) {
	const spawner = spawnerFake();
	const state = { facts };
	const ops = makeHostOperations({ host: "worker-a", importPi: { overlayDir, boundMs: 600_000, spawner, survey: () => state.facts } });
	return { ops, spawner, state };
}

test("import-pi: the plan says what it would stage, names and counts; the apply starts the bounded child once, and a setup that changed since the preview is stale", async () => {
	const w = importWorld();
	const plan = await w.ops.plan("import-pi", {});
	assert.equal(plan.state, "planned");
	assert.deepEqual(plan.plan, { boundSec: 600, running: false, models: true, skills: 2, append: true, mcp: false, extensions: ["lint"], extensionsMore: 0, blocked: 1, disabled: 0, packages: ["pi-web"], packagesMore: 0 });
	assert.equal(valid("import-pi", "plan", plan), true);
	assert.equal(w.spawner.runs, 0, "a plan starts nothing");
	w.state.facts = { ...w.state.facts, extensions: ["lint", "new-one"] };
	assert.deepEqual(await w.ops.apply("import-pi", {}, plan.digest), { state: "refused", reason: "plan-stale" }, "an extension added since the preview: nothing is imported the person did not see");
	assert.equal(w.spawner.runs, 0);
	const fresh = await w.ops.plan("import-pi", {});
	assert.deepEqual(await w.ops.apply("import-pi", {}, fresh.digest), { state: "applied", reason: "ready", effects: ["start-import"] });
	assert.equal(w.spawner.runs, 1);
	assert.deepEqual(await w.ops.apply("import-pi", {}, fresh.digest), { state: "unchanged", reason: "running" }, "one at a time");
	assert.equal((await w.ops.plan("import-pi", {})).reason, "running");
	assert.equal(w.spawner.runs, 1);
});

test("import-pi refuses before anything runs: no overlay folder, no pi setup, a literal key; a survey outside the contract is never passed on", async () => {
	assert.equal((await importWorld({ overlayDir: null }).ops.plan("import-pi", {})).reason, "no-overlay-dir");
	assert.equal((await importWorld({ facts: { refusal: "no-pi-setup" } }).ops.plan("import-pi", {})).reason, "no-pi-setup");
	const secret = importWorld({ facts: { refusal: "pi-literal-secret" } });
	assert.equal((await secret.ops.apply("import-pi", {}, "e".repeat(64))).reason, "pi-literal-secret");
	assert.equal(secret.spawner.runs, 0);
	assert.equal((await makeHostOperations({ host: "worker-a" }).plan("import-pi", {})).reason, "unsupported");
	// A name that is a path or a file's text fails the contract, so the consumer says unavailable rather than pass it on.
	const leaky = await importWorld({ facts: { models: true, skills: 0, append: false, mcp: false, extensions: ["../../etc/passwd"], extensionsMore: 0, blocked: 0, disabled: 0, packages: [], packagesMore: 0 } }).ops.plan("import-pi", {});
	assert.equal(valid("import-pi", "plan", leaky), false);
});

// ---- pi-update and canary (issue #1293 PR 6c) -------------------------------------------------------------------------------

/** The deployment's setup lock as the operations take it: who holds it now, how often it was taken and given back. */
function lockFake() {
	const l = { held: false, taken: 0, released: 0, busy: false };
	l.take = () => {
		if (l.busy || l.held) return { refusal: "setup-busy" };
		l.held = true;
		l.taken++;
		return { release() { if (l.held) { l.held = false; l.released++; } } };
	};
	return l;
}

function piWorld({ facts = { path: "/home/pi/.local/bin/pi", installed: "1.7.0", tested: "1.8.0", newest: "1.8.0", checks: "passing", lookAt: instant - 3_600_000 }, starts = true } = {}) {
	const lock = lockFake();
	const state = { facts, running: false, starts, release: null, started: [] };
	const piUpdate = {
		boundMs: 600_000,
		survey: async () => state.facts,
		running: () => state.running,
		last: () => null,
		start(args, release) {
			if (!state.starts) return false;
			state.running = true;
			state.release = release;
			state.started.push(args);
			return true;
		},
	};
	return { ops: makeHostOperations({ host: "worker-a", piUpdate, lock: lock.take }), lock, state, end() { state.running = false; state.release?.(); } };
}

test("pi-update: the plan says which pi runs, what the look found newest and its checks; the apply starts the child once, under the setup lock until it ends", async () => {
	const w = piWorld();
	const plan = await w.ops.plan("pi-update", {});
	assert.equal(plan.state, "planned");
	assert.deepEqual(plan.plan, { boundSec: 600, running: false, installed: "1.7.0", tested: "1.8.0", newest: "1.8.0", checks: "passing", lookAt: instant - 3_600_000, last: null });
	assert.equal(valid("pi-update", "plan", plan), true);
	assert.equal(w.lock.taken, 0, "a plan takes no lock and starts nothing");
	assert.deepEqual(await w.ops.apply("pi-update", {}, plan.digest), { state: "applied", reason: "ready", effects: ["start-pi-update"] });
	assert.deepEqual(w.state.started, [{ path: "/home/pi/.local/bin/pi", installed: "1.7.0" }]);
	assert.equal(w.lock.held, true, "the lock outlives the answer: held while the child runs");
	assert.deepEqual(await w.ops.apply("pi-update", {}, plan.digest), { state: "refused", reason: "setup-busy" }, "a second while it runs: the lock says busy");
	assert.equal((await w.ops.plan("pi-update", {})).reason, "running");
	w.end();
	assert.deepEqual([w.lock.held, w.lock.released], [false, 1], "given back when the child ends");
});

test("pi-update: a pi that changed since the preview is stale, no own pi is refused, a lock held elsewhere is busy, and a child that did not start gives the lock back", async () => {
	const w = piWorld();
	const plan = await w.ops.plan("pi-update", {});
	w.state.facts = { ...w.state.facts, installed: "1.7.1" };
	assert.deepEqual(await w.ops.apply("pi-update", {}, plan.digest), { state: "refused", reason: "plan-stale" });
	assert.deepEqual([w.lock.held, w.state.started.length], [false, 0], "nothing started, the lock given back");
	w.state.facts = { ...w.state.facts, installed: "1.7.0", path: "/opt/other/pi" };
	const moved = await w.ops.plan("pi-update", {});
	assert.notEqual(moved.digest, plan.digest, "the digest binds the pi's path");
	assert.deepEqual(await w.ops.apply("pi-update", {}, plan.digest), { state: "refused", reason: "plan-stale" }, "another pi at the same version is not the one previewed");
	assert.equal((await piWorld({ facts: { refusal: "no-own-pi" } }).ops.plan("pi-update", {})).reason, "no-own-pi");
	const busy = piWorld();
	busy.lock.busy = true;
	const p = await busy.ops.plan("pi-update", {});
	assert.deepEqual(await busy.ops.apply("pi-update", {}, p.digest), { state: "refused", reason: "setup-busy" }, "an upgrade or a setup step holds the lock: no update beside it");
	const dud = piWorld({ starts: false });
	const d = await dud.ops.plan("pi-update", {});
	assert.deepEqual(await dud.ops.apply("pi-update", {}, d.digest), { state: "refused", reason: "process-failed" });
	assert.deepEqual([dud.lock.held, dud.lock.released], [false, 1]);
	assert.equal((await makeHostOperations({ host: "worker-a" }).plan("pi-update", {})).reason, "unsupported");
	// A survey outside the contract (a path where a version goes) is never passed on.
	const leaky = await piWorld({ facts: { path: "/x/pi", installed: "/etc/passwd", tested: null, newest: null, checks: null, lookAt: null } }).ops.plan("pi-update", {});
	assert.equal(valid("pi-update", "plan", leaky), false);
});

const canaryInput = { role: "editor", model: "anthropic/claude-sonnet-4-5", flow: "edit", count: 2, capUsd: "1.5" };

function canaryWorld({ facts = { capMicros: 1_500_000, sources: 2, shareMicros: 750_000 }, starts = true } = {}) {
	const state = { facts, running: false, starts, started: [] };
	const canary = { survey: async () => state.facts, running: () => state.running, last: () => null, start(input) { if (!state.starts) return false; state.running = true; state.started.push(input); return true; } };
	return { ops: makeHostOperations({ host: "worker-a", canary }), state };
}

test("canary: the plan says what it replays, its share of the cap and its bound; the apply starts the bounded child once, for exactly the options previewed", async () => {
	const w = canaryWorld();
	const plan = await w.ops.plan("canary", canaryInput);
	assert.equal(plan.state, "planned");
	assert.deepEqual(plan.plan, { role: "editor", model: "anthropic/claude-sonnet-4-5", flow: "edit", count: 2, capMicros: 1_500_000, sources: 2, shareMicros: 750_000, boundMin: 70, running: false, last: null });
	assert.equal(valid("canary", "plan", plan), true);
	assert.deepEqual(await w.ops.apply("canary", { ...canaryInput, capUsd: "15" }, plan.digest), { state: "refused", reason: "plan-stale" }, "a cap other than the previewed one is not this preview");
	assert.deepEqual(w.state.started, []);
	assert.deepEqual(await w.ops.apply("canary", canaryInput, plan.digest), { state: "applied", reason: "ready", effects: ["start-canary"] });
	assert.deepEqual(w.state.started, [canaryInput]);
	assert.deepEqual(await w.ops.apply("canary", canaryInput, plan.digest), { state: "unchanged", reason: "running" }, "one at a time");
	assert.equal((await w.ops.plan("canary", canaryInput)).reason, "running");
	const dud = canaryWorld({ starts: false });
	const d = await dud.ops.plan("canary", canaryInput);
	assert.deepEqual(await dud.ops.apply("canary", canaryInput, d.digest), { state: "refused", reason: "process-failed" });
});

test("canary: what it would refuse first is refused before anything runs, at the plan and again at the apply", async () => {
	for (const reason of ["canary-venue", "canary-model", "canary-no-sources", "canary-busy", "canary-window", "canary-room", "canary-scope", "canary-sandbox"]) {
		const w = canaryWorld();
		const plan = await w.ops.plan("canary", canaryInput);
		w.state.facts = { refusal: reason };
		assert.deepEqual(await w.ops.apply("canary", canaryInput, plan.digest), { state: "refused", reason }, `${reason}: judged again at the apply`);
		assert.equal((await w.ops.plan("canary", canaryInput)).reason, reason);
		assert.deepEqual(w.state.started, []);
	}
	assert.equal((await makeHostOperations({ host: "worker-a" }).plan("canary", canaryInput)).reason, "unsupported");
});
