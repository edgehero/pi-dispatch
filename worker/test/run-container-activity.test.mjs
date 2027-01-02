import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createExitWriter } from "../../image/runner/src/exit-line.mjs";
import { isNeverStartedExit } from "../src/processor.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { containerEnvOf } from "./helpers/container-env.mjs";

// run-container imports env-allowlist -> @earendil-works/pi-ai, so this skips below the node floor and runs in CI
// (PI_DISPATCH_REQUIRE_WORKER_TESTS=1 makes a skip a hard failure), run-container.test.mjs's rule.
let mod;
let importError;
try {
	mod = await import("../src/run-container.mjs");
} catch (error) {
	importError = error;
}
if (!mod && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error(`run-container tests are REQUIRED here but pi-ai could not import.\n${importError}`);
const skip = mod ? false : `pi-ai not installed (node ${process.version} < 22.19.0); CI runs these`;

const HOST = { ANTHROPIC_API_KEY: "sk-real" };
const JOB = { kind: "local", provider: "anthropic", model: "m", maxTurns: 5 };
const MIN = 60_000;

/** A `docker` child the test ends by hand (`close(code)`), recording the argv and the spawn's options. */
function heldSpawn(recorder) {
	return (cmd, args, opts) => {
		recorder.args = args;
		recorder.opts = opts;
		const child = new EventEmitter();
		child.stdout = new EventEmitter();
		child.stderr = new EventEmitter();
		recorder.close = (code) => child.emit("close", code);
		return child;
	};
}

// Issue #1114: through the argv AND the spawn's env, so a bare name the client was given and one it was not read apart.
const envOf = (recorder) => containerEnvOf(recorder.args, recorder.opts);

/** A run with the watch asked for, on a binding venue, with a fake clock and a timer the test ticks. */
function watchedRun({ activityWatch = { idleMs: 15 * MIN, stallMs: 240 * MIN, keepWallClock: false }, stageLive, credentialRefresh = null, subscriptionAuth = [], makeCredentialDirectory, stageRun, openLiveTranscript = null, job = JOB, mcpGrants = undefined, checkpoint = null, recover = false } = {}) {
	const recorder = {};
	const h = { t: 1_000_000, ticks: [], armed: 0, stops: [], noted: [], logs: [], noSteps: [] };
	const jobDir = tempDir("activity-run-");
	const prepared = { workspace: jobDir, jobDir };
	const run = mod.makeRunContainer({
		image: "pi-job:x",
		hostEnv: HOST,
		spawnFn: heldSpawn(recorder),
		log: (event, fields) => h.logs.push({ event, ...fields }),
		activityClock: () => h.t,
		activityTimers: { setInterval: (fn) => (h.ticks.push(fn), { unref() {} }), clearInterval: () => (h.ticks = []) },
		...(stageLive ? { stageLive } : {}),
		...(makeCredentialDirectory ? { makeCredentialDirectory } : {}),
		...(stageRun ? { stageRun: (args) => stageRun(args, h) } : {}),
		openLiveTranscript,
	});
	const done = run({
		job,
		prepared,
		name: "pi-job-act-1",
		jobId: "act-1",
		subscriptionAuth,
		...(mcpGrants ? { mcpGrants } : {}),
		checkpoint,
		recover,
		activityWatch,
		onActivityArmed: () => (h.armed += 1),
		requestStop: (reason) => h.stops.push(reason),
		noteActivity: (fields) => h.noted.push(fields),
		noteNoStep: (facts) => h.noSteps.push(facts),
		...(credentialRefresh ? { credentialRefresh } : {}),
	});
	h.tick = (ms) => {
		h.t += ms;
		for (const fn of h.ticks) fn();
	};
	return { h, recorder, done, jobDir, prepared };
}

test("a watched run on a binding venue stages the transcript, hands the runner its limits and the wall clock over to the watch", { skip }, async () => {
	const { h, recorder, done } = watchedRun();
	await new Promise((resolve) => setImmediate(resolve));
	const env = envOf(recorder);
	assert.equal(env.PI_JOB_IDLE_MS, String(15 * MIN));
	assert.equal(env.PI_JOB_STALL_MS, String(240 * MIN));
	assert.equal(env.PI_SESSION_FILE, "/session/current.jsonl", "the counters' directory is mounted");
	assert.equal(h.armed, 1, "the wall clock is handed over at the spawn");
	recorder.close(0);
	await done;
	assert.equal(h.noted.length, 1);
	assert.equal(h.noted[0].channel, "file");
});

test("the backstop reads the counters beside the session file and stops a run whose counters stopped changing", { skip }, async () => {
	const { h, recorder, done, jobDir } = watchedRun();
	await new Promise((resolve) => setImmediate(resolve));
	const counters = join(jobDir, "session", "activity.json");
	writeFileSync(counters, '{"v":1,"steps":1,"active":1}\n');
	h.tick(15_000);
	// Activity every minute keeps it going well past the idle limit.
	for (let m = 1; m <= 30; m++) {
		writeFileSync(counters, `{"v":1,"steps":1,"active":${1 + m}}\n`);
		h.tick(MIN);
	}
	assert.deepEqual(h.stops, []);
	// Then nothing: stopped at the idle limit plus the grace, once.
	for (let m = 0; m < 18; m++) h.tick(MIN);
	assert.deepEqual(h.stops, ["idle"]);
	assert.ok(h.logs.some((l) => l.event === "activity_backstop_stop" && l.reason === "idle"));
	recorder.close(143);
	await done;
	assert.equal(h.noted[0].channel, "file");
	assert.match(h.noted[0].lastActivityAt, /^\d{4}-\d\d-\d\dT/);
});

test("issue #1634: each reading says when the last step was and what keeps the run going, and its end says neither", { skip }, async () => {
	const { h, recorder, done, jobDir } = watchedRun();
	await new Promise((resolve) => setImmediate(resolve));
	const counters = join(jobDir, "session", "activity.json");
	writeFileSync(counters, '{"v":1,"steps":2,"active":2}\n');
	h.tick(15_000);
	const step = h.t;
	writeFileSync(counters, '{"v":1,"steps":2,"active":3,"by":["network"]}\n');
	h.tick(15_000);
	assert.deepEqual(h.noSteps, [{ lastStepAt: step, by: null }, { lastStepAt: step, by: ["network"] }]);
	recorder.close(143);
	await done;
	assert.equal(h.noSteps.at(-1), null);
	assert.deepEqual(h.noted[0].keptAliveBy, ["network"]);
});

test("a run that must keep its wall clock is watched but never hands it over", { skip }, async () => {
	const { h, recorder, done } = watchedRun({ activityWatch: { idleMs: 15 * MIN, stallMs: null, keepWallClock: true } });
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(envOf(recorder).PI_JOB_IDLE_MS, String(15 * MIN), "the runner still stops it when idle");
	assert.equal(envOf(recorder).PI_JOB_STALL_MS, undefined);
	assert.equal(h.armed, 0);
	recorder.close(0);
	await done;
});

test("with no channel for the counters the runner is asked for nothing and the reason is said", { skip }, async () => {
	const { h, recorder, done } = watchedRun({ stageLive: () => {
		throw new Error("no room");
	} });
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(envOf(recorder).PI_JOB_IDLE_MS, undefined);
	assert.equal(h.armed, 0, "the job keeps the wall clock");
	assert.ok(h.logs.some((l) => l.event === "idle_watch_unavailable" && l.reason === "no-transcript"));
	recorder.close(0);
	await done;
	assert.deepEqual(h.noted, [{ channel: null, unavailable: "no-transcript" }]);
});

test("without the watch asked for, the run is exactly as before: no variable, no hand-over, nothing noted", { skip }, async () => {
	const recorder = {};
	const noted = [];
	let armed = 0;
	const run = mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, spawnFn: heldSpawn(recorder) });
	const done = run({ job: JOB, prepared: { workspace: "/host/w", jobDir: "/host/jobs/j9" }, name: "pi-job-act-9", onActivityArmed: () => (armed += 1), noteActivity: (f) => noted.push(f) });
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(envOf(recorder).PI_JOB_IDLE_MS, undefined);
	recorder.close(0);
	await done;
	assert.equal(armed, 0);
	assert.deepEqual(noted, []);
});

test("issue #888, part 3: an expiring credential with a renewal armed is mounted read-only, and the wall clock is handed over after all", { skip }, async () => {
	const credentialRefresh = { forge: { expiresAt: Date.now() + 3_600_000, mint: async () => ({ token: "ghs_x", expiresAt: Date.now() + 7_200_000 }) }, subscriptions: [], extend: async () => null };
	const { h, recorder, done, jobDir } = watchedRun({ activityWatch: { idleMs: 15 * MIN, stallMs: null, keepWallClock: true, why: "forge-token" }, credentialRefresh });
	await new Promise((resolve) => setImmediate(resolve));
	const folder = `${jobDir}.credentials`;
	assert.ok(recorder.args.includes(`${folder}:/run/pi-dispatch/credentials:ro`), recorder.args.join(" "));
	assert.equal(envOf(recorder).PI_CREDENTIAL_REFRESH, "1");
	assert.equal(h.armed, 1, "renewed credentials no longer need the 30-minute bound");
	recorder.close(0);
	await done;
	const { existsSync } = await import("node:fs");
	assert.equal(existsSync(folder), false, "the folder goes with the run");
});

test("issue #888, part 3: an expiring credential with no renewal keeps the wall clock, and the record says why", { skip }, async () => {
	const { h, recorder, done } = watchedRun({ activityWatch: { idleMs: 15 * MIN, stallMs: null, keepWallClock: true, why: "subscription" } });
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(envOf(recorder).PI_CREDENTIAL_REFRESH, undefined);
	assert.equal(h.armed, 0);
	assert.ok(h.noted.some((n) => n.basis === "wall-clock" && n.why === "subscription"), JSON.stringify(h.noted));
	recorder.close(0);
	await done;
});

const leaseSnapshot = () => ({ provider: "openai", connectionId: "chatgpt", adapter: "openai-chatgpt", generation: 1, renewable: true, expiresAt: 1_000_000 + 60 * MIN, deadlineAt: 1_000_000 + 30 * MIN, env: { OPENAI_API_KEY: "opaque.original.access.value" } });
const leaseJob = { kind: "local", provider: "openai", model: "gpt-4.1", maxTurns: 5 };

test("a short subscription lease never starts when its renewal folder or activity channel cannot be armed", { skip }, async () => {
	for (const options of [{ makeCredentialDirectory: () => null }, { stageLive: () => null }, { credentialRefresh: null }]) {
		const snapshot = leaseSnapshot();
		const h = watchedRun({ job: leaseJob, subscriptionAuth: [snapshot], credentialRefresh: { subscriptions: [snapshot], extend: async () => null }, ...options });
		await assert.rejects(h.done, (error) => error.reason === "container-never-started");
		assert.equal(h.recorder.args, undefined, "no paid container starts on the legacy wall-clock fallback");
		assert.equal(existsSync(`${h.jobDir}.credentials`), false);
	}
});

test("a lease consumed during venue preparation refuses before spawn and removes its drop folder", { skip }, async () => {
	for (const elapsed of [0, 1]) {
		const snapshot = leaseSnapshot();
		const h = watchedRun({ job: leaseJob, subscriptionAuth: [snapshot], credentialRefresh: { subscriptions: [snapshot], extend: async () => null }, stageRun: (_args, state) => { state.t = snapshot.deadlineAt - 4 * MIN + elapsed; } });
		await assert.rejects(h.done, (error) => error.reason === "container-never-started");
		assert.equal(h.recorder.args, undefined);
		assert.equal(existsSync(`${h.jobDir}.credentials`), false);
	}
});

test("rotated opaque access is registered before publication in live, question and checkpoint consumers, retaining prior values", { skip }, async () => {
	const snapshot = leaseSnapshot();
	const replacement = "opaque.rotated.access.value";
	const checkpoint = { runId: "act-1", baseSha: "a".repeat(40), secretValues: ["existing.workspace.secret"] };
	let opened;
	const h = watchedRun({
		job: leaseJob,
		subscriptionAuth: [snapshot],
		checkpoint,
		recover: true,
		activityWatch: { idleMs: 120 * MIN, stallMs: 240 * MIN, keepWallClock: true, why: "subscription" },
		openLiveTranscript: (options) => { opened = options; return { start() {}, async finish() {} }; },
		credentialRefresh: { subscriptions: [snapshot], extend: async (current, { deadlineAt }) => ({ ...current, generation: 2, deadlineAt, expiresAt: deadlineAt + 20 * MIN, env: { OPENAI_API_KEY: replacement } }) },
	});
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(opened.checkpoint.secretValues, checkpoint.secretValues, "the scanner keeps this collection by reference");
	h.h.tick(20 * MIN);
	await new Promise((resolve) => setImmediate(resolve));
	const content = `${snapshot.env.OPENAI_API_KEY} ${replacement} existing.workspace.secret`;
	assert.equal(opened.redact(content), "[redacted] [redacted] [redacted]");
	assert.equal(h.prepared.questionRedact(content), "[redacted] [redacted] [redacted]");
	assert.ok(opened.checkpoint.secretValues.includes(replacement), "a checkpoint after rotation scans the new bearer");
	assert.ok(opened.checkpoint.secretValues.includes(snapshot.env.OPENAI_API_KEY), "old output and files remain protected");
	assert.equal(Object.keys(h.prepared).includes("questionRedact"), false);
	assert.equal(h.prepared.credentialSecretValues, checkpoint.secretValues, "the final fork snapshot shares the same retained values");
	assert.equal(Object.keys(h.prepared).includes("credentialSecretValues"), false, "private values cannot become preparation telemetry");
	const drop = JSON.parse((await import("node:fs")).readFileSync(`${h.jobDir}.credentials/current.json`, "utf8"));
	assert.equal(drop.subscriptions[0].token, replacement, "the same replacement is published only after registration");
	assert.equal(JSON.stringify(h.h.logs).includes(replacement), false);
	h.recorder.close(0);
	await h.done;
	assert.equal(h.prepared.questionRedact(replacement), "[redacted]", "the final transcript consumer sees all credentials after the run ends");
});

test("a helper a run may miss is named to its runner, and its lease that ends is told and stops nothing (#1847)", { skip }, async () => {
	const ended = [], helper = { ...leaseSnapshot(), optional: true };
	const h = watchedRun({ job: { ...leaseJob, mayMiss: ["openai/helper"] }, subscriptionAuth: [helper], activityWatch: { idleMs: 240 * MIN, stallMs: null, keepWallClock: true, why: "subscription" }, credentialRefresh: { subscriptions: [helper], extend: async () => null, onHelperEnded: (provider) => ended.push(provider) } });
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(envOf(h.recorder).PI_OPTIONAL_HELPERS, "openai/helper");
	h.h.tick(helper.deadlineAt - h.h.t);
	await new Promise((resolve) => setImmediate(resolve));
	assert.deepEqual([ended, h.h.stops], [[helper.provider], []]);
	h.recorder.close(0);
	await h.done;
});

// Issue #1264: the access token of an MCP server the host is signed in to, over the run it is handed to.
const grant = (more = {}) => ({ server: "my-notes", binding: "b", generation: 1, expiresAt: 1_000_000 + 60 * MIN, renewAt: 1_000_000 + 50 * MIN, token: "notes.token.one", ...more });
const TOKEN_VAR = "PI_DISPATCH_MCP_TOKEN_MY_NOTES";

test("an MCP server's token reaches the container by name only, its renewal through the drop once the redactor knows it (#1264)", { skip }, async () => {
	const next = grant({ generation: 2, expiresAt: 1_000_000 + 120 * MIN, renewAt: 1_000_000 + 110 * MIN, token: "notes.token.two" });
	const h = watchedRun({ mcpGrants: [grant()], activityWatch: { idleMs: 120 * MIN, stallMs: null, keepWallClock: true, why: "mcp-sign-in" }, credentialRefresh: { forge: null, subscriptions: [], mcpCurrent: async (_g, { renew }) => (renew ? next : grant()), mcpWatch: () => () => {} } });
	await new Promise((resolve) => setImmediate(resolve));
	const env = envOf(h.recorder);
	assert.equal(env[TOKEN_VAR], "notes.token.one");
	assert.equal(env.PI_CREDENTIAL_REFRESH, "1");
	assert.equal(h.recorder.args.some((arg) => arg.includes("notes.token.one")), false, "never in the command line");
	assert.equal(h.h.armed, 1, "the wall clock is the watch's, since the token is renewed");
	h.h.tick(50 * MIN);
	await new Promise((resolve) => setImmediate(resolve));
	const { readFileSync } = await import("node:fs");
	assert.deepEqual(JSON.parse(readFileSync(`${h.jobDir}.credentials/current.json`, "utf8")).mcp, [{ server: "my-notes", expiresAt: 1_000_000 + 120 * MIN, token: "notes.token.two" }]);
	assert.equal(h.prepared.questionRedact("notes.token.one notes.token.two"), "[redacted] [redacted]");
	assert.equal(JSON.stringify(h.h.logs).includes("notes.token"), false);
	h.recorder.close(0);
	await h.done;
	assert.equal(existsSync(`${h.jobDir}.credentials`), false);
	assert.equal(h.h.noted.some((n) => n.basis === "wall-clock"), false, "no new word in the record");
});

test("a job whose MCP token ends never starts without its renewal, or with too little of it left; one without an end needs neither (#1264)", { skip }, async () => {
	const refresh = { forge: null, subscriptions: [], mcpCurrent: async () => null, mcpWatch: null };
	for (const options of [{ credentialRefresh: null }, { makeCredentialDirectory: () => null }, { stageLive: () => null }, { stageRun: (_args, state) => { state.t = 1_000_000 + 58 * MIN; } }]) {
		const h = watchedRun({ mcpGrants: [grant()], credentialRefresh: refresh, ...options });
		await assert.rejects(h.done, (error) => error.reason === "container-never-started");
		assert.equal(h.recorder.args, undefined);
		assert.equal(existsSync(`${h.jobDir}.credentials`), false);
	}
	const h = watchedRun({ mcpGrants: [grant({ expiresAt: null, renewAt: null })], stageLive: () => null });
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(envOf(h.recorder)[TOKEN_VAR], "notes.token.one");
	h.recorder.close(0);
	await h.done;
});

test("a container holds the tokens it was given and no other: a stray variable of theirs from the host never rides in (#1264)", { skip }, async () => {
	const { buildContainerEnv } = await import("../src/env-allowlist.mjs");
	const env = buildContainerEnv({ provider: "anthropic", model: "m", maxTurns: 5, jobId: "j", hostEnv: { ...HOST, PI_DISPATCH_MCP_TOKEN_OTHER: "stray" }, forwardEnv: ["PI_DISPATCH_MCP_TOKEN_OTHER"], secrets: { [TOKEN_VAR]: "from-a-secret" }, mcpGrants: [grant()] });
	assert.deepEqual(Object.entries(env).filter(([key]) => key.startsWith("PI_DISPATCH_MCP_TOKEN_")), [[TOKEN_VAR, "notes.token.one"]]);
});

test("watch output uses the updated credential redactor after rotation", { skip }, async () => {
	const snapshot = leaseSnapshot();
	const replacement = "opaque.watch.replacement.access";
	const h = watchedRun({ job: { ...leaseJob, watch: { mode: "investigate" } }, subscriptionAuth: [snapshot], activityWatch: { idleMs: 120 * MIN, stallMs: null, keepWallClock: true }, credentialRefresh: { subscriptions: [snapshot], extend: async (current, { deadlineAt }) => ({ ...current, generation: 2, deadlineAt, expiresAt: deadlineAt + 20 * MIN, env: { OPENAI_API_KEY: replacement } }) } });
	await new Promise((resolve) => setImmediate(resolve));
	h.h.tick(20 * MIN);
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(h.prepared.watchRedact(`${snapshot.env.OPENAI_API_KEY} ${replacement}`), "[redacted] [redacted]");
	assert.ok(h.prepared.credentialSecretValues.includes(replacement), "values remain available even without a live checkpoint");
	h.recorder.close(0);
	await h.done;
});

/** A plain run (no watch) with an optional `timeLimit`, recording the argv. */
function timedRun(timeLimit) {
	const recorder = {};
	const jobDir = tempDir("time-limit-run-");
	const run = mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, spawnFn: heldSpawn(recorder), log: () => {} });
	const done = run({ job: JOB, prepared: { workspace: jobDir, jobDir }, name: "pi-job-time-1", jobId: "time-1", ...(timeLimit !== undefined ? { timeLimit } : {}) });
	return { recorder, done };
}

test("issue #1055: the job's ceiling and what is left of it are read when the environment is built, as two durations, and a reader that fails hands nothing", { skip }, async () => {
	let reads = 0;
	const { recorder, done } = timedRun({ limitMs: 60 * MIN, left: () => ((reads += 1), 42 * MIN + 0.75) });
	await new Promise((resolve) => setImmediate(resolve));
	const env = envOf(recorder);
	assert.deepEqual([env.PI_JOB_MAX_MS, env.PI_JOB_LEFT_MS, reads], [String(60 * MIN), String(42 * MIN), 1], "floored, read once");
	recorder.close(0);
	await done;
	for (const [timeLimit, why] of [[undefined, "no ceiling"], [null, "none handed"], [{ limitMs: 60 * MIN, left: () => { throw new Error("clock"); } }, "a reader that throws"], [{ limitMs: 60 * MIN, left: () => Number.NaN }, "not a number"], [{ limitMs: 60 * MIN, left: () => 0 }, "nothing left"]]) {
		const quiet = timedRun(timeLimit);
		await new Promise((resolve) => setImmediate(resolve));
		const quietEnv = envOf(quiet.recorder);
		assert.deepEqual([quietEnv.PI_JOB_MAX_MS, quietEnv.PI_JOB_LEFT_MS], [undefined, undefined], why);
		quiet.recorder.close(0);
		await quiet.done;
	}
});

/**
 * Issue #1104: a CLI child on a runtime that stopped answering. It ignores every signal but SIGKILL, which closes it as
 * a kill does (code null). `network` steps hang the same way (`hang: true`), so a teardown step only ends when killed.
 */
function stuckSpawn(recorder, { hang = false } = {}) {
	recorder.killed = [];
	recorder.steps = [];
	return (cmd, args) => {
		const step = args[0] === "network" ? `network ${args[1]}` : args[0];
		recorder.steps.push(step);
		const child = new EventEmitter();
		child.stdout = new EventEmitter();
		child.stdout.setEncoding = () => {};
		child.stderr = new EventEmitter();
		if (args[0] === "run") child.stdin = { on() {}, write: () => true, end: (text) => (recorder.key = String(text ?? "").trim()) };
		child.kill = (sig) => {
			recorder.killed.push(`${step} ${sig}`);
			if (sig === "SIGKILL") setImmediate(() => child.emit("close", null, "SIGKILL"));
			return true;
		};
		if (args[0] === "run") {
			recorder.args = args;
			recorder.run = child;
			recorder.close = (code) => child.emit("close", code);
		} else if (!(hang && (step === "network disconnect" || step === "network rm"))) {
			setImmediate(() => child.emit("close", 0));
		}
		return child;
	};
}

/** A run whose signal the test aborts, on the stuck CLI above. */
function abortableRun({ activityWatch = { idleMs: 15 * MIN, stallMs: null, keepWallClock: false }, exitAuth = false, credentialRefresh = null, extra = {}, hang = false, job = JOB } = {}) {
	const recorder = {};
	const ac = new AbortController();
	const h = { t: 1_000_000, ticks: [], stops: [], noted: [], logs: [] };
	const jobDir = tempDir("stuck-run-");
	const run = mod.makeRunContainer({
		image: "pi-job:x",
		hostEnv: HOST,
		spawnFn: stuckSpawn(recorder, { hang }),
		log: (event, fields) => h.logs.push({ event, ...fields }),
		activityClock: () => h.t,
		activityTimers: { setInterval: (fn) => (h.ticks.push(fn), { unref() {} }), clearInterval: () => (h.ticks = []) },
		clientKillMs: 20,
		...extra,
	});
	const done = run({
		job,
		prepared: { workspace: jobDir, jobDir },
		name: "pi-job-stuck-1",
		jobId: "stuck-1",
		signal: ac.signal,
		...(exitAuth ? { exitAuth } : {}),
		...(activityWatch ? { activityWatch, onActivityArmed: () => {}, requestStop: (reason) => h.stops.push(reason), noteActivity: (fields) => h.noted.push(fields) } : {}),
		...(credentialRefresh ? { credentialRefresh } : {}),
	});
	h.tick = (ms) => {
		h.t += ms;
		for (const fn of h.ticks) fn();
	};
	return { h, recorder, ac, done };
}

test("issue #1104: a CLI child still there after the abort's bound is killed, which ends the attempt, its renewals and its backstop, and the result says a watched container that wrote nothing never started", { skip }, async () => {
	let mints = 0;
	const credentialRefresh = { forge: { expiresAt: 1_000_000 + 10 * MIN, mint: async () => ((mints += 1), { token: "ghs_renewed", expiresAt: Date.now() + 7_200_000 }) }, subscriptions: [], extend: async () => null };
	const { h, recorder, ac, done } = abortableRun({ credentialRefresh });
	await new Promise((resolve) => setImmediate(resolve));
	assert.ok(h.ticks.length >= 2, "the backstop and the renewals run while the child does");
	h.tick(MIN);
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(mints, 1, "a renewal before the abort");
	ac.abort("idle");
	const ran = await done;
	assert.deepEqual(recorder.killed, ["run SIGKILL"], "SIGKILL, the one signal a wedged CLI cannot ignore, and only to the run");
	assert.equal(ran.aborted, true);
	assert.equal(ran.code, 137);
	assert.equal(ran.clientKilled, true);
	assert.equal(ran.started, false, "the watch was armed and nothing came back");
	assert.deepEqual(h.logs.filter((l) => l.event === "run_client_killed"), [{ event: "run_client_killed", container: "pi-job-stuck-1", afterMs: 20 }]);
	assert.deepEqual(h.ticks, [], "the backstop and the renewal timers are gone with the child");
	h.tick(60 * MIN);
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(mints, 1, "no renewal after the kill");
	assert.deepEqual(h.stops, [], "and no stop asked of a job that has ended");
	assert.equal(h.noted.at(-1).channel, "file", "the record hears what the backstop saw");
});

test("issue #1104: a child that ends inside the bound after the abort is never signalled, and its result is the one it always was", { skip }, async () => {
	const { recorder, ac, done } = abortableRun({ extra: { clientKillMs: 60 } });
	await new Promise((resolve) => setImmediate(resolve));
	ac.abort("idle");
	recorder.close(143);
	const ran = await done;
	await new Promise((resolve) => setTimeout(resolve, 100));
	assert.deepEqual(recorder.killed, []);
	assert.equal(ran.aborted, true);
	assert.equal(Object.hasOwn(ran, "clientKilled"), false);
	assert.equal(Object.hasOwn(ran, "started"), false);
	// And a child that ends with no abort at all is never signalled either, however long it ran.
	const plain = abortableRun();
	await new Promise((resolve) => setTimeout(resolve, 60));
	plain.recorder.close(0);
	const ended = await plain.done;
	assert.deepEqual(plain.recorder.killed, []);
	assert.equal(Object.hasOwn(ended, "clientKilled"), false);
});

test("issue #1104: a killed client's container started on its watch line, and nothing is known of one no watch covered", { skip }, async () => {
	const wrote = abortableRun();
	await new Promise((resolve) => setImmediate(resolve));
	wrote.recorder.run.stdout.emit("data", Buffer.from("{\"event\":\"activity_watch\"}\n"));
	wrote.ac.abort("max-minutes");
	assert.equal((await wrote.done).started, true);
	const read = abortableRun();
	await new Promise((resolve) => setImmediate(resolve));
	const { writeFileSync: write } = await import("node:fs");
	write(join(read.recorder.args.find((a) => a.endsWith(":/session")).split(":")[0], "activity.json"), '{"v":1,"steps":0,"active":0}\n');
	read.h.tick(15_000);
	read.ac.abort("idle");
	assert.equal((await read.done).started, true, "an activity reading is evidence too");
	const unwatched = abortableRun({ activityWatch: null });
	await new Promise((resolve) => setImmediate(resolve));
	unwatched.ac.abort("job-timeout-30m");
	const ran = await unwatched.done;
	assert.equal(ran.clientKilled, true);
	assert.equal(ran.started, null, "silence from a runner nothing watched proves nothing");
});

/** One stuck run that wrote `lines`, each a chunk of its own, and was stopped as idle. */
async function stuckAfter(lines, options = {}) {
	const run = abortableRun(options);
	await new Promise((resolve) => setImmediate(resolve));
	for (const line of typeof lines === "function" ? lines(run.recorder.key) : lines) run.recorder.run.stdout.emit("data", Buffer.from(line));
	run.ac.abort("idle");
	return run.done;
}
const METER = '\n{"event":"usage_meter","jobId":"j","ok":true,"brake":false,"firstCall":"said"}\n', OLD_METER = '\n{"event":"usage_meter","jobId":"j","ok":true,"brake":false}\n', ASKED = '\n{"event":"model_asked","jobId":"j"}\n', WATCH = '{"event":"activity_watch","idleMs":900000}\n';

test("issue #1864: a container that hung while its runner loaded never started, whatever it wrote before the watch line, and the line is found however it is cut", { skip }, async () => {
	const nev = [125, 126, 127];
	const never = (ran) => isNeverStartedExit({ ...ran, abortReason: "idle", safeguarded: true }, nev);
	const hung = await stuckAfter([METER]);
	assert.deepEqual([hung.started, hung.unbegun, never(hung)], [false, true, true], "the start-up line alone");
	const loading = await stuckAfter([METER, '{"event":"packages_loaded","extensions":2}\n', "a word an extension printed\n"]);
	assert.deepEqual([loading.started, never(loading)], [false, true], "and every other word of the load");
	for (const at of [1, 10, WATCH.length - 20]) {
		const ran = await stuckAfter([METER, `glued${WATCH.slice(0, at)}`, WATCH.slice(at)]);
		assert.deepEqual([ran.started, ran.unbegun, never(ran)], [true, undefined, false], `the watch line, cut at ${at}`);
	}
	for (const at of [0, 12, ASKED.length - 4]) {
		const paid = await stuckAfter([METER, ASKED.slice(0, at), ASKED.slice(at), "a word an extension printed\n"]);
		assert.deepEqual([paid.started, paid.unbegun, never(paid)], [true, undefined, false], `an extension asked a model while it loaded, cut at ${at}`);
	}
	const cut = await stuckAfter([METER.slice(0, 40), METER.slice(40, 70), METER.slice(70)]);
	assert.deepEqual([cut.started, never(cut)], [false, true], "the meter line itself may come in parts");
	const old = await stuckAfter([OLD_METER]);
	assert.deepEqual([old.started, old.unbegun, never(old)], [true, undefined, false], "an image that does not promise the line keeps the old rule");
	const forged = await stuckAfter([OLD_METER, METER]);
	assert.deepEqual([forged.started, never(forged)], [true, false], "and nothing it loads can promise it in its place");
	// The amount that the runner says while the job runs, from a pi that an extension started: one under the run's own key.
	const spends = (key) => { let line = ""; createExitWriter({ jobId: "stuck-1", exit: () => {}, key, write: (text) => (line = text) }).writeSpent({ metered: true, cost: 0.25 }); return line; };
	const spending = { exitAuth: true, extra: { openRunSpent: () => ({ said() {} }) } };
	const spent = await stuckAfter((key) => [METER, spends(key)], spending);
	assert.deepEqual([spent.started, spent.unbegun, never(spent)], [true, undefined, false], "money was spent");
	const typed = await stuckAfter(() => [METER, spends("d".repeat(64))], spending);
	assert.deepEqual([typed.started, never(typed)], [false, true], "and not one that anybody can write");
	const long = await stuckAfter([METER, "x".repeat(300_000)]);
	assert.deepEqual([long.started, never(long)], [true, false], "more than a start ever writes is work");
	const left = await stuckAfter([METER, '{"event":"exit","code":2,"reason":"command-unregistered"}\n']);
	assert.deepEqual([left.started, never(left)], [true, false], "a runner that ended by itself had its say, and is not run again for a client that hung");
});

test("issue #1864: where a run may ask its model with no watch line before it, any byte stays the evidence", { skip }, async () => {
	for (const mode of [{ council: { members: [] } }, { taskDraft: {} }, { fixDraft: {} }, { modelPoolCheck: {} }, { questionGrouping: {} }, { dispatcherDecision: {} }, { watch: { decide: {} } }]) {
		const ran = await stuckAfter([METER], { job: { ...JOB, ...mode } });
		assert.deepEqual([ran.started, ran.unbegun], [true, undefined], JSON.stringify(mode));
	}
});

test("issue #1104: the bound is armed at once for a signal that aborted after the entry check and before the spawn", { skip }, async () => {
	const recorder = {};
	const ac = new AbortController();
	const jobDir = tempDir("stuck-run-");
	const stuck = stuckSpawn(recorder);
	// The abort lands while the job network is being built, where the stop it sends finds no container yet.
	const spawnFn = (cmd, args) => {
		if (args[0] === "network" && args[1] === "connect") ac.abort("idle");
		return stuck(cmd, args);
	};
	const run = mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, spawnFn, egress: true, clientKillMs: 20 });
	const ran = await run({ job: JOB, prepared: { workspace: jobDir, jobDir }, name: "pi-job-stuck-2", signal: ac.signal });
	assert.ok(recorder.steps.includes("run"), "the entry check had passed, so the run was spawned");
	assert.deepEqual(recorder.killed, ["run SIGKILL"]);
	assert.equal(ran.clientKilled, true);
});

test("issue #1104: after a kill each teardown step is bounded, so a job network's detach and removal on a runtime that does not answer still end the attempt", { skip }, async () => {
	const { recorder, ac, done } = abortableRun({ hang: true, extra: { egress: true, teardownStepMs: 20, teardownRuntime: () => ({ podman: false, rootless: false, version: "27.4.0" }) } });
	await new Promise((resolve) => setTimeout(resolve, 20));
	assert.deepEqual(recorder.steps.slice(0, 3), ["network create", "network connect", "run"]);
	ac.abort("idle");
	const ran = await done;
	assert.equal(ran.clientKilled, true);
	assert.deepEqual(recorder.killed, ["run SIGKILL", "network disconnect SIGKILL", "network rm SIGKILL"]);
});

test("issue #1104: a child whose spawn fails after the abort is never signalled, however long the bound", { skip }, async () => {
	const { recorder, ac, done } = abortableRun();
	await new Promise((resolve) => setImmediate(resolve));
	ac.abort("idle");
	recorder.run.emit("error", Object.assign(new Error("spawn docker ENOENT"), { code: "ENOENT" }));
	await assert.rejects(done, (err) => err.reason === "container-never-started");
	await new Promise((resolve) => setTimeout(resolve, 80));
	assert.deepEqual(recorder.killed, [], "the bound was cleared with the child's error");
});

test("issue #1355: the declared steps reach the progress reader, a recovery's with the word that its prior lines are this run's, and what it read comes back", { skip }, async () => {
	const skillSteps = { skill: "fix", source: "repository", steps: [{ id: "read", name: "Read" }], reported: true };
	const run = async (over) => {
		let opened;
		const jobDir = tempDir("steps-run-");
		const recorder = {};
		const done = mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, spawnFn: heldSpawn(recorder), openLiveTranscript: (options) => ((opened = options), { start() {}, finish: async () => {}, progressSummary: () => ({ turns: 1 }), skillSteps: () => (options.skillSteps ? { ...options.skillSteps, reached: [0], last: 0 } : null) }) })({ job: JOB, prepared: { workspace: jobDir, jobDir, live: { hostDir: jobDir } }, name: "pi-job-s-1", jobId: "s-1", ...over });
		await new Promise((resolve) => setImmediate(resolve));
		recorder.close(0);
		return { opened, result: await done };
	};
	const plain = await run({ skillSteps });
	assert.deepEqual([plain.opened.skillSteps, plain.opened.carrySteps], [skillSteps, false]);
	assert.deepEqual(plain.result.skillSteps, { ...skillSteps, reached: [0], last: 0 });
	assert.equal((await run({ skillSteps, recovering: true })).opened.carrySteps, true);
	// Issue #1713: a recovery's earlier lines are its run's own for the stream too, with declared steps or none; where the run goes on from a
	// session or forks a run, an earlier run's or its own.
	assert.deepEqual([(await run({ recovering: true })).opened.priorOf, (await run({ recovering: true, job: { ...JOB, resume: true } })).opened.priorOf, (await run({ recovering: true, job: { ...JOB, fork: { fromJob: "a" } } })).opened.priorOf, Object.hasOwn(plain.opened, "priorOf")], ["own", "either", "either", false]);
	const none = await run({});
	assert.deepEqual([Object.hasOwn(none.opened, "skillSteps"), Object.hasOwn(none.opened, "carrySteps"), Object.hasOwn(none.result, "skillSteps")], [false, false, false]);
});
