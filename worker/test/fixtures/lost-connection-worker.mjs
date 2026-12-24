/**
 * One worker process for lost-connection.integration.test.mjs (issue #1595): the real `createWorker` with its processor, and the real
 * sandbox and host request consumers wired as start.mjs wires them, over the Valkey at argv[2]. The container and the forge are stand-ins. It tells its
 * parent what happens and does what the parent asks: end a client for good, or a restart once its jobs are done.
 */
import { mkdirSync, mkdtempSync } from "node:fs";
import { join } from "node:path";
import { parseConnection, makeRedisClient } from "../../src/connection.mjs";
import { startHostRequestsWorker } from "../../src/host-requests.mjs";
import { createWorker } from "../../src/index.mjs";
import { startSandboxPrepareWorker } from "../../src/sandbox-prepare-requests.mjs";
import { makeWorkerRestart } from "../../src/worker-restart.mjs";

const [, , url, dir, jobMs, requestMs] = process.argv;
const say = (event, more = {}) => { process.send?.({ event, ...more }); };
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const redis = makeRedisClient(url);
redis.on("error", () => {});
let abort = () => {};
const deps = {
	log: (name, fields) => say("log", { name, fields }), redis, caps: { day: 100, week: null, month: null }, softHoldPct: null, sessionsDir: null,
	imagePreflight: async () => ({ ok: true, piVersion: "1.11.0" }), mintToken: async () => "token", isDefaultBranchProtected: async () => true,
	prepareWorkspace: async () => { const jobDir = mkdtempSync(join(dir, "job-")); const workspace = join(jobDir, "workspace"); mkdirSync(workspace); return { workspace, workspaceDir: workspace, jobDir }; },
	runContainer: async () => {
		say("container");
		const aborted = await Promise.race([sleep(Number(jobMs)).then(() => false), new Promise((resolve) => { abort = () => resolve(true); })]);
		say("container-ended", { aborted });
		return { code: aborted ? 137 : 0, aborted };
	},
	collectChain: async () => ({ enqueued: 0, refused: 0 }), cleanup: async () => {}, comment: async () => {},
};
const closers = [];
const worker = createWorker({
	connection: parseConnection(url), concurrency: 2, redis, deps, extraClosers: closers, name: "lost", stopContainer: async () => abort(),
	getSettings: () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 100, weeklyCap: null, monthlyCap: null, concurrency: 2, softHoldPct: null }),
	recordRun: async ({ result, error }) => say("record", { outcome: result?.outcome ?? "failed", reason: result?.reason ?? error?.message ?? null }),
});
worker.on("error", () => {});
let sandbox;
const startSandbox = () => {
	sandbox = startSandboxPrepareWorker({
		connection: parseConnection(url), host: "lost", log: deps.log, supervisor: worker.consumerSupervisor, replace: startSandbox, workerOptions: { runRetryDelay: 200 },
		prepare: async ({ id }) => { say("request", { id }); await sleep(Number(requestMs)); say("request-ended", { id }); return { ok: true }; },
	});
	sandbox.on("error", () => {});
};
startSandbox();
const slow = async () => { say("host-request"); await sleep(Number(requestMs)); say("host-request-ended"); return { state: "refused", reason: "unavailable" }; };
const host = startHostRequestsWorker({ connection: parseConnection(url), host: "lost", operations: { plan: slow, apply: slow } });
host.on("error", () => {});
closers.push({ close: () => sandbox.close() }, { close: () => host.close() });
const restart = makeWorkerRestart({ supervisor: { stop: () => { worker.consumerSupervisor.stop(); say("pickup-stopped"); } }, workers: () => [worker], atRest: () => worker.leftJobsRest(), stop: () => worker.stop?.(), log: deps.log });
process.on("message", ({ end, restartIn, count }) => {
	if (count) return void say("sockets", { open: process.getActiveResourcesInfo().filter((kind) => kind === "TCPSocketWrap").length });
	if (restartIn) return void restart.schedule({ mode: "drained", deadlineMs: restartIn });
	const of = { sandbox, host, shared: worker }[end[0]];
	(end[1] === "blocking" ? of.blockingConnection : of.connection)._client.disconnect();
});
await Promise.all([worker.waitUntilReady(), sandbox.waitUntilReady(), host.waitUntilReady()]);
say("ready");
