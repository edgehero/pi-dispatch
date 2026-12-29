import assert from "node:assert/strict";
import { after, test } from "node:test";
import { EventEmitter } from "node:events";
import * as fs from "node:fs";
import net from "node:net";
import { makeRedisClient, parseConnection } from "../src/connection.mjs";
import { makeConsumerSupervisor } from "../src/consumer-supervision.mjs";
import { hostRetryKey } from "../src/host-lost.mjs";
import { hostRenamedKey, readJournal, readRenamed, writeJournal, writeRenamed } from "../src/machine-journal.mjs";
import { hostMovingKey, moveJobs } from "../src/machine-names.mjs";
import { machineBeforeWorker, wireMachine } from "../src/machine-wiring.mjs";
import { makeQuestionStore } from "../src/question-record.mjs";
import { hostQueueName, makeQueue } from "../src/queue.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1361 (DES-MACHINE-LEAVES-NOTHING-UNREAD): the parts as the worker holds them. A real worker on a real queue under the
// real supervisor, with a job that really runs: what a stand-in for any of these said was not what the worker does.

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("the machine wiring tests require VALKEY_TEST_URL");
const opts = { skip: url ? false : "needs VALKEY_TEST_URL", timeout: 60_000 };
const MASK = process.umask();
const redis = url ? makeRedisClient(url) : null;
let n = 0;
after(() => redis?.disconnect());
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(check, what, ms = 10_000) {
	for (const end = performance.now() + ms; !(await check()); await sleep(20)) if (performance.now() > end) throw new Error(`it did not happen in time: ${what}`);
}

/** One machine: its own queue, a worker that runs `long` jobs until `end(id)`, and the wiring over both. */
async function machine({ hold = false, triggersFile, valkeyUrl = url, config = {}, over = {}, dir = tempDir("machine-wiring-"), host = `wired-t${process.pid}x${++n}` } = {}) {
	const { Worker } = await import("bullmq");
	const q = makeQueue(parseConnection(url), { name: hostQueueName(host) });
	const started = [], ends = new Map(), faults = [], restarts = [], launched = [], logs = [];
	const w = new Worker(q.name, async (job) => { started.push(job.id); if (job.data.long) await new Promise((r) => ends.set(job.id, r)); }, { connection: parseConnection(url), autorun: false, maxStalledCount: 0, drainDelay: 0.3, concurrency: 3 });
	w.on("error", () => {});
	const supervisor = makeConsumerSupervisor({ onFatal: (fault) => { faults.push(fault); for (const end of ends.values()) end(); } });
	supervisor.attach(w, "host");
	if (hold) supervisor.hold("machine-retire");
	await w.waitUntilReady();
	const wired = wireMachine({
		umask: MASK,
		config: { workerName: host, workerNameDeclared: true, backends: [], valkeyUrl, triggersFile: triggersFile === undefined ? `${dir}/triggers.json` : triggersFile, ...config }, env: { VALKEY_URL: url }, redis, connection: () => parseConnection(url), deployDir: dir, home: dir, cliPath: "/nowhere", own: "0.0.0", managed: true, platform: "darwin",
		restart: { schedule: (how) => { restarts.push(how); return true; } }, supervisor: () => supervisor, workers: () => [w], runningJobs: () => [], residents: () => [], connections: async () => [], mcpSignIns: () => [], questions: makeQuestionStore({ redis }), folderTasks: { rows: async () => [] },
		launch: async () => { launched.push(1); return true; }, spawnFn: () => { throw new Error("nothing is spawned here"); }, log: (event, fields) => logs.push([event, fields]), ...over,
	});
	return { host, dir, q, w, supervisor, wired, started, ends, faults, restarts, launched, logs, async close() {
		for (const end of ends.values()) end();
		supervisor.stop();
		await wired.close();
		await w.close();
		await redis.del(hostRetryKey(host));
		await q.obliterate({ force: true });
		await q.close();
	} };
}
const journal = (m, over = {}) => writeJournal(m.dir, { v: 1, op: "retire", host: m.host, jobs: "none", until: Date.now() + 30_000, at: Date.now(), by: "alice", ...over }, { fs });

test("past the deadline: the job still runs and ends by itself, the queue is as it was, and the worker takes the next one", opts, async () => {
	const m = await machine();
	try {
		await m.q.add("j", { long: true }, { jobId: "runs" });
		await until(() => m.started.includes("runs"), "the job runs");
		journal(m, { until: Date.now() + 400 });
		m.wired.start();
		await until(() => m.logs.some(([e]) => e === "machine_retire_off"), "the retirement is off");
		assert.deepEqual([m.faults, m.restarts, m.launched], [[], [], []], "no fault, no restart, nothing handed on");
		assert.equal(await (await m.q.getJob("runs")).getState(), "active", "nobody ended it");
		assert.equal(readJournal(m.dir).journal, null);
		assert.equal(await m.q.isPaused(), false);
		await m.q.add("j", {}, { jobId: "next" });
		await until(() => m.started.includes("next"), "it takes work again beside the job that runs");
		m.ends.get("runs")();
		await until(async () => (await m.q.getJob("runs")).finishedOn > 0, "it ended by itself");
	} finally { await m.close(); }
});

test("in time: the running job ends first, none is taken meanwhile, and then the rest is handed on", opts, async () => {
	const m = await machine();
	try {
		await m.q.add("j", { long: true }, { jobId: "runs" });
		await until(() => m.started.includes("runs"), "the job runs");
		journal(m);
		m.wired.start();
		await sleep(700);
		assert.deepEqual([m.launched, m.faults, await (await m.q.getJob("runs")).getState()], [[], [], "active"], "it is waited for");
		m.ends.get("runs")();
		await until(() => m.launched.length === 1, "handed on");
		assert.ok((await m.q.getJob("runs")).finishedOn > 0);
		assert.deepEqual([m.faults, m.restarts, readJournal(m.dir).journal.drained], [[], [], true]);
	} finally { await m.close(); }
});

test("a job that now waits for this very machine calls it off the same way: no restart, and work is taken again", opts, async () => {
	const m = await machine();
	try {
		await redis.hset(hostRetryKey(m.host), "f", "{}");
		journal(m);
		m.wired.start();
		await until(() => m.logs.some(([e, f]) => e === "machine_retire_off" && f.why === "machine-bound"), "it is off");
		await m.q.add("j", {}, { jobId: "next" });
		await until(() => m.started.includes("next"), "work is taken again");
		assert.deepEqual([m.restarts, m.faults, m.supervisor.holds()], [[], [], []]);
	} finally { await m.close(); }
});

test("what comes while it waits holds it as it would have held the plan: a job, and an automation that names the machine", opts, async () => {
	for (const come of [
		async (m) => { await m.q.add("j", {}, { jobId: "late" }); },
		async (m) => { fs.writeFileSync(`${m.dir}/triggers.json`, JSON.stringify({ version: 5, triggers: [{ on: { type: "cron", id: "nightly", pattern: "0 0 1 1 *" }, run: { kind: "local", folder: m.dir, command: "look", worker: m.host } }] })); },
	]) {
		const m = await machine();
		try {
			await m.q.add("j", { long: true }, { jobId: "runs" });
			await until(() => m.started.includes("runs"), "the job runs");
			journal(m);
			m.wired.start();
			await until(() => m.supervisor.holds().length > 0, "nothing is taken");
			await come(m);
			m.ends.get("runs")();
			await until(() => m.logs.some(([e]) => e === "machine_retire_off"), "it is off");
			assert.deepEqual([m.logs.find(([e]) => e === "machine_retire_off")[1].why, m.launched, m.restarts, await m.q.isPaused()], ["machine-bound", [], [], false]);
			await m.q.add("j", {}, { jobId: "next" });
			await until(() => m.started.includes("next"), "work is taken again");
		} finally { await m.close(); }
	}
});

test("a plan and an MCP server that are signed in on this machine hold both; another machine's and one nobody asks for do not", opts, async () => {
	const row = (server, over = {}) => ({ server, ownerHost: "", state: "connected", ...over });
	const made = async (over) => {
		const [dir, host] = [tempDir("machine-wiring-"), `signs-t${process.pid}x${++n}`];
		fs.writeFileSync(`${dir}/.env`, `PI_WORKER_NAME=${host}\n`, { mode: 0o600 });
		return machine({ dir, host, valkeyUrl: "redis://10.9.9.9:6400", over: { ...over(host), consoleInstalled: async () => false, workerInstalled: async () => null, envFile: { dir, fs, uid: process.getuid(), processEnv: {}, platform: "darwin", bootCheck: () => {} } } });
	};
	const m = await made(() => ({ connections: async () => ["team"] }));
	const free = await made((host) => ({ mcpSignIns: () => [row("linear", { ownerHost: "other", state: "other-host" }), row("old", { ownerHost: host, state: "left-over" })] }));
	const unread = await made(() => ({ mcpSignIns: () => { throw new Error("mcp.json"); } }));
	const servers = await made((host) => ({ mcpSignIns: () => [row("notion", { ownerHost: host, state: "disconnected" }), row("linear", { ownerHost: host })] }));
	try {
		const asks = { rename: () => ({ to: `${m.host}-new` }), retire: () => ({ jobs: "none", deadlineMin: 5 }) };
		for (const [op, input] of Object.entries(asks)) {
			const said = async (w) => { const got = await w.wired.operations[op].plan(input()); return [got.reason, ...(got.plan?.bound ?? []).map((r) => [r.what, r.names])]; };
			assert.deepEqual(await said(m), ["machine-bound", ["subscription", ["team"]]], op);
			assert.deepEqual(await said(servers), ["machine-bound", ["mcp-sign-in", ["notion", "linear"]]], op);
			assert.deepEqual(await said(unread), ["bound-unread"], op);
			assert.notEqual((await said(free))[0], "machine-bound", op);
		}
	} finally { for (const w of [m, free, unread, servers]) await w.close(); }
});

test("a worker that starts again while its machine is retired takes no job, and hands the rest on", opts, async () => {
	const dir = tempDir("machine-wiring-"), host = `wired-t${process.pid}x${++n}`;
	const q = makeQueue(parseConnection(url), { name: hostQueueName(host) });
	await q.add("j", { kind: "github" }, { jobId: "waits" });
	journal({ dir, host }, { jobs: "move" });
	const before = () => machineBeforeWorker({ config: { workerName: host, workerNameDeclared: true }, deployDir: dir, connection: () => parseConnection(url) });
	assert.equal(await before(), "hold");
	const m = await machine({ hold: true, dir, host });
	try {
		m.wired.start();
		await until(() => m.launched.length === 1, "handed on");
		await sleep(700);
		assert.deepEqual([m.started, m.supervisor.holds().length], [[], 1], "it took nothing, and still does not");
		// Called off by the command meanwhile (machine finish): this worker takes work again without a restart.
		fs.rmSync(`${dir}/.pi-dispatch-machine.json`);
		assert.equal(await before(), "go");
	} finally { await m.close(); await q.close(); }
});

test("no image is pulled while this machine's jobs are held for a full disk: the guard's own word reaches the request", opts, async () => {
	for (const held of [true, false]) {
		const m = await machine({ over: { own: "9.9.9", disk: { guard: { pullHeld: () => held } } }, config: { backends: ["local"] } });
		try {
			// Past the hold it reads the machine's settings, which this one has none of.
			const got = await m.wired.operations["image-pull"].plan({ release: "9.9.9" }).catch(() => ({ reason: "went-on" }));
			assert.equal(got.reason === "disk-held", held, JSON.stringify(got));
		} finally { await m.close(); }
	}
});

test("a machine that starts under a name another one had takes that name's page back", opts, async () => {
	const m = await machine();
	try {
		await writeRenamed(redis, { from: m.host, to: "elsewhere", at: 1 });
		m.wired.start();
		await until(async () => (await readRenamed(redis, m.host)) === null, "its page does not say that it went");
	} finally { await redis.del(hostRenamedKey(m.host)); await m.close(); }
});

test("a machine as `init` leaves it, with no PI_TRIGGERS_FILE and nothing bound, can be renamed and retired", opts, async () => {
	const dir = tempDir("machine-wiring-");
	const m = await machine({ dir, triggersFile: null, valkeyUrl: "redis://198.51.100.7:6379", over: { envFile: { dir, home: dir, fs, uid: process.geteuid() }, lock: async () => ({ release() {} }), consoleInstalled: async () => false, workerInstalled: async () => null, spawnFn: () => { const child = new EventEmitter(); queueMicrotask(() => child.emit("error", Object.assign(new Error("no such program"), { code: "ENOENT" }))); return child; } } });
	try {
		await redis.hset(`host:h:${m.host}`, "name", m.host, "beatAt", String(Date.now()));
		fs.writeFileSync(`${dir}/.env`, `PI_WORKER_NAME=${m.host}\n`, { mode: 0o600 });
		const rename = await m.wired.operations.rename.plan({ to: `${m.host}-new` });
		const retire = await m.wired.operations.retire.plan({ jobs: "none", deadlineMin: 5 });
		assert.deepEqual([rename.state, rename.reason, retire.state, retire.reason], ["planned", "ready", "planned", "ready"]);
	} finally { await redis.del(`host:h:${m.host}`); await m.close(); }
});

test("its worker finishes a move that was cut short, at its start and again each minute, until it closes (#1715)", opts, async () => {
	const m = await machine({ hold: true, over: { movesLookMs: 3 } }), there = makeQueue(parseConnection(url), { name: `${m.q.name}-other` });
	const cut = async (id) => {
		await m.q.add("j", { kind: "github" }, { jobId: id });
		await redis.hset(hostMovingKey(m.host), id, there.name);
		await moveJobs(redis, m.q, async () => there, { stays: true });
	};
	const settled = async () => (await redis.exists(hostMovingKey(m.host))) === 0;
	// The record goes first and the worker says it a moment later, so a look is over once it is said.
	// It looks every 3 ms here, far sooner than a look is over: each move is still said once.
	const said = () => m.logs.filter(([event]) => event === "jobs_move_finished").map(([, f]) => f.jobs);
	let open = true;
	try {
		await cut(`${m.host}-1`);
		m.wired.start();
		await until(async () => (await settled()) && said().length === 1, "the look at its start");
		await cut(`${m.host}-2`);
		await until(async () => (await settled()) && said().length === 2, "a later look");
		assert.deepEqual(said(), [1, 1]);
		open = false;
		await m.wired.close();
		await cut(`${m.host}-3`);
		await sleep(250);
		assert.equal(await settled(), false);
	} finally { await redis.del(hostMovingKey(m.host)); if (open) await m.wired.close(); await there.obliterate({ force: true }); await there.close(); await m.close(); }
});

test("a look for a move that was cut short and never gets an answer does not hold back the later ones (#1715)", opts, async () => {
	// In front of Valkey: what the first look's connection says is kept, and only passed on at `release`.
	const real = parseConnection(url), waiting = [];
	const slow = net.createServer((socket) => { socket.on("error", () => {}); socket.pause(); waiting.push(socket); });
	await new Promise((resolve) => slow.listen(0, "127.0.0.1", resolve));
	const release = () => { for (const socket of waiting.splice(0)) { const to = net.connect(real.port, real.host ?? "127.0.0.1"); to.on("error", () => {}); socket.pipe(to).pipe(socket); } };
	let asked = 0;
	const connection = () => ((asked += 1) === 1 ? { ...real, host: "127.0.0.1", port: slow.address().port } : real);
	const m = await machine({ hold: true, over: { movesLookMs: 20, movesHungMs: 3000, connection } }), there = makeQueue(real, { name: `${m.q.name}-other` });
	const id = `${m.host}-1`, looks = () => m.logs.filter(([event]) => event === "jobs_move_finished").length;
	try {
		await m.q.add("j", { kind: "github" }, { jobId: id });
		await redis.hset(hostMovingKey(m.host), id, there.name);
		await moveJobs(redis, m.q, async () => there, { stays: true });
		asked = 0;
		m.wired.start();
		await until(() => waiting.length === 1, "the first look asks");
		await sleep(200);
		assert.deepEqual([asked, looks()], [1, 0], "held back while the first may still get its answer");
		await until(() => looks() === 1, "a later look finished it");
		assert.equal(await redis.exists(hostMovingKey(m.host)), 0);
	} finally {
		release();
		await redis.del(hostMovingKey(m.host)); await m.wired.close(); await sleep(100); await there.obliterate({ force: true }); await there.close(); await m.close();
		slow.close();
	}
});
