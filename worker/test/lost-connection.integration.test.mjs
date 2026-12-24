import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { makeRedisClient, parseConnection } from "../src/connection.mjs";
import { enqueueHostRequest, makeHostRequestsQueue } from "../src/host-requests.mjs";
import { enqueueForgeJob, makeQueue } from "../src/queue.mjs";
import { enqueueSandboxPreparation, makeSandboxPrepareQueue } from "../src/sandbox-prepare-requests.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1595 (REQ-CONSUMER-LIVENESS), whole: a real worker process with a job that runs loses one connection for good. The parts have
// tests of their own; what these hold is that createWorker and the sandbox consumer use them, and that the process ends or goes on.

const base = process.env.VALKEY_TEST_URL;
if (!base && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("the lost connection tests require VALKEY_TEST_URL");
const opts = { skip: base ? false : "needs VALKEY_TEST_URL", timeout: 60_000 };
// Database 1, where no other file has a queue: the worker reads the shared one, whose name every deployment has. The files run side by
// side, so what steer-inbox.test.mjs keeps there (`run:inbox:*`, `run:steer:*`) is left alone, and the database is never emptied whole.
const url = base ? Object.assign(new URL(base), { pathname: "/1" }).href : null;
const WORKER = fileURLToPath(new URL("./fixtures/lost-connection-worker.mjs", import.meta.url));

/** A worker with a job that runs, and what it said since (`seen`). */
async function running(t, { jobMs, requestMs = 0 }) {
	const jobs = makeQueue(parseConnection(url));
	const requests = makeSandboxPrepareQueue(parseConnection(url), { host: "lost" });
	const hostRequests = makeHostRequestsQueue(parseConnection(url), { host: "lost" });
	const redis = makeRedisClient(url);
	const clear = async () => { const mine = (await redis.keys("*")).filter((key) => !/^run:(?:inbox|steer):/.test(key)); if (mine.length > 0) await redis.del(...mine); };
	await clear();
	const seen = [];
	const child = fork(WORKER, [url, tempDir("lost-connection-"), String(jobMs), String(requestMs)], { stdio: ["ignore", "ignore", "inherit", "ipc"] });
	const ended = new Promise((resolve) => child.on("exit", (code, signal) => resolve({ code, signal })));
	child.on("message", (m) => seen.push(m));
	t.after(async () => { child.kill("SIGKILL"); await ended; await clear(); await Promise.all([jobs.close(), requests.close(), hostRequests.close()]); redis.disconnect(); });
	const said = (event, name) => seen.find((m) => m.event === event && (name === undefined || m.name === name || m.id === name));
	const until = async (event, name, ms = 20_000) => {
		for (const end = performance.now() + ms; !said(event, name); await new Promise((r) => { setTimeout(r, 20); })) if (performance.now() > end) throw new Error(`not seen in time: ${event} ${name ?? ""}; seen: ${JSON.stringify(seen).slice(0, 900)}`);
		return said(event, name);
	};
	await until("ready");
	await enqueueForgeJob(jobs, "github", { repo: "o/r", target: { type: "issue", number: 7, title: "t", body: "b" }, flow: "fix", provider: "anthropic", model: "m", maxTurns: 5, trigger: { event: "issues", action: "labeled", deliveryId: randomBytes(8).toString("hex"), sender: { id: 1 }, matched: { index: 0, type: "label", label: "go" } } });
	await until("container");
	const request = async () => {
		const id = `sb-${randomBytes(16).toString("hex")}`;
		const out = await enqueueSandboxPreparation(requests, { id, host: "lost", by: "rob", op: "prepare", repo: "o/r", ref: "main", triggerIndex: 0, triggerDigest: "a".repeat(64), planDigest: "b".repeat(64), pin: false });
		assert.equal(out.refused, undefined, JSON.stringify(out));
		return id;
	};
	/** How the process ended, or a failure where it does not: one that loops hears no signal, and only `SIGKILL` ends it. */
	const exit = (ms) => { let timer; return Promise.race([ended, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`the process did not end within ${ms} ms; seen: ${JSON.stringify(seen).slice(0, 900)}`)), ms); })]).finally(() => clearTimeout(timer)); };
	/** How many connections the worker has open, as it counts them itself. */
	const sockets = async () => { const at = seen.length; child.send({ count: true }); for (;;) { const m = seen.slice(at).find((x) => x.event === "sockets"); if (m) return m.open; await new Promise((r) => { setTimeout(r, 20); }); } };
	const askHost = async () => assert.equal((await enqueueHostRequest(hostRequests, { id: randomBytes(16).toString("hex"), host: "lost", by: "rob", op: "doctor", phase: "plan" })).state, "pending");
	return { child, seen, until, exit, request, askHost, sockets };
}

test("the job queue's blocking connection ends for good: the running job finishes, and then the worker restarts", opts, async (t) => {
	const w = await running(t, { jobMs: 1_500 });
	w.child.send({ end: ["shared", "blocking"] });
	assert.deepEqual(await w.exit(20_000), { code: 1, signal: null });
	assert.equal((await w.until("container-ended")).aborted, false);
	assert.deepEqual(await w.until("record"), { event: "record", outcome: "completed", reason: null });
	assert.equal((await w.until("log", "consumer_failed")).fields.client, "blocking");
	assert.equal((await w.until("log", "consumer_failed_drained")).fields.ended, "idle");
});

test("a restart asked for meanwhile, once the jobs are done, does not end the job either", opts, async (t) => {
	const w = await running(t, { jobMs: 3_000 });
	w.child.send({ end: ["shared", "blocking"] });
	await w.until("log", "consumer_failed");
	w.child.send({ restartIn: 30_000 });
	await w.until("pickup-stopped");
	assert.equal(w.seen.some((m) => m.event === "container-ended"), false, "the restart began while the job ran");
	const { signal } = await w.exit(20_000);
	assert.equal(signal, null);
	assert.equal((await w.until("container-ended")).aborted, false);
	assert.equal((await w.until("record")).outcome, "completed");
});

test("the connection that keeps the jobs' locks ends for good: the job is stopped and the process ends at once, and never hangs", opts, async (t) => {
	const w = await running(t, { jobMs: 60_000 });
	w.child.send({ end: ["shared", "queue"] });
	assert.deepEqual(await w.exit(15_000), { code: 1, signal: null });
	assert.equal((await w.until("log", "consumer_failed_drained")).fields.ended, "locks-lost");
	assert.equal((await w.until("container-ended")).aborted, true);
	assert.equal(w.seen.some((m) => m.name === "consumer_shutdown_timeout"), false, "within its bound");
});

test("a sandbox connection ends for good, at rest or in a request: a new consumer takes over, the job goes on, and the worker still hears a stop", opts, async (t) => {
	for (const end of ["blocking", "queue"]) {
		const w = await running(t, { jobMs: 5_000, requestMs: end === "queue" ? 600 : 0 });
		const before = await w.sockets();
		if (end === "queue") await w.until("request", await w.request());
		w.child.send({ end: ["sandbox", end] });
		const replaced = await w.until("log", "consumer_replaced");
		assert.deepEqual([replaced.fields.role, replaced.fields.client, replaced.fields.replaced], ["sandbox", end, 1]);
		await w.until("request-ended", await w.request());
		assert.equal((await w.until("container-ended")).aborted, false);
		assert.equal((await w.until("record")).outcome, "completed");
		assert.equal(await w.sockets(), before, "the dead consumer's connections are closed");
		assert.equal(w.seen.some((m) => m.name === "consumer_failed"), false);
		w.child.kill("SIGTERM");
		assert.deepEqual(await w.exit(15_000), { code: 0, signal: null });
	}
});

test("the host request consumer's connection ends for good in a request: a stop still ends the process", opts, async (t) => {
	const w = await running(t, { jobMs: 60_000, requestMs: 800 });
	await w.askHost();
	await w.until("host-request");
	w.child.send({ end: ["host", "queue"] });
	w.child.kill("SIGTERM");
	assert.deepEqual(await w.exit(15_000), { code: 0, signal: null });
	assert.ok(await w.until("host-request-ended"));
});
