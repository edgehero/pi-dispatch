import assert from "node:assert/strict";
import { after, test } from "node:test";
import * as fs from "node:fs";
import { makeRedisClient, parseConnection } from "../src/connection.mjs";
import { makeConsumerSupervisor } from "../src/consumer-supervision.mjs";
import { hostRetryKey } from "../src/host-lost.mjs";
import { readJournal, writeJournal } from "../src/machine-journal.mjs";
import { machineBeforeWorker, wireMachine } from "../src/machine-wiring.mjs";
import { hostQueueName, makeQueue } from "../src/queue.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1361 (DES-MACHINE-LEAVES-NOTHING-UNREAD): the parts as the worker holds them. A real worker on a real queue under the
// real supervisor, with a job that really runs: what a stand-in for any of these said was not what the worker does.

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("the machine wiring tests require VALKEY_TEST_URL");
const opts = { skip: url ? false : "needs VALKEY_TEST_URL", timeout: 60_000 };
const redis = url ? makeRedisClient(url) : null;
let n = 0;
after(() => redis?.disconnect());
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(check, what, ms = 10_000) {
	for (const end = performance.now() + ms; !(await check()); await sleep(20)) if (performance.now() > end) throw new Error(`it did not happen in time: ${what}`);
}

/** One machine: its own queue, a worker that runs `long` jobs until `end(id)`, and the wiring over both. */
async function machine({ hold = false, dir = tempDir("machine-wiring-"), host = `wired-t${process.pid}x${++n}` } = {}) {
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
		config: { workerName: host, workerNameDeclared: true, backends: [], valkeyUrl: url, triggersFile: `${dir}/triggers.json` }, env: { VALKEY_URL: url }, redis, connection: () => parseConnection(url), deployDir: dir, home: dir, cliPath: "/nowhere", own: "0.0.0", managed: true, platform: "darwin",
		restart: { schedule: (how) => { restarts.push(how); return true; } }, supervisor: () => supervisor, workers: () => [w], runningJobs: () => [], residents: () => [], connections: async () => [], questions: null, folderTasks: null,
		launch: async () => { launched.push(1); return true; }, spawnFn: () => { throw new Error("nothing is spawned here"); }, log: (event, fields) => logs.push([event, fields]),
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
		await until(() => m.logs.some(([e, f]) => e === "machine_retire_off" && f.why === "job-waits-here"), "it is off");
		await m.q.add("j", {}, { jobId: "next" });
		await until(() => m.started.includes("next"), "work is taken again");
		assert.deepEqual([m.restarts, m.faults, m.supervisor.holds()], [[], [], []]);
	} finally { await m.close(); }
});
