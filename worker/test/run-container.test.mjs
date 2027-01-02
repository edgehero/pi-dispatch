import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeLiveTranscriptOpener } from "../src/live-transcript.mjs";
import { makeRunCheckpointer } from "../src/run-checkpoint.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { containerEnvOf, envNamesOf } from "./helpers/container-env.mjs";
import { jobClientEnv } from "../src/docker-run.mjs";

// run-container imports env-allowlist -> @earendil-works/pi-ai, so this skips below the node floor
// and runs in CI (PI_DISPATCH_REQUIRE_WORKER_TESTS=1 makes a skip a hard failure).
let mod;
let importError;
try {
	mod = await import("../src/run-container.mjs");
} catch (error) {
	importError = error;
}
if (!mod && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") {
	throw new Error(`run-container tests are REQUIRED here but pi-ai could not import.\n${importError}`);
}
const skip = mod ? false : `pi-ai not installed (node ${process.version} < 22.19.0); CI runs these`;

const HOST = { ANTHROPIC_API_KEY: "sk-real" };
const JOB = { kind: "local", provider: "anthropic", model: "m", maxTurns: 5 };
const PREPARED = { workspace: "/host/folder", jobDir: "/host/jobs/j1" };

// What the record says of a job on the host's own Anthropic key and nothing else (issue #1311).
const HANDED = { model: [{ provider: "anthropic", held: "key" }], secrets: [], forwarded: [] };

test("private question capture inherits provider and forwarded-value redaction even without live streaming", { skip }, async () => {
	const prepared = { ...PREPARED };
	const providerSecret = "opaque-provider-credential";
	const forwardedSecret = "opaque-forwarded-credential";
	await mod.makeRunContainer({ image: "pi-job:x", hostEnv: { ANTHROPIC_API_KEY: providerSecret, PRIVATE_DATABASE: forwardedSecret }, forwardEnv: ["PRIVATE_DATABASE"], spawnFn: fakeSpawn({}) })({ job: JOB, prepared, name: "question-redaction", signal: new AbortController().signal });
	assert.equal(typeof prepared.questionRedact, "function");
	assert.equal(prepared.questionRedact(`Question echoed ${providerSecret} and ${forwardedSecret}`), "Question echoed [redacted] and [redacted]");
	assert.equal(Object.keys(prepared).includes("questionRedact"), false, "the private function is not serialised as preparation metadata");
});

test("a grouping container receives its two provider credentials but no forwarded Valkey, forge or unrelated values", { skip }, async () => {
	const recorder = {};
	const hostEnv = { ANTHROPIC_API_KEY: "primary-provider-key", OPENROUTER_API_KEY: "classifier-provider-key", VALKEY_URL: "redis://credential@private-host", GITHUB_TOKEN: "forge-token-not-needed", PRIVATE_DATABASE: "unrelated-secret" };
	const run = mod.makeRunContainer({ image: "pi-job:x", hostEnv, forwardEnv: ["VALKEY_URL", "PRIVATE_DATABASE"], allowGlobalExtensions: true, packagePaths: ["/opt/pi-global/packages/unrelated"], spawnFn: fakeSpawn(recorder) });
	await run({ job: { ...JOB, packages: false, questionGrouping: { runId: "source" }, questionGroupModel: { provider: "openrouter", id: "typesafe/jev-1.13" } }, prepared: { ...PREPARED }, name: "grouping-env", signal: new AbortController().signal });
	const env = containerEnvOf(recorder.args, recorder.opts);
	assert.equal(env.ANTHROPIC_API_KEY, hostEnv.ANTHROPIC_API_KEY);
	assert.equal(env.OPENROUTER_API_KEY, hostEnv.OPENROUTER_API_KEY);
	for (const key of ["VALKEY_URL", "GITHUB_TOKEN", "GH_TOKEN", "PRIVATE_DATABASE"]) assert.equal(env[key], undefined, key);
	assert.equal(env.PI_GLOBAL_ALLOW_EXTENSIONS, "0");
	assert.ok(!JSON.stringify(env).includes("packages/unrelated"));
	assert.ok(recorder.args.includes("/host/folder:/workspace:ro"), "the grouping workspace is bound read-only by the worker");
});

test("issue #1358: a task draft's container gets its provider's key and nothing forwarded, reads its folder only, and neither its words nor its draft reach a log or a live transcript; its draft is named by the signed line alone", { skip }, async () => {
	const { createHmac } = await import("node:crypto");
	const { makeLogSink } = await import("../src/run-history.mjs");
	const { readdirSync } = await import("node:fs");
	const logsDir = tempDir("pi-task-draft-private-log-");
	const digest = "d".repeat(64);
	const body = JSON.stringify({ event: "exit", jobId: "j1", code: 0, turns: 2, answerDraftDigest: digest });
	const signed = body.slice(0, -1) + `,"auth":"${createHmac("sha256", MINTED).update(body).digest("hex")}"}`;
	const draft = { ...JOB, packages: false, purpose: "task-draft", taskDraft: { id: "0123456789abcdef" } };
	const start = async (job, line) => {
		const [rec, seen, live] = [{}, [], []];
		const { prepared } = stagedJob();
		const hostEnv = { ...HOST, VALKEY_URL: "redis://credential@private-host", GITHUB_TOKEN: "forge-token", PRIVATE_DATABASE: "unrelated" };
		const run = mod.makeRunContainer({ image: "pi-job:x", hostEnv, forwardEnv: ["PRIVATE_DATABASE"], allowGlobalExtensions: true, onOutput: (chunk) => seen.push(chunk), openLiveTranscript: (args) => { live.push(args); return null; }, mintExitKey: () => MINTED, openJobLog: makeLogSink({ logsDir, enabled: true }), spawnFn: fakeSpawnWithData(rec, { chunks: [Buffer.from(`{"draft":"the person's words"}\n${line}\n`)] }) });
		await run({ job, prepared, name: "j1", signal: new AbortController().signal, exitAuth: true, jobId: "j1" }).catch((error) => { if (job === draft) throw error; });
		return { env: containerEnvOf(rec.args, rec.opts), args: rec.args, seen, live, prepared };
	};
	const got = await start(draft, signed);
	assert.equal(got.env.ANTHROPIC_API_KEY, HOST.ANTHROPIC_API_KEY);
	for (const key of ["VALKEY_URL", "GITHUB_TOKEN", "GH_TOKEN", "PRIVATE_DATABASE"]) assert.equal(got.env[key], undefined, key);
	assert.equal(got.env.PI_GLOBAL_ALLOW_EXTENSIONS, "0");
	assert.ok(got.args.includes(`${got.prepared.workspace}:/workspace:ro`), got.args.join(" "));
	assert.deepEqual([got.seen, got.live, readdirSync(logsDir)], [[], [], []], "no word of it anywhere");
	assert.equal(got.prepared.answerDraftDigest, digest);
	assert.equal((await start(draft, body)).prepared.answerDraftDigest, undefined, "a line no key signed names no draft");
	const fix = await start({ ...JOB, packages: false, purpose: "fix-draft", fixDraft: { id: "0123456789abcdef" } }, signed);
	for (const key of ["VALKEY_URL", "GITHUB_TOKEN", "GH_TOKEN", "PRIVATE_DATABASE"]) assert.equal(fix.env[key], undefined, `issue #1314, a drafted fix: ${key}`);
	assert.deepEqual([fix.env.PI_GLOBAL_ALLOW_EXTENSIONS, fix.seen, fix.live, fix.prepared.answerDraftDigest], ["0", [], [], digest]);
	assert.equal((await start({ ...JOB }, signed)).live.length, 1, "an ordinary job has a live transcript, so the search above looks in the right place");
});

test("issue #967: the declared main credential's name reaches the env builder, so the job runs on the trigger's key with none on the host", { skip }, async () => {
	// The host holds no openrouter key and reads no auth.json: without the name passed on, the builder asks the host and
	// refuses, which is the provider-unconfigured class the gate already admitted this job past.
	const job = { kind: "local", provider: "openrouter", model: "deepseek/deepseek-chat", maxTurns: 5 };
	const hostEnv = { PATH: "/usr/bin" };
	const recorder = {};
	const run = mod.makeRunContainer({ image: "pi-job:x", hostEnv, authFromPi: false, spawnFn: fakeSpawn(recorder) });
	await run({ job, prepared: { ...PREPARED }, secrets: { OPENROUTER_API_KEY: "sk-or-declared" }, mainCredential: "OPENROUTER_API_KEY", name: "declared-env", signal: new AbortController().signal });
	assert.equal(containerEnvOf(recorder.args, recorder.opts).OPENROUTER_API_KEY, "sk-or-declared", "the declared value is the credential");
	await assert.rejects(() => run({ job, prepared: { ...PREPARED }, secrets: { OPENROUTER_API_KEY: "sk-or-declared" }, name: "host-env", signal: new AbortController().signal }), (error) => error.piDispatchConfig === true, "without it the host is asked, as before");
	// Never off the job: a queued field of that name chooses nothing.
	await assert.rejects(() => run({ job: { ...job, mainCredential: "OPENROUTER_API_KEY" }, prepared: { ...PREPARED }, secrets: { OPENROUTER_API_KEY: "sk-or-declared" }, name: "job-field", signal: new AbortController().signal }), (error) => error.piDispatchConfig === true);
});

test("issue #997: the declared role credential's name reaches the env builder, so a watch classifier runs on the trigger's key with none on the host", { skip }, async () => {
	const job = { kind: "local", provider: "anthropic", model: "m", maxTurns: 5, watch: { findingId: "a".repeat(64) }, watchDecisionModel: { provider: "openrouter", id: "typesafe/jev-1.13" } };
	const hostEnv = { PATH: "/usr/bin", ANTHROPIC_API_KEY: "sk-ant-host" };
	const recorder = {};
	const run = mod.makeRunContainer({ image: "pi-job:x", hostEnv, authFromPi: false, spawnFn: fakeSpawn(recorder) });
	await run({ job, prepared: { ...PREPARED }, secrets: { OPENROUTER_API_KEY: "sk-or-role" }, secondaryCredential: "OPENROUTER_API_KEY", name: "role-env", signal: new AbortController().signal });
	assert.equal(containerEnvOf(recorder.args, recorder.opts).OPENROUTER_API_KEY, "sk-or-role", "the declared value is the classifier's credential");
	// Without it the secret is the reserved classifier variable, and never off the job.
	for (const call of [{ job }, { job: { ...job, secondaryCredential: "OPENROUTER_API_KEY" } }]) await assert.rejects(() => run({ ...call, prepared: { ...PREPARED }, secrets: { OPENROUTER_API_KEY: "sk-or-role" }, name: "host-env", signal: new AbortController().signal }), (error) => error.piDispatchConfig === true);
});

test("issue #998: a container's answer says where its main credential came from on every way out after the spawn, and never before it", { skip }, async () => {
	const job = { kind: "local", provider: "openrouter", model: "deepseek/deepseek-chat", maxTurns: 5 };
	const declared = { secrets: { OPENROUTER_API_KEY: "sk-or-declared-private" }, mainCredential: "OPENROUTER_API_KEY" };
	const call = (over = {}) => ({ job, prepared: { ...PREPARED }, ...declared, name: "credential", signal: new AbortController().signal, ...over });
	// Each exit of a spawned container: a clean one, a policy stop, an infra exit, a kill the worker did not ask for.
	for (const code of [0, 2, 1, 137]) {
		const result = await mod.makeRunContainer({ image: "pi-job:x", hostEnv: { PATH: "/usr/bin" }, authFromPi: false, spawnFn: fakeSpawn({}, code) })(call());
		assert.deepEqual([result.code, result.mainCredentialSource], [code, { source: "run-secret", variable: "OPENROUTER_API_KEY" }], `exit ${code}`);
		assert.equal(JSON.stringify(result).includes("private"), false, "a name, never the value");
	}
	// The host's own key on the same paths, and a copying venue's collect: its answer carries it, and so does its throw.
	const hosted = mod.makeRunContainer({ image: "pi-job:x", hostEnv: { OPENROUTER_API_KEY: "sk-or-host" }, authFromPi: false, spawnFn: fakeSpawn({}, 0), collectRun: async (result) => ({ code: result.code, aborted: result.aborted, collected: true }) });
	const collected = await hosted(call({ secrets: {}, mainCredential: null }));
	assert.deepEqual([collected.collected, collected.mainCredentialSource], [true, { source: "host-env" }]);
	const failing = mod.makeRunContainer({ image: "pi-job:x", hostEnv: { OPENROUTER_API_KEY: "sk-or-host" }, authFromPi: false, spawnFn: fakeSpawn({}, 0), collectRun: async () => { throw new Error("output collection failed"); } });
	await assert.rejects(() => failing(call({ secrets: {}, mainCredential: null })), (error) => error.message === "output collection failed" && error.mainCredentialSource?.source === "host-env");
	// A job stopped before its container, and one whose builder refused, carry none.
	const ac = new AbortController();
	ac.abort();
	assert.equal("mainCredentialSource" in await mod.makeRunContainer({ image: "pi-job:x", hostEnv: { PATH: "/usr/bin" }, spawnFn: fakeSpawn({}, 0) })(call({ signal: ac.signal })), false);
	await assert.rejects(() => mod.makeRunContainer({ image: "pi-job:x", hostEnv: { PATH: "/usr/bin" }, authFromPi: false, spawnFn: fakeSpawn({}, 0) })(call({ secrets: {}, mainCredential: null })), (error) => error.piDispatchConfig === true && error.mainCredentialSource === undefined);
});

/** A fake `docker` child: records argv and the spawn's options (issue #1114: a credential's value is in `opts.env`), lets the test drive its exit. */
function fakeSpawn(recorder, exitCode = 0) {
	return (cmd, args, opts) => {
		recorder.cmd = cmd;
		recorder.args = args;
		recorder.opts = opts;
		const child = new EventEmitter();
		child.stdout = new EventEmitter();
		child.stderr = new EventEmitter();
		queueMicrotask(() => child.emit("close", exitCode));
		return child;
	};
}

/** A fake `docker` child modelling a WORKER-initiated stop: the container has already started (so the
 *  entry guard passed), then the worker's onAbort fires `docker stop`, aborting the signal, and the
 *  container exits with `exitCode`. The close handler must see `signal.aborted === true`. */
function fakeSpawnAbortedThenClose(ac, exitCode) {
	return () => {
		const child = new EventEmitter();
		child.stdout = new EventEmitter();
		child.stderr = new EventEmitter();
		ac.abort();
		queueMicrotask(() => child.emit("close", exitCode));
		return child;
	};
}

/** A `docker` child that streams stdout `data` chunks BEFORE the `close`, so a test can exercise the
 *  tee (onOutput + sink.write) and then observe the resolved result. Chunks arrive in array order. */
function fakeSpawnWithData(recorder, { chunks = [], exitCode = 0 } = {}) {
	return (cmd, args, opts) => {
		recorder.cmd = cmd;
		recorder.args = args;
		recorder.opts = opts;
		const child = new EventEmitter();
		child.stdout = new EventEmitter();
		child.stderr = new EventEmitter();
		queueMicrotask(() => {
			for (const chunk of chunks) child.stdout.emit("data", chunk);
			child.emit("close", exitCode);
		});
		return child;
	};
}

/** A `docker` child that fails to launch: it emits `error` and NEVER `close`, modelling docker-not-found
 *  / daemon-down. Drives the `container-never-started` InfraRetry path and its best-effort sink teardown. */
function fakeSpawnError(recorder, err = new Error("spawn docker ENOENT")) {
	return (cmd, args, opts) => {
		recorder.cmd = cmd;
		recorder.args = args;
		recorder.opts = opts;
		const child = new EventEmitter();
		child.stdout = new EventEmitter();
		child.stderr = new EventEmitter();
		queueMicrotask(() => child.emit("error", err));
		return child;
	};
}

/** A recording fake for `openJobLog`: captures every `write` chunk and counts `close` calls, and its
 *  `close` resolves `{ turns }`. `closeDelay` defers the resolve past a `setImmediate`, so a test can
 *  prove `resolve` awaits `close` -- a non-awaited close would leave `turns` at its null default. */
function makeRecordingSink({ turns = null, closeDelay = false } = {}) {
	const writes = [];
	let closeCalls = 0;
	return {
		writes,
		get closeCalls() {
			return closeCalls;
		},
		write(chunk) {
			writes.push(chunk);
		},
		close: async () => {
			closeCalls += 1;
			if (closeDelay) await new Promise((resolve) => setImmediate(resolve));
			return { turns };
		},
	};
}

test("issue #1317: a forge job's notes say its outbox is there for them alone, a folder's that it has one anyway, and no other job has the variable", { skip }, async () => {
	for (const [over, said] of [[{ kind: "github", proposeNotes: true }, "PI_PROPOSE_NOTES=only"], [{ kind: "local", proposeNotes: true }, "PI_PROPOSE_NOTES=1"], [{ kind: "github" }, undefined], [{ kind: "github", proposeNotes: "1" }, undefined]]) {
		const rec = {};
		await mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, spawnFn: fakeSpawn(rec) })({ job: { ...JOB, ...over }, prepared: PREPARED, name: "j1", signal: new AbortController().signal });
		assert.equal(rec.args.find((arg) => arg.startsWith("PI_PROPOSE_NOTES")), said, JSON.stringify(over));
	}
});

test("an already-aborted signal returns {code:137, aborted:true} and NEVER spawns docker", { skip }, async () => {
	const rec = {};
	const runContainer = mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, spawnFn: fakeSpawn(rec) });
	const ac = new AbortController();
	ac.abort();
	const result = await runContainer({ job: JOB, prepared: PREPARED, name: "j1", signal: ac.signal });
	// `started: false`: the runtime was never asked, which an answer's run needs to know (issue #1470).
	assert.deepEqual(result, { code: 137, aborted: true, started: false, turns: null, tokens: null, session: null, usage: null, context: null, exitReason: null });
	assert.equal(rec.cmd, undefined, "no container may start once the timeout has fired");
});

test("launches docker with the isolation argv and returns the container's exit code", { skip }, async () => {
	const rec = {};
	const runContainer = mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, spawnFn: fakeSpawn(rec, 2) });
	const result = await runContainer({ job: JOB, prepared: PREPARED, name: "j1", signal: new AbortController().signal });
	assert.equal(result.code, 2, "exit 2 (policy) is a normal outcome, not an error to reject on");
	assert.equal(result.aborted, false, "no worker abort -> the code stands on its own");
	assert.equal(rec.cmd, "docker");
	assert.ok(rec.args.includes("--cap-drop=ALL"), "isolation flags present");
	assert.ok(rec.args.includes("/host/jobs/j1:/job:ro"), "whole /job mounted read-only");
	assert.ok(rec.args.includes("/host/folder:/workspace"), "the folder is the workspace");
	assert.equal(containerEnvOf(rec.args, rec.opts).ANTHROPIC_API_KEY, "sk-real", "the provider key is forwarded");
	assert.ok(!rec.args.some((a) => a.includes("sk-real")), "through the client's environment, never the argv (issue #1114)");
});

test("exit 1 (infra) is returned, not thrown -- it is retryable, not a spawn error", { skip }, async () => {
	const runContainer = mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, spawnFn: fakeSpawn({}, 1) });
	const result = await runContainer({ job: JOB, prepared: PREPARED, name: "j1", signal: new AbortController().signal });
	assert.deepEqual(result, { code: 1, aborted: false, turns: null, tokens: null, session: null, usage: null, context: null, exitReason: null, exitLineCode: null, mainCredentialSource: { source: "host-env" }, credentials: HANDED });
});

test("close 137 while the worker aborted => {code:137, aborted:true} (our docker stop is POLICY)", { skip }, async () => {
	const ac = new AbortController();
	const runContainer = mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, spawnFn: fakeSpawnAbortedThenClose(ac, 137) });
	const result = await runContainer({ job: JOB, prepared: PREPARED, name: "j1", signal: ac.signal });
	assert.deepEqual(result, { code: 137, aborted: true, turns: null, tokens: null, session: null, usage: null, context: null, exitReason: null, exitLineCode: null, mainCredentialSource: { source: "host-env" }, credentials: HANDED });
});

test("close 137 with a signal that never aborted => {code:137, aborted:false} (kernel OOM stays infra)", { skip }, async () => {
	const runContainer = mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, spawnFn: fakeSpawn({}, 137) });
	const result = await runContainer({ job: JOB, prepared: PREPARED, name: "j1", signal: new AbortController().signal });
	assert.deepEqual(result, { code: 137, aborted: false, turns: null, tokens: null, session: null, usage: null, context: null, exitReason: null, exitLineCode: null, mainCredentialSource: { source: "host-env" }, credentials: HANDED });
});

test("refuses before spawning if the provider is unconfigured (pre-spend guard)", { skip }, async () => {
	const rec = {};
	const runContainer = mod.makeRunContainer({ image: "pi-job:x", hostEnv: {}, spawnFn: fakeSpawn(rec) });
	await assert.rejects(
		() => runContainer({ job: JOB, prepared: PREPARED, name: "j1", signal: new AbortController().signal }),
		(e) => e.piDispatchConfig === true,
	);
	assert.equal(rec.cmd, undefined, "no container for an unconfigured provider");
});

// REQ-GLOBAL-PI-OVERLAY staged packages. The staged set lives on the factory (boot-time, like
// allowGlobalExtensions); the per-job opt-OUT lives on the job (per-job, like maxTurns). Asserted through
// the argv, which is the contract the container actually sees.
const STAGED = ["/opt/pi-global/packages/pi-playwright", "/opt/pi-global/packages/pi-lint"];
const PI_PACKAGES_ARG = "PI_PACKAGES=/opt/pi-global/packages/pi-playwright:/opt/pi-global/packages/pi-lint";

/** Run one job through the factory with the staged set wired, and hand back the recorded argv. */
async function argvFor(job, packagePaths = STAGED, factory = {}) {
	const rec = {};
	const runContainer = mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, packagePaths, spawnFn: fakeSpawn(rec), ...factory });
	await runContainer({ job, prepared: PREPARED, name: "j1", signal: new AbortController().signal });
	return rec.args;
}

test("a canary's candidate replaces the staged copy for this job, and a job beside it sees the staged set (issue #796)", { skip }, async () => {
	const rec = {};
	const runContainer = mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, packagePaths: STAGED, spawnFn: fakeSpawn(rec) });
	const prepared = { ...PREPARED, packageCanary: { replaces: "pi-lint", tree: "pi-lint--2.0.0--abcd1234" } };
	await runContainer({ job: JOB, prepared, name: "j1", signal: new AbortController().signal });
	assert.ok(rec.args.includes("PI_PACKAGES=/opt/pi-global/packages/pi-playwright:/job/canary/pi-lint--2.0.0--abcd1234"), "in its place, and the staged copy is gone");
	assert.equal(containerEnvOf(rec.args, rec.opts).PI_PACKAGE_CANARY, "/job/canary/pi-lint--2.0.0--abcd1234");
	// The same factory, the same overlay, and no candidate: this is the concurrent job.
	const beside = await argvFor(JOB);
	assert.ok(beside.includes(PI_PACKAGES_ARG));
	assert.ok(!envNamesOf(beside).includes("PI_PACKAGE_CANARY"), "a job that is not a canary names none, bare or valued");
});

test("a canary's candidate is at this layout's own /job, so that it means the same on every venue (issue #796)", { skip }, async () => {
	const { layoutFor } = await import("../src/job-layout.mjs");
	const rec = {};
	const runContainer = mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, packagePaths: STAGED, spawnFn: fakeSpawn(rec), layout: "sandbox" });
	await runContainer({ job: JOB, prepared: { ...PREPARED, packageCanary: { replaces: "pi-lint", tree: "pi-lint--2.0.0--abcd1234" } }, name: "j1", signal: new AbortController().signal });
	const job = layoutFor("sandbox").job;
	assert.notEqual(job, "/job", "this layout is the one that differs");
	assert.equal(containerEnvOf(rec.args, rec.opts).PI_PACKAGE_CANARY, `${job}/canary/pi-lint--2.0.0--abcd1234`);
});

test("a council's digest and its runner's reason are handed over from a verified line alone, whatever the code, and to no other job (issue #1240)", { skip }, async () => {
	const digest = "c".repeat(64);
	const council = { ...JOB, purpose: "council", council: { id: "a".repeat(64) } };
	const run = async (sink, { code = 0, job = council } = {}) => {
		const prepared = { ...PREPARED };
		await mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, spawnFn: fakeSpawnStdin({}, code), mintExitKey: () => MINTED, openJobLog: () => ({ write() {}, close: async () => ({ turns: null, tokens: null, session: null, usage: null, context: null, exitReason: null, exitAuth: "verified", councilDigest: digest, ...sink }) }) })({ job, prepared, name: "j1", signal: new AbortController().signal, exitAuth: true }).catch(() => {});
		return [prepared.councilDigest, prepared.councilReason];
	};
	assert.deepEqual(await run({ exitReason: "stop" }), [digest, "stop"]);
	assert.deepEqual(await run({ exitReason: "council-over-cap", councilDigest: undefined }, { code: 2 }), [undefined, "council-over-cap"]);
	assert.deepEqual(await run({}, { code: 1 }), [digest, null], "a container that was stopped keeps the votes it signed for");
	assert.deepEqual(await run({ exitAuth: "unverified", exitReason: "council-over-cap" }), [undefined, undefined], "a line nobody signed says nothing");
	assert.deepEqual(await run({ councilDigest: "x" }), [undefined, null]);
	assert.deepEqual(await run({}, { job: JOB }), [undefined, undefined]);
});

test("what the runner said of a canary reaches the result from a verified line, and an unverified one says nothing (issue #796)", { skip }, async () => {
	const verified = { turns: null, tokens: null, session: null, usage: null, context: null, exitReason: null, exitLineCode: 0, canaryLoad: "loaded", exitAuth: "verified" };
	const run = async (sink) => await mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, spawnFn: fakeSpawnStdin({}, 0), mintExitKey: () => MINTED, openJobLog: () => ({ write() {}, close: async () => sink }) })({ job: JOB, prepared: PREPARED, name: "j1", signal: new AbortController().signal, exitAuth: true });
	assert.equal((await run(verified)).canaryLoad, "loaded");
	for (const closed of [{ ...verified, exitAuth: "unverified" }, { ...verified, exitAuth: undefined }, { ...verified, canaryLoad: null }]) {
		assert.equal(Object.hasOwn(await run(closed), "canaryLoad"), false, "a job's own printout claiming it is not the runner's word");
	}
	// And off the real sink, so that a word the runner did print is not lost between the line and the result.
	const { makeLogSink } = await import("../src/run-history.mjs");
	const fs = { mkdirSync() {}, createWriteStream: () => null };
	const line = (fields) => `\n${JSON.stringify({ event: "exit", jobId: "j1", code: 0, ...fields })}\n`;
	for (const [chunk, want] of [[line({ canaryLoad: "loaded" }), "loaded"], [line({ canaryLoad: "failed" }), "failed"], [line({ canaryLoad: "passed" }), undefined], [line({}), undefined]]) {
		const runContainer = mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, onOutput: () => {}, openJobLog: makeLogSink({ logsDir: "/logs", enabled: false, fs }), spawnFn: fakeSpawnWithData({}, { chunks: [Buffer.from(chunk)] }) });
		const result = await runContainer({ job: JOB, prepared: PREPARED, name: "j1", signal: new AbortController().signal });
		assert.equal(result.canaryLoad, want, chunk);
	}
});

test("packages: true passes the boot-staged set through to the container env", { skip }, async () => {
	const args = await argvFor({ ...JOB, packages: true });
	assert.ok(args.includes(PI_PACKAGES_ARG), "an explicitly opted-in job must carry the \":\"-joined staged container paths");
});

test("packages ABSENT loads the staged set -- staging is the opt-in, the trigger flag is only an opt-out", { skip }, async () => {
	const args = await argvFor(JOB);
	assert.ok(args.includes(PI_PACKAGES_ARG), "an unflagged job gets what the operator staged");
});

test("packages: false is the ONLY thing that withholds the staged set", { skip }, async () => {
	const args = await argvFor({ ...JOB, packages: false });
	assert.ok(!args.some((a) => String(a).startsWith("PI_PACKAGES")), "an explicit opt-out yields no PI_PACKAGES at all");
});

test("a job that withholds the staged packages still loads the one its login signs in with, that alone, and its record names it (issue #1840)", { skip }, async () => {
	const own = "/opt/pi-global/packages/pi-anthropic-oauth";
	const paths = Object.assign(() => [...STAGED, own], { rowOf: (path) => (path === own ? { name: "pi-anthropic-oauth", version: "0.3.11" } : { name: "another", version: "1.0.0" }), stageRead: () => true });
	const login = (over = {}) => ({ provider: "anthropic", connectionId: "claude", adapter: "pi-anthropic-oauth@0.3.11", generation: 1, expiresAt: 2, deadlineAt: 1, root: own, digest: "a".repeat(64), env: { ANTHROPIC_OAUTH_TOKEN: "sk-ant-oat01-made-up" }, ...over });
	const start = async (job, subscriptionAuth) => {
		const rec = {};
		await mod.makeRunContainer({ image: "pi-job:x", hostEnv: {}, packagePaths: paths, spawnFn: fakeSpawn(rec) })({ job, prepared: PREPARED, name: "j1", signal: new AbortController().signal, subscriptionAuth });
		return rec.args.filter((arg) => String(arg).startsWith("PI_PACKAGES"));
	};
	for (const job of [{ ...JOB, packages: false }, { ...JOB, packages: false, purpose: "merge-review" }, { ...JOB, packages: false, watch: {} }, { ...JOB, packages: false, purpose: "task-draft", taskDraft: { id: "0123456789abcdef" } }]) {
		assert.deepEqual(await start(job, [login()]), [`PI_PACKAGES=${own}`], JSON.stringify(job));
	}
	assert.deepEqual(await start(JOB, [login()]), [`PI_PACKAGES=${[...STAGED, own].join(":")}`], "a job that withholds none is handed them all, as before");
	const { root: _root, digest: _digest, ...native } = login({ provider: "openai", adapter: "openai-chatgpt", env: { OPENAI_API_KEY: "made-up" } });
	assert.deepEqual(await start({ ...JOB, provider: "openai", packages: false }, [native]), [], "a login pi carries itself has no package to load");
});

test("the STRING \"false\" does not opt out -- parseTriggers refuses it before it can become job data", { skip }, async () => {
	// The strictness moved rather than vanished: `!== false` here is only safe because the trigger validator
	// rejects every non-boolean run.packages fail-loud at load. This pins the halves together.
	const args = await argvFor({ ...JOB, packages: "false" });
	assert.ok(args.includes(PI_PACKAGES_ARG), "only the boolean false withholds; a string is not it");
});

test("packages: true with NOTHING staged still yields no PI_PACKAGES (the opt-in is not a promise)", { skip }, async () => {
	const args = await argvFor({ ...JOB, packages: true }, []);
	assert.ok(!args.some((a) => String(a).startsWith("PI_PACKAGES")), "an empty staged set omits the variable, never PI_PACKAGES=");
});

test("the trigger's flow reaches the container env, and a flowless job emits no PI_FLOW", { skip }, async () => {
	// Issue #189: run.flow rides env, not event.json (an execution knob is not a fact about the
	// delivery), so the runner can compare it against the skill set that actually loaded.
	const withFlow = await argvFor({ ...JOB, flow: "review" });
	assert.ok(withFlow.includes("PI_FLOW=review"), "run.flow must reach the runner structurally");
	const without = await argvFor(JOB);
	assert.ok(!without.some((a) => String(a).startsWith("PI_FLOW")), "a bare run.task job emits no PI_FLOW at all");
});

test("the trigger's command reaches the container env, and a commandless job emits no PI_COMMAND", { skip }, async () => {
	// Issue #189: run.command rides env like PI_FLOW (an execution knob is not a fact about the
	// delivery), so the runner can refuse an unregistered command before any spend.
	const withCmd = await argvFor({ ...JOB, command: "wf run nightly" });
	assert.ok(withCmd.includes("PI_COMMAND=wf run nightly"), "run.command must reach the runner structurally, args and all");
	const without = await argvFor(JOB);
	assert.ok(!without.some((a) => String(a).startsWith("PI_COMMAND")), "a commandless job emits no PI_COMMAND at all");
	// Issue #1848: where the command writes a roadmap, the runner is told to take the deployment's own and no other.
	assert.ok((await argvFor({ ...JOB, command: "plan web", roadmap: { project: "web" } })).includes("PI_COMMAND_SOURCE=deployment"));
	assert.ok(!(await argvFor({ ...JOB, flow: "keep", roadmap: { project: "web" } })).some((a) => String(a).startsWith("PI_COMMAND")));
	assert.ok(!withCmd.some((a) => String(a).startsWith("PI_COMMAND_SOURCE")), "every other command job is as it was");
	// A blank string is treated as absent, the same guard the flow line keeps -- never PI_COMMAND=.
	const blank = await argvFor({ ...JOB, command: "   " });
	assert.ok(!blank.some((a) => String(a).startsWith("PI_COMMAND")));
});

test("the job's effective model list reaches the container env, and an unrestricted job emits no PI_ALLOWED_MODELS (#502)", { skip }, async () => {
	const withList = await argvFor({ ...JOB, models: ["anthropic/m", "openai/gpt-x"] });
	assert.ok(withList.includes("PI_ALLOWED_MODELS=anthropic/m,openai/gpt-x"), "the list must reach the runner, comma-joined");
	const without = await argvFor(JOB);
	assert.ok(!without.some((a) => String(a).startsWith("PI_ALLOWED_MODELS")), "an unrestricted job emits no PI_ALLOWED_MODELS at all");
	const junk = await argvFor({ ...JOB, models: [] });
	assert.ok(!junk.some((a) => String(a).startsWith("PI_ALLOWED_MODELS")));
});

test("the trigger's excludeTools reach the container env, and an unflagged job emits no PI_EXCLUDE_TOOLS", { skip }, async () => {
	// Issue #291: run.excludeTools rides env like PI_COMMAND (a permission boundary is not a fact about
	// the delivery), so the runner can withhold the tools structurally at createAgentSession.
	const withXt = await argvFor({ ...JOB, excludeTools: ["bash", "edit"] });
	assert.ok(withXt.includes("PI_EXCLUDE_TOOLS=bash,edit"), "run.excludeTools must reach the runner structurally, comma-joined");
	const without = await argvFor(JOB);
	assert.ok(!without.some((a) => String(a).startsWith("PI_EXCLUDE_TOOLS")), "an unflagged job emits no PI_EXCLUDE_TOOLS at all");
	// Junk shapes are treated as absent, the same defensive guard the flow/command lines keep: the
	// loader guarantees a non-empty array, so anything else is a hand-built job, and an empty variable
	// is worse than none.
	const junk = await argvFor({ ...JOB, excludeTools: [] });
	assert.ok(!junk.some((a) => String(a).startsWith("PI_EXCLUDE_TOOLS")));
});

test("run.awaitInput reaches the container as PI_AWAIT_INPUT=1 only beside a staged transcript (issue #625)", { skip }, async () => {
	const withSession = async (job, prepared) => {
		const rec = {};
		const runContainer = mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, packagePaths: STAGED, spawnFn: fakeSpawn(rec) });
		await runContainer({ job, prepared, name: "j1", signal: new AbortController().signal });
		return rec.args;
	};
	const session = { key: "k", hostDir: "/host/jobs/j1/session", resume: true, reason: "resumed" };
	assert.ok((await withSession({ ...JOB, awaitInput: true }, { ...PREPARED, session })).includes("PI_AWAIT_INPUT=1"));
	// No transcript staged (a fork, or a store that degraded): the runner would refuse the flag, so it is not armed.
	assert.ok(!(await withSession({ ...JOB, awaitInput: true }, PREPARED)).some((a) => String(a).startsWith("PI_AWAIT_INPUT")));
	assert.ok(!(await withSession(JOB, { ...PREPARED, session })).some((a) => String(a).startsWith("PI_AWAIT_INPUT")));
});

test("issue #917: a fresh-mode ask stages the per-job session folder and arms PI_AWAIT_INPUT=fresh, even where the venue copies", { skip }, async () => {
	const jobDir = tempDir("pi-rc-fresh-");
	const rec = {};
	// `stageLive: null`, a copying venue's seam: the fresh ask stages its own folder, never through the live tail.
	const runContainer = mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, packagePaths: STAGED, spawnFn: fakeSpawn(rec), stageLive: null });
	await runContainer({ job: { ...JOB, kind: "github", awaitInput: true }, prepared: { ...PREPARED, jobDir }, name: "j1", signal: new AbortController().signal });
	const env = containerEnvOf(rec.args, rec.opts);
	assert.equal(env.PI_AWAIT_INPUT, "fresh", "fresh mode, not the resume value");
	assert.equal(typeof env.PI_SESSION_FILE, "string", "the question file's folder is named to the runner");
	assert.ok(existsSync(join(jobDir, "session")), "the per-job session folder exists on the host");
	assert.ok(rec.args.map(String).some((a) => a.includes(join(jobDir, "session"))), "and it is the folder the container writes into");
	// Resume mode beside a staged transcript is the old value; a job that cannot ask is not armed.
	const rec2 = {};
	await mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, packagePaths: STAGED, spawnFn: fakeSpawn(rec2), stageLive: null })({ job: { ...JOB, kind: "github", awaitInput: true, resume: true }, prepared: { ...PREPARED, jobDir, session: { key: "k", hostDir: join(jobDir, "session"), resume: true, reason: "resumed" } }, name: "j2", signal: new AbortController().signal });
	assert.equal(containerEnvOf(rec2.args, rec2.opts).PI_AWAIT_INPUT, "1");
	const rec3 = {};
	await mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, packagePaths: STAGED, spawnFn: fakeSpawn(rec3), stageLive: null })({ job: { ...JOB, kind: "github" }, prepared: { ...PREPARED, jobDir }, name: "j3", signal: new AbortController().signal });
	assert.equal(containerEnvOf(rec3.args, rec3.opts).PI_AWAIT_INPUT, undefined);
});

test("issue #917: the question file's digest reaches the result only off a verified completed line of a job armed to ask", { skip }, async () => {
	const digest = "d".repeat(64);
	const signed = { turns: null, tokens: null, session: null, usage: null, context: null, exitReason: "awaiting-input", exitLineCode: 0, askDigest: digest, exitAuth: "verified" };
	const run = async (sink, job = { ...JOB, awaitInput: true }) => await mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, spawnFn: fakeSpawnStdin({}, 0), mintExitKey: () => MINTED, stageLive: null, openJobLog: () => ({ write() {}, close: async () => sink }) })({ job, prepared: PREPARED, name: "j1", signal: new AbortController().signal, exitAuth: true });
	assert.equal((await run(signed)).askDigest, digest);
	assert.equal(Object.hasOwn(await run({ ...signed, exitAuth: "unverified" }), "askDigest"), false, "an unsigned line hands over no question file");
	assert.equal(Object.hasOwn(await run(signed, JOB), "askDigest"), false, "a job the worker did not arm to ask hands over none");
	const unkeyed = await mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, spawnFn: fakeSpawnStdin({}, 0), stageLive: null, openJobLog: () => ({ write() {}, close: async () => ({ ...signed, exitAuth: undefined }) }) })({ job: { ...JOB, awaitInput: true }, prepared: PREPARED, name: "j1", signal: new AbortController().signal });
	assert.equal(Object.hasOwn(unkeyed, "askDigest"), false, "no key issued: no signed line, no question file");
});

test("issue #1568: a job asked for its finish line is offered the tool beside its session folder, and its digest reaches the result only off a verified completed line", { skip }, async () => {
	const digest = "d".repeat(64);
	const signed = { turns: null, tokens: null, session: null, usage: null, context: null, exitReason: null, exitLineCode: 0, doneMeansDigest: digest, exitAuth: "verified" };
	const run = async (sink, { asked = true, code = 0, session = true, exitAuth = true } = {}) => {
		const rec = {};
		const jobDir = tempDir("pi-rc-done-");
		const prepared = { ...PREPARED, jobDir, ...(asked ? { doneMeansAsked: true } : {}), ...(session ? { session: { key: "k", hostDir: join(jobDir, "session"), resume: false } } : {}) };
		const result = await mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, packagePaths: STAGED, spawnFn: fakeSpawnStdin(rec, code), mintExitKey: () => MINTED, stageLive: null, openJobLog: () => ({ write() {}, close: async () => sink }) })({ job: JOB, prepared, name: "j1", signal: new AbortController().signal, exitAuth });
		return [containerEnvOf(rec.args, rec.opts).PI_DONE_MEANS, result.doneMeansDigest];
	};
	assert.deepEqual(await run(signed), ["1", digest]);
	assert.deepEqual(await run({ ...signed, exitAuth: "unverified" }), ["1", undefined], "an unsigned line hands over nothing");
	assert.deepEqual(await run(signed, { asked: false }), [undefined, undefined], "a job nobody asked");
	assert.deepEqual(await run(signed, { code: 1 }), ["1", undefined], "a run that failed");
	assert.deepEqual(await run(signed, { exitAuth: false }), [undefined, undefined], "an image that signs nothing is not asked");
	assert.deepEqual(await run(signed, { session: false }), ["1", digest], "a folder of its own is staged where the job has none, as for a question");
});

test("issue #1581: a test of main is told its commit beside its session folder, and its word's digest reaches the result only off a verified completed line", { skip }, async () => {
	const [digest, head] = ["d".repeat(64), "a".repeat(40)];
	const signed = { turns: null, tokens: null, session: null, usage: null, context: null, exitReason: null, exitLineCode: 0, mainVerdictDigest: digest, exitAuth: "verified" };
	const run = async (sink, { asked = true, code = 0, exitAuth = true } = {}) => {
		const rec = {};
		const prepared = { ...PREPARED, jobDir: tempDir("pi-rc-main-"), ...(asked ? { mainCheck: head } : {}) };
		const result = await mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, packagePaths: STAGED, spawnFn: fakeSpawnStdin(rec, code), mintExitKey: () => MINTED, stageLive: null, openJobLog: () => ({ write() {}, close: async () => sink }) })({ job: JOB, prepared, token: "t", name: "c", exitAuth });
		return [containerEnvOf(rec.args, rec.opts).PI_MAIN_CHECK, result.mainVerdictDigest];
	};
	assert.deepEqual(await run(signed), [head, digest]);
	const rec = {};
	await mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, packagePaths: STAGED, spawnFn: fakeSpawnStdin(rec, 0), mintExitKey: () => MINTED, stageLive: null, openJobLog: () => ({ write() {}, close: async () => signed }) })({ job: JOB, prepared: { ...PREPARED, jobDir: tempDir("pi-rc-main-"), mainCheck: head, mainParts: [{ id: "checkout", name: "Checkout", test: "pay" }] }, token: "t", name: "c", exitAuth: true });
	assert.equal(containerEnvOf(rec.args, rec.opts).PI_MAIN_PARTS, '[{"id":"checkout","name":"Checkout"}]', "issue #1668: the parts it answers for");
	assert.deepEqual(await run({ ...signed, exitAuth: "unverified" }), [head, undefined]);
	assert.deepEqual(await run(signed, { asked: false }), [undefined, undefined]);
	assert.deepEqual(await run(signed, { code: 1 }), [head, undefined], "a test that failed to finish says nothing");
	assert.deepEqual(await run(signed, { exitAuth: false }), [undefined, undefined]);
});

test("the recover and recovering call options reach the container as PI_RECOVER=1 and PI_RECOVERING=1 only when true (issue #645)", { skip }, async () => {
	const argv = async (job, opts) => {
		const rec = {};
		// `stageLive: null`: PREPARED's job dir is a made-up host path, and an armed job would stage its transcript there.
		const runContainer = mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, packagePaths: STAGED, spawnFn: fakeSpawn(rec), stageLive: null });
		await runContainer({ job, prepared: PREPARED, name: "j1", signal: new AbortController().signal, ...opts });
		return rec.args.map(String);
	};
	const has = (args, name) => args.some((a) => a.startsWith(`${name}=`));
	const both = await argv(JOB, { recover: true, recovering: true });
	assert.ok(both.includes("PI_RECOVER=1"));
	assert.ok(both.includes("PI_RECOVERING=1"));
	const armedOnly = await argv(JOB, { recover: true });
	assert.ok(armedOnly.includes("PI_RECOVER=1"));
	assert.equal(has(armedOnly, "PI_RECOVERING"), false, "the two are read apart: armed is not the continuation");
	for (const value of [undefined, false, "true", 1]) {
		const args = await argv(JOB, { recover: value, recovering: value });
		assert.equal(has(args, "PI_RECOVER"), false, String(value));
		assert.equal(has(args, "PI_RECOVERING"), false, String(value));
	}
	// Off the call bag, never off `job`: the processor decides, so a job that merely carries the flag arms nothing.
	const fromJob = await argv({ ...JOB, recover: true, recovering: true }, {});
	assert.equal(has(fromJob, "PI_RECOVER"), false);
	assert.equal(has(fromJob, "PI_RECOVERING"), false);
});

test("the trigger's run.mcp reaches the container env as PI_MCP_SERVERS, and a job without it emits none (REQ-MCP-OPERATOR-SERVERS)", { skip }, async () => {
	assert.ok((await argvFor({ ...JOB, mcp: ["docs", "files"] })).includes("PI_MCP_SERVERS=docs,files"));
	for (const job of [JOB, { ...JOB, mcp: [] }, { ...JOB, mcp: "docs" }]) {
		assert.ok(!(await argvFor(job)).some((a) => String(a).startsWith("PI_MCP_SERVERS")));
	}
});

test("the job's dollar cap reaches the container env as PI_MAX_COST_MICROS, 0 included, and an uncapped job emits none (#501)", { skip }, async () => {
	// The hop from the effective job to buildContainerEnv. Dropped here, every capped job would pass the costCap
	// gate and then run with NO cap on Docker and Podman alike, so this asserts the argv itself.
	for (const maxCostMicros of [0, 500_000]) {
		const argv = await argvFor({ ...JOB, maxCostMicros });
		assert.ok(argv.includes(`PI_MAX_COST_MICROS=${maxCostMicros}`), `cap ${maxCostMicros} must reach the runner`);
	}
	for (const job of [{ ...JOB, maxCostMicros: null }, JOB]) {
		const argv = await argvFor(job);
		assert.ok(!argv.some((a) => String(a).startsWith("PI_MAX_COST_MICROS")), "no cap: no variable at all");
	}
});

test("the job's subscription allowance reaches the container env as PI_SUBSCRIPTION_ALLOWANCE_MICROS, 0 included, and a job without one emits none (#1008)", { skip }, async () => {
	// The hop from effectiveJobOf's `maxSubscriptionMicros` to buildContainerEnv. Dropped here, a job with an allowance would
	// pass the subscriptionAllowance gate and then run its subscription calls with no dollar limit.
	for (const maxSubscriptionMicros of [0, 12_500_000]) {
		const argv = await argvFor({ ...JOB, maxSubscriptionMicros });
		assert.ok(argv.includes(`PI_SUBSCRIPTION_ALLOWANCE_MICROS=${maxSubscriptionMicros}`), `allowance ${maxSubscriptionMicros} must reach the runner`);
	}
	for (const job of [{ ...JOB, maxSubscriptionMicros: null }, JOB]) {
		const argv = await argvFor(job);
		assert.ok(!argv.some((a) => String(a).startsWith("PI_SUBSCRIPTION_ALLOWANCE_MICROS")), "no allowance: no variable at all");
	}
});

test("overlay extensions: the factory default emits nothing, and only an explicit false emits the opt-out", { skip }, async () => {
	const on = await argvFor(JOB);
	assert.ok(!on.some((a) => String(a).startsWith("PI_GLOBAL_ALLOW_EXTENSIONS")), "loading is the absence of the variable, on both sides");
	const off = await argvFor(JOB, STAGED, { allowGlobalExtensions: false });
	assert.ok(off.includes("PI_GLOBAL_ALLOW_EXTENSIONS=0"), "the operator's opt-out reaches the container verbatim");
});

test("tee: every chunk reaches BOTH onOutput and the sink, in order", { skip }, async () => {
	const outputs = [];
	const sink = makeRecordingSink();
	const runContainer = mod.makeRunContainer({
		image: "pi-job:x",
		hostEnv: HOST,
		onOutput: (c) => outputs.push(c),
		openJobLog: () => sink,
		spawnFn: fakeSpawnWithData({}, { chunks: ["one", "two"], exitCode: 0 }),
	});
	const result = await runContainer({ job: JOB, prepared: PREPARED, name: "j1", signal: new AbortController().signal });
	assert.deepEqual(outputs, ["one", "two"], "onOutput sees both chunks in order");
	assert.deepEqual(sink.writes, ["one", "two"], "the sink tee sees both chunks in order");
	assert.equal(result.code, 0);
});

test("flush-before-resolve: resolve awaits a delayed sink.close and carries its turns", { skip }, async () => {
	const sink = makeRecordingSink({ turns: 7, closeDelay: true });
	const runContainer = mod.makeRunContainer({
		image: "pi-job:x",
		hostEnv: HOST,
		onOutput: () => {},
		openJobLog: () => sink,
		spawnFn: fakeSpawn({}, 0),
	});
	const result = await runContainer({ job: JOB, prepared: PREPARED, name: "j1", signal: new AbortController().signal });
	assert.equal(result.turns, 7, "turns from a close that resolves only after setImmediate proves resolve awaited it");
	assert.equal(result.code, 0);
	assert.equal(sink.closeCalls, 1, "close is invoked exactly once");
});

test("hostile sink: a throwing write and a rejecting close neither hang nor crash the run", { skip, timeout: 5000 }, async () => {
	const runContainer = mod.makeRunContainer({
		image: "pi-job:x",
		hostEnv: HOST,
		onOutput: () => {},
		openJobLog: () => ({
			write: () => {
				throw new Error("boom");
			},
			close: async () => {
				throw new Error("boom2");
			},
		}),
		spawnFn: fakeSpawnWithData({}, { chunks: ["x"], exitCode: 0 }),
	});
	const result = await runContainer({ job: JOB, prepared: PREPARED, name: "j1", signal: new AbortController().signal });
	assert.deepEqual(result, { code: 0, aborted: false, turns: null, tokens: null, session: null, usage: null, context: null, exitReason: null, exitLineCode: null, mainCredentialSource: { source: "host-env" }, credentials: HANDED }, "the swallowed sink faults leave code/aborted intact and turns/tokens/session/usage/context/exitReason null");
});

test("never-started: the sink is still closed (best-effort teardown) and the reject reason is unchanged", { skip }, async () => {
	const sink = makeRecordingSink();
	const runContainer = mod.makeRunContainer({
		image: "pi-job:x",
		hostEnv: HOST,
		onOutput: () => {},
		openJobLog: () => sink,
		spawnFn: fakeSpawnError({}),
	});
	await assert.rejects(
		() => runContainer({ job: JOB, prepared: PREPARED, name: "j1", signal: new AbortController().signal }),
		(e) => e.reason === "container-never-started",
	);
	assert.equal(sink.closeCalls, 1, "the never-started path still closes the sink");
});

test("a job's own image overrides the deployment default in the argv, and an imageless job runs the default", { skip }, async () => {
	// The image is the FINAL argv positional, so at(-1) is the whole assertion.
	const override = await argvFor({ ...JOB, image: "my-python:1.2.0" });
	assert.equal(override.at(-1), "my-python:1.2.0", "a trigger's run.image reaches docker");

	const fallback = await argvFor(JOB);
	assert.equal(fallback.at(-1), "pi-job:x", "an unflagged trigger runs the deployment default");
});

test("the argv can never fetch an image -- --pull=never rides every run, whichever image", { skip }, async () => {
	for (const job of [JOB, { ...JOB, image: "my-python:1.2.0" }]) {
		const args = await argvFor(job);
		assert.ok(args.includes("--pull=never"), "a per-trigger image name must not become a registry pull");
	}
});

test("the job's docker run gets this process's environment with only the job's credentials put in, so it talks to the daemon the endpoint read observed (#278, issue #1114)", { skip }, async () => {
	// credentialTransit's observation asks the docker CLI with this process's own environment. Since issue #1114 the job's
	// spawn passes an env, so the read describes the job's CLI only while that env is this process's own in everything
	// but the bare credentials. The base is the PROCESS's environment, not `hostEnv`, which is the job env's source and
	// here holds the provider key alone, as the canary replay's does: built on it, the CLI would lose PATH and HOME.
	const rec = {};
	const runContainer = mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, spawnFn: fakeSpawn(rec) });
	await runContainer({ job: JOB, prepared: PREPARED, name: "j1", signal: new AbortController().signal });
	assert.ok(rec.opts?.env, "docker was spawned with an env");
	// Whatever this process's environment holds (a runner may set its own provider key): every key of it is the client's
	// with the same value, but a key that folds to the credential's name, which is the job's alone.
	const credential = (k) => k.toUpperCase() === "ANTHROPIC_API_KEY";
	for (const [key, value] of Object.entries(process.env)) if (!credential(key)) assert.equal(rec.opts.env[key], value, key);
	assert.deepEqual(Object.keys(rec.opts.env).filter((k) => !Object.hasOwn(process.env, k) || credential(k)), ["ANTHROPIC_API_KEY"], "nothing else is added, and one key holds the credential");
	assert.equal(rec.opts.env.ANTHROPIC_API_KEY, "sk-real");
	assert.equal(containerEnvOf(rec.args, rec.opts).ANTHROPIC_API_KEY, "sk-real");
});

test("issue #1114: a host credential of the same name, in any case, never reaches the client env with the host's value, and a job's DOCKER_HOST, CONTAINER_HOST or CONTAINERS_CONF_OVERRIDE never moves the client", { skip }, async () => {
	const base = { PATH: "/usr/bin", GITHUB_TOKEN: "ghs_host_value", github_token: "ghs_host_lower", GH_TOKEN: "ghs_host_gh", DOCKER_HOST: "unix:///worker.sock", CONTAINER_HOST: "unix:///worker-podman.sock", CONTAINERS_CONF_OVERRIDE: "/worker/containers.conf" };
	const job = { kind: "github", provider: "anthropic", model: "m", maxTurns: 5, repo: "o/r" };
	const hostEnv = { ...HOST, DOCKER_HOST: "tcp://job.invalid:2375", CONTAINER_HOST: "ssh://job.invalid", CONTAINERS_CONF_OVERRIDE: "/job/containers.conf" };
	const rec = {};
	const logs = [];
	const run = mod.makeRunContainer({ image: "pi-job:x", hostEnv, forwardEnv: ["DOCKER_HOST", "CONTAINER_HOST", "CONTAINERS_CONF_OVERRIDE"], clientEnv: (env) => jobClientEnv(env, base), spawnFn: fakeSpawn(rec), log: (event, fields) => logs.push({ event, ...fields }) });
	await run({ job, token: "ghs_minted", prepared: { workspace: "/host/jobs/j1/workspace", jobDir: "/host/jobs/j1" }, name: "j1", signal: new AbortController().signal });
	const env = containerEnvOf(rec.args, rec.opts);
	assert.equal(env.GITHUB_TOKEN, "ghs_minted");
	assert.equal(env.GH_TOKEN, "ghs_minted");
	assert.deepEqual(Object.keys(rec.opts.env).filter((k) => k.toUpperCase() === "GITHUB_TOKEN"), ["GITHUB_TOKEN"], "the lower-case host key is gone too");
	assert.equal(Object.values(rec.opts.env).some((v) => String(v).startsWith("ghs_host")), false, "no host credential value is left in the client's environment");
	for (const key of ["DOCKER_HOST", "CONTAINER_HOST", "CONTAINERS_CONF_OVERRIDE"]) {
		assert.equal(rec.opts.env[key], base[key], `${key}: the client talks where the worker does`);
		assert.equal(env[key], hostEnv[key], `${key}: the container still gets the forwarded value, inline`);
	}
	// Kept on the argv, so the log says which, by name and never by value.
	assert.deepEqual(logs.filter((l) => l.event === "secret_env_on_argv"), [{ event: "secret_env_on_argv", container: "j1", names: ["DOCKER_HOST", "CONTAINER_HOST", "CONTAINERS_CONF_OVERRIDE"] }]);
	assert.ok(!JSON.stringify(logs).includes("job.invalid"));
});

test("issue #1114: the pre-spawn check passes every argv the worker's own callers build: a local job, a podman job, the canary replay", { skip }, async () => {
	const { buildPodmanRunArgs } = await import("../src/docker-run.mjs");
	const job = { kind: "github", provider: "anthropic", model: "m", maxTurns: 5, repo: "o/r" };
	const prepared = { workspace: "/host/jobs/j4/workspace", jobDir: "/host/jobs/j4" };
	const callers = {
		// start.mjs's local venue: the defaults, egress armed, a job user, run secrets and a forwarded variable.
		local: { factory: { hostEnv: { ...HOST, PRIVATE_DATABASE: "sk-test-db" }, forwardEnv: ["PRIVATE_DATABASE"], egress: true }, call: { token: "ghs_x", secrets: { DEPLOY_KEY: "sk-test-deploy", github_token: "sk-test-twin" }, user: "1234:1234", home: "/home/pi" } },
		// The podman bundle's builder and client env.
		podman: { factory: { hostEnv: HOST, bin: "podman", buildArgs: (opts) => buildPodmanRunArgs({ ...opts, cgroupParent: null }), clientEnv: jobClientEnv, egress: true }, call: { token: "ghs_x", user: "1234:1234", home: "/home/pi" } },
		// canary-runtime.mjs: the provider credential as the whole host env, egress armed, the signed exit line's `-i`.
		canary: { factory: { hostEnv: HOST, allowGlobalExtensions: false, packagePaths: [], egress: true, egressProxy: "pi-dispatch-canary-1-proxy" }, call: { exitAuth: true, jobId: "canary-1", user: "1234:1234", home: "/home/pi" } },
	};
	for (const [label, { factory, call }] of Object.entries(callers)) {
		const rec = {};
		const result = await mod.makeRunContainer({ image: "pi-job:x", onOutput: () => {}, spawnFn: stderrDocker(rec, { code: 0 }), ...factory })({ job, prepared, name: `j4-${label}`, signal: new AbortController().signal, ...call });
		assert.equal(result.code, 0, label);
		assert.ok(rec.opts?.env && rec.args.includes("ANTHROPIC_API_KEY"), `${label}: spawned, the credential bare`);
	}
});

test("issue #1114: an operator's case twin of the minted token stays inline and is named, and the minted value never reaches the argv", { skip }, async () => {
	// The loaders accept a run secret named `github_token` (only the exact GITHUB_TOKEN is reserved): beside a forge job's
	// minted GITHUB_TOKEN, the upper-case name goes bare and the twin stays `-e NAME=VALUE`.
	const job = { kind: "github", provider: "anthropic", model: "m", maxTurns: 5, repo: "o/r" };
	const rec = {};
	const logs = [];
	const run = mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, clientEnv: (env) => jobClientEnv(env, { PATH: "/usr/bin", github_token: "ghs_host_lower" }), spawnFn: fakeSpawn(rec), log: (event, fields) => logs.push({ event, ...fields }) });
	await run({ job, token: "ghs_minted_value", secrets: { github_token: "operator-twin-value" }, prepared: { workspace: "/host/jobs/j3/workspace", jobDir: "/host/jobs/j3" }, name: "j3", signal: new AbortController().signal });
	assert.equal(rec.args.some((a) => a.includes("ghs_minted_value")), false, "the minted value is on no argv token");
	assert.equal(rec.args[rec.args.indexOf("GITHUB_TOKEN") - 1], "-e", "the minted token's name is bare");
	assert.ok(rec.args.includes("github_token=operator-twin-value"), "the operator's twin is inline");
	assert.deepEqual(Object.entries(rec.opts.env).filter(([k]) => k.toUpperCase() === "GITHUB_TOKEN"), [["GITHUB_TOKEN", "ghs_minted_value"]], "one key per folded name in the client's environment, the minted value");
	const env = containerEnvOf(rec.args, rec.opts);
	assert.deepEqual([env.GITHUB_TOKEN, env.GH_TOKEN, env.github_token], ["ghs_minted_value", "ghs_minted_value", "operator-twin-value"]);
	assert.deepEqual(logs.filter((l) => l.event === "secret_env_on_argv"), [{ event: "secret_env_on_argv", container: "j3", names: ["github_token"] }]);
});

test("issue #1114: an argv that puts a credential's value back, or names a bare variable the job did not give the client, is refused before anything spawns", { skip }, async () => {
	const { buildDockerRunArgs } = await import("../src/docker-run.mjs");
	const { InfraRetry } = await import("../src/processor.mjs");
	// A builder from before issue #1114, and one that adds a bare name: both must stop at the pre-spawn check.
	const legacy = (opts) => buildDockerRunArgs(opts).map((a, i, all) => (all[i - 1] === "-e" && !a.includes("=") ? `${a}=${opts.env[a]}` : a));
	const extra = (opts) => {
		const args = buildDockerRunArgs(opts);
		return [...args.slice(0, -1), "-e", "AWS_SECRET_ACCESS_KEY", args.at(-1)];
	};
	for (const [buildArgs, why] of [[legacy, /carries the value of ANTHROPIC_API_KEY/], [extra, /bare -e AWS_SECRET_ACCESS_KEY whose value is not this job's/]]) {
		const rec = {};
		const run = mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, buildArgs, spawnFn: fakeSpawn(rec) });
		await assert.rejects(() => run({ job: JOB, prepared: PREPARED, name: "j1", signal: new AbortController().signal }), (error) => why.test(error.message) && !error.message.includes("sk-real") && !(error instanceof InfraRetry) && error.piDispatchConfig !== true);
		assert.equal(rec.cmd, undefined, "nothing spawned");
	}
	// A venue with no client env (openshell's exec) is not held to a docker argv's rule, and spawns with no `env`.
	const rec = {};
	await mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, buildArgs: legacy, clientEnv: null, spawnFn: fakeSpawn(rec) })({ job: JOB, prepared: PREPARED, name: "j1", signal: new AbortController().signal });
	assert.deepEqual(rec.opts, { stdio: ["ignore", "pipe", "pipe"] });
});

test("issue #1114: every credential of a full job leaves the argv, and the container env rebuilt from the argv and the client env is buildContainerEnv's map exactly", { skip }, async () => {
	const { buildContainerEnv } = await import("../src/env-allowlist.mjs");
	const job = { kind: "github", provider: "anthropic", model: "m", maxTurns: 5, repo: "o/r" };
	const hostEnv = { ANTHROPIC_API_KEY: "sk-test-provider-0001", PRIVATE_DATABASE: "postgres://u:sk-test-pw-0002@db.invalid/x" };
	const secrets = { DEPLOY_KEY: "sk-test-secret-0003", lower_case_secret: "sk-test-secret-0004" };
	const rec = {};
	const logs = [];
	// The run's own spawn, not the job network's around it.
	const run = mod.makeRunContainer({ image: "pi-job:x", hostEnv, forwardEnv: ["PRIVATE_DATABASE"], egress: true, spawnFn: stderrDocker(rec, { code: 0 }), log: (event, fields) => logs.push({ event, ...fields }) });
	await run({ job, token: "ghs_test_minted_0005", secrets, prepared: { workspace: "/host/jobs/j2/workspace", jobDir: "/host/jobs/j2" }, name: "j2", signal: new AbortController().signal });
	assert.ok(rec.args, "the run was spawned");
	const expected = buildContainerEnv({ provider: "anthropic", model: "m", maxTurns: 5, jobId: "j2", githubToken: "ghs_test_minted_0005", forgeKind: "github", hostEnv, forwardEnv: ["PRIVATE_DATABASE"], secrets, egress: true });
	const env = containerEnvOf(rec.args, rec.opts);
	// Its defined entries: an undefined one is no variable, on the argv or in the container.
	assert.deepEqual(env, Object.fromEntries(Object.entries(expected).filter(([, v]) => v !== undefined && v !== null)));
	for (const value of [...Object.values(secrets), hostEnv.ANTHROPIC_API_KEY, hostEnv.PRIVATE_DATABASE, "ghs_test_minted_0005"]) assert.equal(rec.args.some((a) => a.includes(value)), false, "a credential value is on the argv");
	assert.deepEqual(logs.filter((l) => l.event === "secret_env_on_argv"), [], "the worker's own egress variables are not a kept secret");
});

test("a job user runs as --user with HOME=/home/pi beside it, and no user means neither (issue #341)", { skip }, async () => {
	const rec = {};
	const runContainer = mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, spawnFn: fakeSpawn(rec) });
	await runContainer({ job: JOB, prepared: PREPARED, name: "j1", signal: new AbortController().signal, user: "1234:1234", home: "/home/pi" });
	assert.ok(rec.args.includes("--user=1234:1234"));
	assert.ok(rec.args.includes("HOME=/home/pi"));
	const plain = {};
	await mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, spawnFn: fakeSpawn(plain) })({ job: JOB, prepared: PREPARED, name: "j1", signal: new AbortController().signal });
	assert.ok(!plain.args.some((a) => a.startsWith("--user")), "no user, no flag: the argv is the one before issue #341");
	assert.ok(!plain.args.includes("HOME=/home/pi"));
});

test("a job user without HOME=/home/pi is refused before docker is ever spawned (issue #341)", { skip }, async () => {
	for (const home of [null, undefined, "/", "/workspace"]) {
		const rec = {};
		const runContainer = mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, spawnFn: fakeSpawn(rec) });
		await assert.rejects(() => runContainer({ job: JOB, prepared: PREPARED, name: "j1", signal: new AbortController().signal, user: "1234:1234", home }), /must be paired with HOME=\/home\/pi/, String(home));
		assert.equal(rec.cmd, undefined, String(home));
	}
});

test("issue #1358: the container of a folder's task mounts the worker's copy, relabelled as the worker's own, and nothing of its argv or its environment names the folder", { skip }, async () => {
	const recorder = {};
	const job = { ...JOB, folder: "/home/ops/site", flow: "tidy", folderTask: { item: "local:ops#15", n: 1 } };
	const prepared = { workspace: "/host/jobs/j1/workspace", jobDir: "/host/jobs/j1", outboxDir: "/host/jobs/j1/outbox", folder: "/home/ops/site", folderTask: { item: "local:ops#15", n: 1, scratch: "/host/artifacts/.folder-changes/.run-x", start: new Map([["secret.txt", {}]]), gitlinks: [] } };
	await mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, spawnFn: fakeSpawn(recorder) })({ job, prepared, name: "j1", signal: undefined, relabel: true });
	assert.ok(recorder.args.includes("/host/jobs/j1/workspace:/workspace:Z") || recorder.args.includes("/host/jobs/j1/workspace:/workspace:rw,Z"), recorder.args.join(" "));
	for (const word of ["/home/ops/site", ".folder-changes", "secret.txt", "local:ops"]) assert.ok(!recorder.args.join(" ").includes(word) && !JSON.stringify(containerEnvOf(recorder.args, recorder.opts)).includes(word), word);
});

test("relabel reaches the argv: a local job's own dirs carry :Z and its folder never does; a forge job's clone does (issue #355)", { skip }, async () => {
	const local = {};
	await mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, spawnFn: fakeSpawn(local) })({ job: JOB, prepared: { ...PREPARED, outboxDir: "/host/jobs/j1/outbox" }, name: "j1", signal: new AbortController().signal, relabel: true });
	const mounts = (args) => args.filter((_a, i) => args[i - 1] === "-v");
	assert.deepEqual(mounts(local.args), ["/host/jobs/j1:/job:ro,Z", "/host/folder:/workspace", "/host/jobs/j1/outbox:/outbox:Z"], "workspaceOwned false for a local job: the operator's folder keeps its own label");
	const forge = {};
	const githubJob = { kind: "github", provider: "anthropic", model: "m", maxTurns: 5, repo: "o/r" };
	await mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, spawnFn: fakeSpawn(forge) })({ job: githubJob, token: "ghs_x", prepared: { workspace: "/host/jobs/j2/workspace", jobDir: "/host/jobs/j2" }, name: "j2", signal: new AbortController().signal, relabel: true });
	assert.deepEqual(mounts(forge.args), ["/host/jobs/j2:/job:ro,Z", "/host/jobs/j2/workspace:/workspace:Z"], "workspaceOwned true for a forge job: its workspace is the worker's own clone");
	// Fails closed: a non-local job whose workspace is NOT inside its own job dir keeps that folder's label, whatever its
	// kind says, and so does one whose workspace is its job dir itself.
	for (const workspace of ["/host/elsewhere/workspace", "/host/jobs/j2-other/workspace", "/host/jobs/j2"]) {
		const outside = { args: null };
		await mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, spawnFn: fakeSpawn(outside) })({ job: githubJob, token: "ghs_x", prepared: { workspace, jobDir: "/host/jobs/j2" }, name: "j3", signal: new AbortController().signal, relabel: true });
		assert.ok(mounts(outside.args).includes(`${workspace}:/workspace`), `${workspace}: not the job's own, so never relabelled`);
	}
	// And the kind still counts on its own: a local job whose folder happens to sit inside its job dir is an operator's
	// folder all the same.
	const inside = { args: null };
	await mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, spawnFn: fakeSpawn(inside) })({ job: JOB, prepared: { workspace: "/host/jobs/j4/folder", jobDir: "/host/jobs/j4" }, name: "j4", signal: new AbortController().signal, relabel: true });
	assert.ok(mounts(inside.args).includes("/host/jobs/j4/folder:/workspace"), "a local job's folder is never relabelled");
});

test("no relabel, or anything but true, builds the argv it always did (issue #355)", { skip }, async () => {
	const runWith = async (extra) => {
		const rec = {};
		await mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, spawnFn: fakeSpawn(rec) })({ job: JOB, prepared: PREPARED, name: "j1", signal: new AbortController().signal, ...extra });
		return rec.args;
	};
	const before = await runWith({});
	assert.ok(before.includes("/host/jobs/j1:/job:ro"));
	for (const relabel of [false, "true", 1]) assert.deepEqual(await runWith({ relabel }), before, JSON.stringify(relabel));
});

// --- issue #345: a container that outlived its docker run -------------------------------------------------------

const CID = "d".repeat(64);
/** An in-memory host fs for the cidfile: `files` maps a path to its content; every rmSync is recorded. */
function cidFs(files = {}) {
	const removed = [];
	return {
		files,
		removed,
		readFileSync: (p) => {
			if (files[p] === undefined) throw Object.assign(new Error(`ENOENT: ${p}`), { code: "ENOENT" });
			return files[p];
		},
		rmSync: (p) => {
			removed.push(p);
			delete files[p];
		},
	};
}
/**
 * A docker whose `run` exits `runCode` (writing `cid` to the cidfile first, as the CLI does after a create) and whose
 * later steps answer from `steps`: `{ ps, stop, rm }`, each `{ code, stdout }` or "hang" (never closes).
 */
function detachedDocker({ runCode, cid = CID, steps = {}, fs, said = "", onRun = () => {} }) {
	const calls = [];
	const spawnFn = (cmd, args) => {
		calls.push(args);
		if (args[0] === "run") onRun();
		const child = new EventEmitter();
		child.stdout = new EventEmitter();
		child.stderr = new EventEmitter();
		child.kill = () => {};
		if (args[0] === "run") {
			const cidFile = args.find((a) => a.startsWith("--cidfile="))?.slice("--cidfile=".length);
			queueMicrotask(() => {
				if (cid !== null && cidFile) fs.files[cidFile] = `${cid}`;
				if (said !== "") child.stdout.emit("data", Buffer.from(said));
				child.emit("close", runCode);
			});
			return child;
		}
		const answer = steps[args[0]] ?? { code: 0, stdout: "" };
		if (answer !== "hang") {
			queueMicrotask(() => {
				if (answer.stdout) child.stdout.emit("data", answer.stdout);
				child.emit("close", answer.code);
			});
		}
		return child;
	};
	return { spawnFn, calls };
}
const runWith = async ({ runCode, cid, steps, said, files = {}, abortOnRun = false, neverStartedExits, detachedCheck = instantCheck() } = {}) => {
	const fs = cidFs(files);
	const controller = new AbortController();
	const signal = controller.signal;
	const atSpawn = {};
	const docker = detachedDocker({
		runCode,
		cid,
		steps,
		fs,
		said,
		onRun: () => {
			atSpawn.files = { ...fs.files };
			if (abortOnRun) controller.abort();
		},
	});
	const runContainer = mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, spawnFn: docker.spawnFn, fs, detachedCheck, ...(neverStartedExits ? { neverStartedExits } : {}) });
	const result = await runContainer({ job: JOB, prepared: PREPARED, name: "pi-job-j1", signal });
	return { result, calls: docker.calls, fs, atSpawn };
};
const psOf = (state) => ({ code: 0, stdout: `${CID} ${state}\n` });
/** A clock the detached check's retries advance without waiting. */
const instantCheck = () => {
	let t = 0;
	return { now: () => t, delay: async (ms) => (t += ms) };
};

test("the job argv writes this attempt's container ID beside the job dir, removing a stale one first and the file afterwards (#345)", { skip }, async () => {
	const { result, calls, fs, atSpawn } = await runWith({ runCode: 0, files: { "/host/jobs/j1.cid": "stale" } });
	assert.equal(atSpawn.files["/host/jobs/j1.cid"], undefined, "gone BEFORE docker is spawned, not only after the run");
	assert.equal(result.code, 0);
	assert.equal("detached" in result, false, "the result shape is unchanged unless a container was found detached");
	const run = calls.find((a) => a[0] === "run");
	assert.ok(run.includes("--cidfile=/host/jobs/j1.cid"), "beside the job dir, never inside the /job:ro mount");
	assert.ok(!run.includes("/host/jobs/j1.cid:/job:ro"));
	assert.equal(fs.removed[0], "/host/jobs/j1.cid", "a stale cidfile is removed before docker is spawned, which refuses an existing one");
	assert.equal(fs.files["/host/jobs/j1.cid"], undefined, "and the file is gone when the run ends");
	assert.equal(calls.filter((a) => a[0] !== "run").length, 0, "an exit that is not never-started checks nothing");
});

test("a never-started exit is checked against the cidfile: nothing created or nothing listed stays never-started, and a created-only container is removed (#345)", { skip }, async () => {
	for (const [label, opts] of [
		["no cidfile written (a name conflict, an absent image)", { runCode: 125, cid: null }],
		["an empty cidfile", { runCode: 125, cid: "" }],
		["not an ID", { runCode: 125, cid: "abc" }],
		["the ID no longer listed", { runCode: 125, steps: { ps: { code: 0, stdout: "" } } }],
	]) {
		const { result, calls } = await runWith(opts);
		assert.deepEqual([result.code, "detached" in result], [125, false], label);
		assert.ok(!calls.some((a) => a[0] === "stop"), `${label}: nothing is stopped`);
	}
	const created = await runWith({ runCode: 127, steps: { ps: psOf("created") } });
	assert.equal("detached" in created.result, false, "created and never started is still never started");
	assert.deepEqual(created.calls.filter((a) => a[0] !== "run"), [["ps", "-a", "--no-trunc", "--filter", `id=${CID}`, "--format", "{{.ID}} {{.State}}"], ["rm", "-f", CID]], "removed by ID, not stopped");
});

test("a container that wrote anything did start, also where a daemon that died under it left nothing to list (#1422)", { skip }, async () => {
	const gone = { ps: { code: 0, stdout: "" } };
	const { result } = await runWith({ runCode: 125, steps: gone, said: "{}\n" });
	assert.deepEqual([result.code, result.detached, "started" in result], [125, true, false]);
	for (const opts of [{ runCode: 1, steps: gone, said: "{}\n" }, { runCode: 125, steps: gone, said: "{}\n", neverStartedExits: [] }, { runCode: 125, steps: gone, said: "{}\n", abortOnRun: true }]) {
		assert.equal("detached" in (await runWith(opts)).result, false, JSON.stringify(opts));
	}
});

test("a never-started exit whose container is still there is stopped and removed BY ID and reported detached, and an unanswered ps counts too (#345)", { skip }, async () => {
	for (const [label, steps] of [
		["listed running", { ps: psOf("running") }],
		["listed exited", { ps: psOf("exited") }],
		["a line that is not this full ID", { ps: { code: 0, stdout: `${CID.slice(0, 12)}\n` } }],
		["ps failed", { ps: { code: 1, stdout: "" } }],
	]) {
		const { result, calls } = await runWith({ runCode: 125, steps });
		assert.deepEqual([result.code, result.detached], [125, true], label);
		assert.deepEqual(calls.filter((a) => a[0] === "stop" || a[0] === "rm"), [["stop", CID], ["rm", "-f", CID]], label);
	}
	const aborted = await runWith({ runCode: 125, steps: { ps: psOf("running") }, abortOnRun: true });
	assert.equal(aborted.result.aborted, true, "a run the worker aborted (its own docker stop) is not checked");
	assert.ok(!aborted.calls.some((a) => a[0] === "ps"));
	const other = await runWith({ runCode: 1, steps: { ps: psOf("running") } });
	assert.ok(!other.calls.some((a) => a[0] === "ps"), "exit 1 is the runner's own code: never checked");
	const declared = await runWith({ runCode: 125, steps: { ps: psOf("running") }, neverStartedExits: [] });
	assert.equal("detached" in declared.result, false, "an adapter that declares no never-started exits is never checked");
});

test("issue #998: a container that never started names no credential source, and one found detached after that exit does", { skip }, async () => {
	// Nothing created, or the ID no longer listed: the runtime's never-started exit, with nothing spent on any key.
	for (const opts of [{ runCode: 125, cid: null }, { runCode: 127, steps: { ps: psOf("created") } }, { runCode: 126, steps: { ps: { code: 0, stdout: "" } } }]) {
		const { result } = await runWith(opts);
		assert.deepEqual([result.code, "detached" in result, "mainCredentialSource" in result], [opts.runCode, false, false], JSON.stringify(opts));
	}
	// A container still there after that exit did start: it is stopped, reported detached, and keeps its source.
	const detached = await runWith({ runCode: 125, steps: { ps: psOf("running") } });
	assert.deepEqual([detached.result.detached, detached.result.mainCredentialSource], [true, { source: "host-env" }]);
	// The same code from a venue that declares it no never-started exit is the job's own, and keeps it.
	assert.deepEqual((await runWith({ runCode: 125, neverStartedExits: [] })).result.mainCredentialSource, { source: "host-env" });
});

test("the detached check is bounded: a ps that never answers is given up on and still stops the container (#345)", { skip, timeout: 10_000 }, async () => {
	const fs = cidFs();
	const calls = [];
	const spawnFn = (cmd, args) => {
		calls.push(args);
		const child = new EventEmitter();
		child.stdout = new EventEmitter();
		child.stderr = new EventEmitter();
		child.kill = () => {};
		if (args[0] !== "ps") queueMicrotask(() => child.emit("close", 0));
		return child;
	};
	fs.files["/host/jobs/j1.cid"] = CID;
	assert.equal(await mod.stopDetached({ spawnFn, cidFile: "/host/jobs/j1.cid", fs, timeoutMs: 20 }), true);
	assert.deepEqual(calls.map((a) => a[0]), ["ps", "stop", "rm"]);
	assert.equal(mod.DETACHED_CHECK_TIMEOUT_MS, 10_000);
});

test("only a full 64-hex ID in the cidfile is ever acted on: a prefix could name other containers (#345)", { skip }, async () => {
	for (const cid of [CID.slice(0, 12), `${CID}0`, "D".repeat(64), `${CID.slice(0, 63)}g`]) {
		const { result, calls } = await runWith({ runCode: 125, cid, steps: { ps: psOf("running") } });
		assert.equal("detached" in result, false, cid);
		assert.equal(calls.filter((a) => a[0] !== "run").length, 0, `${cid}: no docker step at all`);
	}
});

test("a check that meets a refused connection asks again until the service answers, then stops the container, within its bound (#345)", { skip }, async () => {
	const fs = cidFs({ "/host/jobs/j1.cid": CID });
	let t = 0;
	const calls = [];
	let psTries = 0;
	const spawnFn = (cmd, args) => {
		calls.push(args);
		const child = new EventEmitter();
		child.stdout = new EventEmitter();
		child.stderr = new EventEmitter();
		child.kill = () => {};
		queueMicrotask(() => {
			if (args[0] === "ps") {
				psTries++;
				if (psTries < 3) return child.emit("close", 1);
				child.stdout.emit("data", `${CID} running\n`);
			}
			child.emit("close", 0);
		});
		return child;
	};
	const clock = { now: () => t, delay: async (ms) => (t += ms) };
	assert.equal(await mod.stopDetached({ spawnFn, cidFile: "/host/jobs/j1.cid", fs, ...clock }), true);
	assert.deepEqual(calls.map((a) => a[0]), ["ps", "ps", "ps", "stop", "rm"], "two refused tries, then the answer, then stop and remove");
	assert.equal(t, 1000, "paced, not a spin");

	let never = 0;
	const down = (cmd, args) => {
		never++;
		const child = new EventEmitter();
		child.stdout = new EventEmitter();
		child.stderr = new EventEmitter();
		child.kill = () => {};
		queueMicrotask(() => child.emit("close", 1));
		return child;
	};
	t = 0;
	assert.equal(await mod.stopDetached({ spawnFn: down, cidFile: "/host/jobs/j1.cid", fs: cidFs({ "/host/jobs/j1.cid": CID }), ...clock, timeoutMs: 10_000 }), true, "a service that never comes back is still detached");
	assert.ok(t <= 10_000 && never <= 3 * 20 + 3, `bounded by the deadline (${never} tries over ${t} ms)`);
});

test("each step of the detached check is retried while it fails, and every try gets at least its own minimum bound (#345)", { skip }, async () => {
	const fake = (answers) => {
		const calls = [];
		let t = 0;
		const run = async (_spawn, args, bound) => {
			calls.push([args[0], bound]);
			t += 100;
			const queue = answers[args[0]];
			return queue.length > 1 ? queue.shift() : queue[0];
		};
		return { calls, run, now: () => t, delay: async (ms) => (t += ms) };
	};
	const fs = () => cidFs({ "/host/jobs/j1.cid": CID });
	// stop and rm each refused twice, then answered: three tries of each, not one.
	const flaky = fake({ ps: [psOf("running")], stop: [{ code: 1, stdout: "" }, { code: 1, stdout: "" }, { code: 0, stdout: "" }], rm: [{ code: 1, stdout: "" }, { code: 1, stdout: "" }, { code: 0, stdout: "" }] });
	let cuts = 0;
	assert.equal(await mod.stopDetached({ spawnFn: null, cidFile: "/host/jobs/j1.cid", fs: fs(), ...flaky, onCut: () => { cuts++; } }), true);
	assert.equal(cuts, 1, "it still ran, and this stopped it");
	assert.deepEqual(flaky.calls.map(([step]) => step), ["ps", "stop", "stop", "stop", "rm", "rm", "rm"]);
	const created = fake({ ps: [psOf("created")], rm: [{ code: 1, stdout: "" }, { code: 0, stdout: "" }] });
	assert.equal(await mod.stopDetached({ spawnFn: null, cidFile: "/host/jobs/j1.cid", fs: fs(), ...created }), false);
	assert.deepEqual(created.calls.map(([step]) => step), ["ps", "rm", "rm"], "a created container's removal is retried too");
	// A service that never answers: every try is bounded by what is left, but never below the minimum, and nothing runs
	// past the deadline except one last stop and one last rm.
	const down = fake({ ps: [{ code: null, stdout: "" }], stop: [{ code: null, stdout: "" }], rm: [{ code: null, stdout: "" }] });
	assert.equal(await mod.stopDetached({ spawnFn: null, cidFile: "/host/jobs/j1.cid", fs: fs(), ...down, timeoutMs: 2_000, minStepMs: 1_000, retryMs: 500, onCut: () => { cuts++; } }), true);
	const deaf = fake({ ps: [psOf("running")], stop: [{ code: 1, stdout: "" }], rm: [{ code: 0, stdout: "" }] });
	await mod.stopDetached({ spawnFn: null, cidFile: "/host/jobs/j1.cid", fs: fs(), ...deaf, onCut: () => { cuts++; } });
	const ended = fake({ ps: [psOf("exited")], stop: [{ code: 0, stdout: "" }], rm: [{ code: 0, stdout: "" }] });
	await mod.stopDetached({ spawnFn: null, cidFile: "/host/jobs/j1.cid", fs: fs(), ...ended, onCut: () => { cuts++; } });
	assert.equal(cuts, 1, "one that nobody could stop, or that had ended, was not cut short by this");
	assert.ok(down.calls.every(([, bound]) => bound >= 1_000 && bound <= 2_000), JSON.stringify(down.calls));
	assert.equal(down.calls[0][1], 2_000, "the first try gets the whole window, not the minimum");
	assert.equal(down.calls[1][1], 1_400, "a later try gets only what is left of the window (2000 - 100 run - 500 pause)");
	assert.deepEqual(down.calls.slice(-2).map(([step]) => step), ["stop", "rm"], "once past the deadline, one stop and one rm");
	assert.deepEqual([mod.DETACHED_CHECK_TIMEOUT_MS, mod.DETACHED_MIN_STEP_MS], [10_000, 5_000]);
});

// --- issue #354: the runtime binary seam ------------------------------------------------------------------------------

/** Records EVERY spawn's binary and argv; a `run` exits `runCode` after writing `CID` to its cidfile, the rest answer 0. */
function binRecorder({ runCode, fs, psState = "running" }) {
	const calls = [];
	const spawnFn = (cmd, args) => {
		calls.push({ cmd, args });
		const child = new EventEmitter();
		child.stdout = new EventEmitter();
		child.stderr = new EventEmitter();
		child.kill = () => {};
		queueMicrotask(() => {
			if (args[0] === "run") {
				const cidFile = args.find((a) => a.startsWith("--cidfile="))?.slice("--cidfile=".length);
				if (cidFile) fs.files[cidFile] = CID;
				child.emit("close", runCode);
				return;
			}
			if (args[0] === "ps") child.stdout.emit("data", `${CID} ${psState}\n`);
			// The detach gate's runtime read at the teardown (issue #452, gate round 3): 5.8.1 or Docker Engine, no keeper.
			if (args[0] === "info") child.stdout?.emit?.("data", JSON.stringify(cmd === "podman" ? { host: { security: { rootless: true } }, version: { Version: "5.8.1" } } : { ServerVersion: "27.4.0", OperatingSystem: "Ubuntu", SecurityOptions: [] }));
			child.emit("close", 0);
		});
		return child;
	};
	return { spawnFn, calls };
}

test("bin names EVERY job-path spawn: the run, the job network both ways and the detached check, and buildArgs builds the argv (#354)", { skip }, async () => {
	const { buildPodmanRunArgs } = await import("../src/docker-run.mjs");
	const { CONTAINER_HOME } = await import("../src/container-spec.mjs");
	const drive = async (seam) => {
		const fs = cidFs();
		const rec = binRecorder({ runCode: 125, fs });
		const runContainer = mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, spawnFn: rec.spawnFn, fs, egress: true, neverStartedExits: [125], detachedCheck: instantCheck(), ...seam });
		const result = await runContainer({ job: JOB, prepared: PREPARED, name: "pi-job-j1", signal: new AbortController().signal, user: "1234:1234", home: CONTAINER_HOME });
		return { result, calls: rec.calls };
	};
	const podman = await drive({ bin: "podman", buildArgs: buildPodmanRunArgs });
	assert.equal(podman.result.detached, true, "the check ran to its end: ps listed it running, so it was stopped");
	assert.equal(podman.result.cutShort, true, "and by that cut short (#1422)");
	const verbs = podman.calls.map((c) => `${c.args[0]} ${c.args[1] ?? ""}`.trim());
	for (const verb of ["network create", "network connect", "ps -a", "stop", "rm -f", "network disconnect", "network rm"]) {
		assert.ok(verbs.some((v) => v.startsWith(verb)), `the ${verb} step ran, so its binary is pinned below`);
	}
	assert.deepEqual([...new Set(podman.calls.map((c) => c.cmd))], ["podman"], "no step fell back to docker");
	const run = podman.calls.find((c) => c.args[0] === "run").args;
	assert.equal(run[run.indexOf("--user=1234:1234") + 1], "--userns=keep-id", "the injected builder made the argv");
	// The defaults are the local venue's, unchanged.
	const local = await drive({});
	assert.deepEqual([...new Set(local.calls.map((c) => c.cmd))], ["docker"]);
	assert.ok(!local.calls.find((c) => c.args[0] === "run").args.some((a) => a.startsWith("--userns")));
});

test("stopDetached hands bin to its step runner, and defaults to docker (#354)", { skip }, async () => {
	const seen = [];
	const run = async (_spawn, args, _bound, bin) => {
		seen.push(bin);
		return args[0] === "ps" ? psOf("running") : { code: 0, stdout: "" };
	};
	const check = { ...instantCheck(), run };
	assert.equal(await mod.stopDetached({ spawnFn: null, cidFile: "/c", fs: cidFs({ "/c": CID }), bin: "podman", ...check }), true);
	assert.deepEqual(seen, ["podman", "podman", "podman"]);
	seen.length = 0;
	await mod.stopDetached({ spawnFn: null, cidFile: "/c", fs: cidFs({ "/c": CID }), ...check });
	assert.deepEqual(seen, ["docker", "docker", "docker"]);
});

// --- issue #1021: how long the runtime took to create the job's container ----------------------------------------------

/** The cidfile fs above, with `statSync` answering each file's length and the mtime the test gave it (else the spawn's). */
function statFs(files = {}, mtimes = {}) {
	const fs = cidFs(files);
	fs.stats = 0;
	fs.statSync = (p) => {
		fs.stats++;
		if (files[p] === undefined) throw Object.assign(new Error(`ENOENT: ${p}`), { code: "ENOENT" });
		return { size: String(files[p]).length, mtimeMs: mtimes[p] };
	};
	return fs;
}
/** Interval timers the test fires by hand, recording what was set and cleared. */
function handTimers() {
	const t = { set: 0, cleared: 0, fns: [] };
	t.setInterval = (fn) => (t.set++, t.fns.push(fn), { unref() {} });
	t.clearInterval = () => t.cleared++;
	t.tick = () => t.fns.forEach((fn) => fn());
	return t;
}

test("watchCreated times the create off the cidfile's own mtime, once, and waits out docker's empty file (#1021)", { skip }, async () => {
	const files = {};
	const mtimes = {};
	const fs = statFs(files, mtimes);
	const timers = handTimers();
	const seen = [];
	const stop = mod.watchCreated({ cidFile: "/host/jobs/j1.cid", fs, onCreated: (ms) => seen.push(ms), now: () => 10_000, pollMs: 250, timers });
	timers.tick();
	assert.deepEqual(seen, [], "no file yet: the create has not returned");
	files["/host/jobs/j1.cid"] = "";
	mtimes["/host/jobs/j1.cid"] = 10_040;
	timers.tick();
	assert.deepEqual(seen, [], "docker opens the file empty before its create call: not yet");
	files["/host/jobs/j1.cid"] = CID;
	mtimes["/host/jobs/j1.cid"] = 94_812.6;
	timers.tick();
	assert.deepEqual(seen, [84_813], "the file's mtime less the spawn, whenever the poll happened to look");
	assert.equal(timers.cleared, 1, "the poll ends once it is seen");
	timers.tick();
	stop();
	assert.deepEqual(seen, [84_813], "said once");
	// A coarse mtime that lands before the spawn reads 0, never negative.
	const early = [];
	mod.watchCreated({ cidFile: "/c", fs: statFs({ "/c": CID }, { "/c": 9_000 }), onCreated: (ms) => early.push(ms), now: () => 10_000, timers: handTimers() })();
	assert.deepEqual(early, [0]);
	// `stop()` looks once more, so a container shorter than one step is still timed; a host fs with no statSync times nothing.
	const late = [];
	const lateTimers = handTimers();
	mod.watchCreated({ cidFile: "/c", fs: statFs({ "/c": CID }, { "/c": 10_120 }), onCreated: (ms) => late.push(ms), now: () => 10_000, timers: lateTimers })();
	assert.deepEqual(late, [120]);
	assert.equal(lateTimers.cleared, 1);
	const bare = handTimers();
	mod.watchCreated({ cidFile: "/c", fs: cidFs({ "/c": CID }), onCreated: () => assert.fail("timed without statSync"), timers: bare })();
	assert.equal(bare.set, 0, "no poll at all");
});

test("a binding venue's run logs container_created { container, ms } from its cidfile (docker's as the run ends, Podman's while it runs) and container_first_output { container, ms } at its first stdout chunk, nothing without a create, without stdout or without a cidfile (#1021)", { skip }, async () => {
	const { buildPodmanRunArgs } = await import("../src/docker-run.mjs");
	const { CONTAINER_HOME } = await import("../src/container-spec.mjs");
	// `out`: what the child writes while it runs, each `[channel, text, clock]` (the clock read when it is written).
	const drive = async ({ write, poll = false, removeBeforeClose = false, buildArgs, bin, clientEnv, out = [] }) => {
		let clock = 7_000;
		const mtimes = {};
		const fs = statFs({}, mtimes);
		const timers = handTimers();
		const logs = [];
		let child;
		const spawnFn = (_cmd, args) => {
			child = new EventEmitter();
			child.stdout = new EventEmitter();
			child.stderr = new EventEmitter();
			child.kill = () => {};
			const cidFile = args.find((a) => a.startsWith("--cidfile="))?.slice("--cidfile=".length);
			queueMicrotask(() => {
				if (write && cidFile) {
					fs.files[cidFile] = CID;
					mtimes[cidFile] = 7_420;
				}
				// The poll looks while the container runs, then (Podman) `--rm` takes the file before the CLI exits.
				if (poll) timers.tick();
				for (const [channel, text, at] of out) {
					clock = at;
					child[channel].emit("data", Buffer.from(text));
				}
				if (removeBeforeClose && cidFile) delete fs.files[cidFile];
				child.emit("close", 0);
			});
			return child;
		};
		const runContainer = mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, spawnFn, fs, log: (event, fields) => logs.push({ event, fields }), createdCheck: { now: () => clock, timers }, ...(buildArgs ? { buildArgs } : {}), ...(bin ? { bin } : {}), ...(clientEnv !== undefined ? { clientEnv } : {}) });
		const result = await runContainer({ job: JOB, prepared: PREPARED, name: "pi-job-j1", signal: new AbortController().signal, ...(bin === "podman" ? { user: "1234:1234", home: CONTAINER_HOME } : {}) });
		return { result, created: logs.filter((l) => l.event === "container_created"), first: logs.filter((l) => l.event === "container_first_output"), fs, timers };
	};
	// The CLI's own message on stderr is not the container's output; the runner's first stdout line is, said once.
	const runner = `\n${JSON.stringify({ event: "activity_watch", jobId: "j1" })}\n`;
	const docker = await drive({ write: true, out: [["stderr", "WARNING: Your kernel does not support swap limit capabilities\n", 7_300], ["stdout", runner, 9_250.4], ["stdout", "more\n", 60_000]] });
	assert.equal(docker.result.code, 0);
	assert.deepEqual(docker.created, [{ event: "container_created", fields: { container: "pi-job-j1", ms: 420 } }], "no poll step fired: the last look as the run ended found it, before the cidfile was removed");
	assert.equal(docker.timers.cleared >= 1, true, "the poll ended");
	assert.deepEqual(docker.first, [{ event: "container_first_output", fields: { container: "pi-job-j1", ms: 2_250 } }], "from the same instant before the spawn to the first stdout chunk, once");
	const podman = await drive({ write: true, poll: true, removeBeforeClose: true, bin: "podman", buildArgs: buildPodmanRunArgs, out: [["stdout", runner, 8_000]] });
	assert.deepEqual(podman.created, [{ event: "container_created", fields: { container: "pi-job-j1", ms: 420 } }], "seen by the poll before --rm took the file");
	assert.deepEqual(podman.first, [{ event: "container_first_output", fields: { container: "pi-job-j1", ms: 1_000 } }]);
	const quiet = await drive({ write: true });
	assert.equal(quiet.created.length, 1);
	assert.deepEqual(quiet.first, [], "a container that wrote no stdout says no first output");
	const none = await drive({ write: false, poll: true, out: [["stderr", "docker: Error response from daemon: Conflict.\n", 7_100]] });
	assert.deepEqual(none.created, [], "no ID written (a name conflict, a create refused): nothing said");
	assert.deepEqual(none.first, [], "the CLI's own error on stderr is no output of the container's");
	// An argv with no cidfile (an exec into a sandbox made at create) is never polled at all. Such a venue passes no
	// client env, as openshell does (issue #1114): its argv carries no `-e`.
	const exec = await drive({ write: true, poll: true, buildArgs: () => ["exec", "box", "true"], clientEnv: null, out: [["stdout", runner, 9_000]] });
	assert.deepEqual(exec.created, []);
	assert.deepEqual(exec.first, [], "an exec into a box made at create starts no container: neither number");
	assert.equal(exec.timers.set, 0);
	assert.equal(exec.fs.stats, 0);
});

// Issue #437: the runner's exit-2 label, through the REAL sink with raw logs off (PI_CAPTURE_JOB_LOGS unset,
// the default). The tail is accumulated whether or not the .log is written, so the label must survive the
// opt-in switch being off; a fake sink here would prove only that the fake returns what it was told.
test("exitReason reaches the result through a disabled real sink, and only off an exit line that itself says code 2", { skip }, async () => {
	const { makeLogSink } = await import("../src/run-history.mjs");
	const opened = [];
	const fs = { mkdirSync() {}, createWriteStream: (path) => (opened.push(path), null) };
	const line = (fields) => `\n${JSON.stringify({ event: "exit", jobId: "j1", ...fields })}\n`;
	for (const [exitCode, chunk, want] of [
		[2, line({ code: 2, reason: "provider-auth-refused", message: "401 invalid x-api-key" }), "provider-auth-refused"],
		// The runner said 1 in its own words while the container exited 2: the label does not follow a mismatched line.
		[2, line({ code: 1, reason: "provider-auth-refused" }), null],
		[2, line({ code: 2, reason: "turn_budget" }), null],
		[1, "no exit line at all\n", null],
	]) {
		const runContainer = mod.makeRunContainer({
			image: "pi-job:x",
			hostEnv: HOST,
			onOutput: () => {},
			openJobLog: makeLogSink({ logsDir: "/logs", enabled: false, fs }),
			spawnFn: fakeSpawnWithData({}, { chunks: [Buffer.from(chunk)], exitCode }),
		});
		const result = await runContainer({ job: JOB, prepared: PREPARED, name: "j1", signal: new AbortController().signal });
		assert.equal(result.code, exitCode);
		assert.equal(result.exitReason, want, chunk);
	}
	assert.deepEqual(opened, [], "raw logs stayed off: no .log was ever opened");
});

// Issue #507: the cost guard's rule, through the same real disabled sink, and only when the line named one.
test("exitWhy reaches the result off a cost-cap exit line, and is absent from every other result", { skip }, async () => {
	const { makeLogSink } = await import("../src/run-history.mjs");
	const fs = { mkdirSync() {}, createWriteStream: () => null };
	const line = (fields) => `\n${JSON.stringify({ event: "exit", jobId: "j1", ...fields })}\n`;
	// Issue #985: the refusal's numbers beside it, the same way.
	const numbers = { spentMicros: 1, inflightMicros: 2, externalMicros: 3, boundMicros: 4 };
	for (const [chunk, want, wantNumbers] of [
		[line({ code: 2, reason: "cost-cap", why: "unboundable" }), "unboundable"],
		[line({ code: 2, reason: "cost-cap", why: "free text" }), undefined],
		[line({ code: 2, reason: "cost-cap" }), undefined],
		[line({ code: 2, reason: "cost-cap", why: "over-cap", costRefusal: numbers }), "over-cap", numbers],
		[line({ code: 2, reason: "cost-cap", costRefusal: numbers }), undefined],
	]) {
		const runContainer = mod.makeRunContainer({
			image: "pi-job:x",
			hostEnv: HOST,
			onOutput: () => {},
			openJobLog: makeLogSink({ logsDir: "/logs", enabled: false, fs }),
			spawnFn: fakeSpawnWithData({}, { chunks: [Buffer.from(chunk)], exitCode: 2 }),
		});
		const result = await runContainer({ job: JOB, prepared: PREPARED, name: "j1", signal: new AbortController().signal });
		assert.equal(result.exitReason, "cost-cap");
		assert.equal(result.exitWhy, want, chunk);
		assert.equal(Object.hasOwn(result, "exitWhy"), want !== undefined, chunk);
		assert.deepEqual(result.exitCostRefusal, wantNumbers, chunk);
		assert.equal(Object.hasOwn(result, "exitCostRefusal"), wantNumbers !== undefined, chunk);
	}
});

test("a job's teardown uses the runtime it was ADMITTED on, so a failed, erroring or slow `docker info` never leaks its network on Docker Engine (#452 gate round 4)", { skip }, async () => {
	// MEASURED (gate round 4, engine-teardown.txt): a fresh `docker info` at every teardown that exited 1, answered
	// ServerErrors, or took 15 s read as `runtime-unreadable`, asked for a keeper Docker never has, and left the network.
	const ENGINE = { podman: false, rootless: false, version: "27.4.0" };
	const INFO = {
		"exit 1": { code: 1, out: "" },
		ServerErrors: { code: 0, out: JSON.stringify({ ServerErrors: ["Cannot connect to the Docker daemon"] }) },
		slow: "hang",
	};
	const job = async ({ info, teardownRuntime }) => {
		const calls = [];
		const logs = [];
		const spawnFn = (cmd, args) => {
			calls.push(args.join(" "));
			const child = new EventEmitter();
			child.stdout = new EventEmitter();
			child.stderr = new EventEmitter();
			child.kill = () => {};
			queueMicrotask(() => {
				if (args[0] === "info") {
					if (info === "hang") return;
					child.stdout.emit("data", info.out);
					return child.emit("close", info.code);
				}
				if (args[0] === "inspect") return child.emit("close", 1);
				child.emit("close", 0);
			});
			return child;
		};
		const runContainer = mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, spawnFn, fs: cidFs(), egress: true, detachedCheck: instantCheck(), log: (e, f) => logs.push([e, f]), ...(teardownRuntime ? { teardownRuntime } : {}) });
		// `hostCpus` as a job's own facts read gives it (issue #596), so the only log line left is the teardown's.
		await runContainer({ job: { ...JOB, id: "j1" }, prepared: PREPARED, name: "pi-job-j1", signal: new AbortController().signal, user: null, home: null, hostCpus: 4 });
		return { calls, logs };
	};
	for (const [shape, info] of Object.entries(INFO)) {
		const asked = [];
		const admitted = await job({ info, teardownRuntime: (j) => (asked.push(j?.id), ENGINE) });
		assert.deepEqual(asked, ["j1"], `${shape}: asked for THIS job's admitted runtime`);
		assert.ok(admitted.calls.includes("network rm pi-job-j1-net"), `${shape}: the network is removed`);
		assert.ok(!admitted.calls.some((c) => c.startsWith("info")), `${shape}: and the daemon is not asked again`);
		assert.deepEqual(admitted.logs, []);
	}
	// No admitted answer (`undefined`): the teardown reads, as before, and a refusal is LOGGED with its token.
	const unread = await job({ info: INFO["exit 1"], teardownRuntime: () => undefined });
	assert.ok(unread.calls.some((c) => c.startsWith("info")), "it falls back to a read");
	assert.ok(!unread.calls.includes("network rm pi-job-j1-net"));
	assert.deepEqual(unread.logs, [["job_network_not_removed", { network: "pi-job-j1-net", reason: "runtime-unreadable" }]]);
});

test("issue #503: a keyless job with PI_EGRESS=0 dials its endpoint directly; the argv gains no --add-host and no network, only the env", { skip }, async () => {
	// With egress off the job is on the default network, and the endpoint's host is whatever the job's own resolver
	// says. The worker adds nothing for it: the only difference from a hosted job is the provider, the model and the
	// credential slot, which carries PI_DISPATCH_KEYLESS=keyless instead of a key.
	const snapshot = {
		endpoints: [{ id: "lan-ollama", host: "gpu.lan", port: 11434, slots: 1, keyless: true }],
		models: { providers: { "local-ollama": { api: "openai-completions", baseUrl: "http://gpu.lan:11434/v1", apiKey: "$PI_DISPATCH_KEYLESS", models: [{ id: "qwen" }] } } },
		set: [],
	};
	const hosted = {};
	const local = {};
	await mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, spawnFn: fakeSpawn(hosted) })({ job: JOB, prepared: PREPARED, name: "j1", signal: new AbortController().signal });
	await mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, spawnFn: fakeSpawn(local) })({ job: { ...JOB, provider: "local-ollama", model: "qwen" }, prepared: PREPARED, name: "j1", signal: new AbortController().signal, modelEndpoints: snapshot });
	assert.ok(local.args.includes("PI_DISPATCH_KEYLESS=keyless"));
	assert.ok(!local.args.some((a) => a.startsWith("ANTHROPIC_")), "the host's key does not ride along on a keyless job");
	assert.ok(!local.args.some((a) => /^--add-host|^--network|^--net=/.test(a)), "no --add-host and no network");
	// Issue #1114: the hosted job's key is a bare name, its value in the client's environment.
	const swap = { "PI_PROVIDER=local-ollama": "PI_PROVIDER=anthropic", "PI_MODEL=qwen": "PI_MODEL=m", "PI_DISPATCH_KEYLESS=keyless": "ANTHROPIC_API_KEY" };
	assert.deepEqual(local.args.map((a) => swap[a] ?? a), hosted.args, "otherwise the argv is the hosted job's, flag for flag");
});

test("the sink's exitLineCode reaches the result, so the settlement can compare it with the real exit code (#501, PR #542 round 3)", { skip }, async () => {
	const sink = { write() {}, close: async () => ({ turns: null, tokens: null, session: null, usage: null, context: null, exitReason: null, exitLineCode: 0 }) };
	const runContainer = mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, spawnFn: fakeSpawn({}, 137), openJobLog: () => sink });
	const result = await runContainer({ job: JOB, prepared: PREPARED, name: "j1", signal: new AbortController().signal });
	assert.equal(result.code, 137);
	assert.equal(result.exitLineCode, 0, "passed through as read, never adjusted");
});

// ---- issue #545: the exit line's key, handed over on stdin ----

/** A fake `docker` child with a writable stdin, recording what the worker writes to it and how it was spawned. */
function fakeSpawnStdin(recorder, exitCode = 0) {
	return (cmd, args, options) => {
		recorder.cmd = cmd;
		recorder.args = args;
		recorder.stdio = options?.stdio;
		recorder.stdin = "";
		const child = new EventEmitter();
		child.stdout = new EventEmitter();
		child.stderr = new EventEmitter();
		child.stdin = new EventEmitter();
		child.stdin.end = (data) => {
			recorder.stdin += data ?? "";
			recorder.ended = true;
		};
		queueMicrotask(() => child.emit("close", exitCode));
		return child;
	};
}

const MINTED = "c3".repeat(32);

test("exitAuth: a key minted per run goes to stdin with -i and PI_EXIT_AUTH=stdin, never into the argv, and to the sink", { skip }, async () => {
	const rec = {};
	const opened = [];
	const runContainer = mod.makeRunContainer({
		image: "pi-job:x",
		hostEnv: HOST,
		spawnFn: fakeSpawnStdin(rec),
		mintExitKey: () => MINTED,
		openJobLog: (name, opts) => (opened.push([name, opts]), { write() {}, close: async () => ({ turns: 3, tokens: { total: 5 }, session: null, usage: null, context: null, exitReason: null, exitLineCode: 0, exitAuth: "verified" }) }),
	});
	const result = await runContainer({ job: JOB, prepared: PREPARED, name: "j1", signal: new AbortController().signal, exitAuth: true });
	assert.deepEqual(rec.stdio, ["pipe", "pipe", "pipe"]);
	assert.equal(rec.stdin, `${MINTED}\n`, "the key, then EOF");
	assert.equal(rec.ended, true);
	assert.ok(rec.args.includes("-i"), "-i, so the container's stdin is that pipe");
	assert.ok(rec.args.includes("PI_EXIT_AUTH=stdin"));
	assert.equal(rec.args.some((a) => a.includes(MINTED)), false, "the key is in no argv token (a host ps would show it) and in no env value");
	assert.deepEqual(opened, [["j1", { exitKey: MINTED }]]);
	assert.equal(result.exitAuth, "verified");
	assert.equal(result.tokens.total, 5);
});

test("issue #1850: what a stopped run waited on reaches the caller off a signed line, through the real sink, also where the worker stopped it", { skip }, async () => {
	const { makeLogSink } = await import("../src/run-history.mjs");
	const hung = { tools: ["bash"], openS: 1200, programs: [["cat", "fifo"]] };
	const ran = async ({ key = MINTED, stop = false } = {}) => {
		const body = JSON.stringify({ event: "exit", jobId: "j1", code: 2, reason: "idle", hung }), ac = new AbortController();
		const line = `${body.slice(0, -1)},"auth":"${createHmac("sha256", key).update(body).digest("hex")}"}\n`;
		const spawnFn = () => {
			const child = new EventEmitter();
			Object.assign(child, { stdout: new EventEmitter(), stderr: new EventEmitter(), stdin: Object.assign(new EventEmitter(), { end() {} }) });
			setImmediate(() => {
				child.stdout.emit("data", Buffer.from(line));
				if (stop) ac.abort("idle");
				child.emit("close", stop ? 143 : 2);
			});
			return child;
		};
		const run = mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, spawnFn, mintExitKey: () => MINTED, openJobLog: makeLogSink({ logsDir: "/nonexistent", enabled: false, fs: { mkdirSync() {} } }), stopContainer: async () => {} });
		return run({ job: JOB, prepared: PREPARED, name: "j1", signal: ac.signal, exitAuth: true });
	};
	const own = await ran();
	assert.deepEqual([own.exitReason, own.aborted, own.hung], ["idle", false, hung]);
	const stopped = await ran({ stop: true });
	assert.deepEqual([stopped.aborted, stopped.hung], [true, hung]);
	assert.equal("hung" in (await ran({ key: "d4".repeat(32) })), false, "a line this run's key did not sign");
});

test("exitAuth: a sink that verified nothing (or predates the field) nulls every exit field: tokens unknown, settlement at the floor", { skip }, async () => {
	// Issue #985: a cost refusal's rule and numbers on such a line are a tool's too.
	const refused = { exitWhy: "over-cap", exitCostRefusal: { spentMicros: 1, inflightMicros: 2, externalMicros: 3, boundMicros: 4 } };
	for (const closed of [{ turns: 3, tokens: { total: 0 }, exitLineCode: 0, exitAuth: "unverified", ...refused }, { turns: 3, tokens: { total: 0 }, exitLineCode: 0, ...refused }]) {
		const runContainer = mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, spawnFn: fakeSpawnStdin({}), mintExitKey: () => MINTED, openJobLog: () => ({ write() {}, close: async () => closed }) });
		const result = await runContainer({ job: JOB, prepared: PREPARED, name: "j1", signal: new AbortController().signal, exitAuth: true });
		assert.deepEqual(result, { code: 0, aborted: false, turns: null, tokens: null, session: null, usage: null, context: null, exitReason: null, exitLineCode: null, exitAuth: "unverified", mainCredentialSource: { source: "host-env" }, credentials: HANDED }, JSON.stringify(closed));
	}
});

test("issue #1106: the provider's message reaches the result off the signed line only, every secret the attempt held taken out and cut to the record's bound", { skip }, async () => {
	const { makeLogSink, PROVIDER_MESSAGE_MAX_CHARS } = await import("../src/run-history.mjs");
	const { createExitWriter } = await import("../../image/runner/src/exit-line.mjs");
	const providerKey = `sk-or-v1-${"5".repeat(40)}`;
	const job = { kind: "local", provider: "openrouter", model: "deepseek/deepseek-v4.1-flash-1017", maxTurns: 5 };
	const fs = { mkdirSync() {}, createWriteStream: () => null };
	// The runner's own writer signs the line with the minted key, as in the container; the worker's real sink reads it.
	const run = async (fields, { exitAuth = true } = {}) => {
		let line = "";
		createExitWriter({ key: exitAuth ? MINTED : null, jobId: "j1", write: (text) => (line += text), exit() {} }).writeExit(fields);
		const spawnFn = () => {
			const child = new EventEmitter();
			child.stdout = new EventEmitter();
			child.stderr = new EventEmitter();
			child.stdin = new EventEmitter();
			child.stdin.end = () => {};
			queueMicrotask(() => {
				child.stdout.emit("data", Buffer.from(line));
				child.emit("close", fields.code);
			});
			return child;
		};
		const runContainer = mod.makeRunContainer({ image: "pi-job:x", hostEnv: { OPENROUTER_API_KEY: providerKey }, spawnFn, mintExitKey: () => MINTED, onOutput: () => {}, openJobLog: makeLogSink({ logsDir: "/logs", enabled: false, fs }) });
		return runContainer({ job, prepared: PREPARED, name: "j1", signal: new AbortController().signal, exitAuth });
	};
	const refused = await run({ code: 2, reason: "provider-auth-refused", message: `401: {"message":"Invalid key ${providerKey}","detail":"${"d".repeat(900)}"}` });
	assert.equal(refused.exitAuth, "verified");
	assert.equal(refused.providerMessage.includes(providerKey), false, "the job's own provider key never reaches the record or the log");
	assert.ok(refused.providerMessage.startsWith('401: {"message":"Invalid key [redacted]","detail":"ddd'), refused.providerMessage.slice(0, 80));
	assert.ok(refused.providerMessage.length <= PROVIDER_MESSAGE_MAX_CHARS, `${refused.providerMessage.length}`);
	assert.match(refused.providerMessage, /\.\.\. \[truncated \d+ chars\]$/);
	const budget = '403: {"message":"Workspace monthly budget of $50.00 exceeded. Contact your org admin.","code":403}';
	const quota = await run({ code: 1, reason: "error", message: budget, providerFailure: { kind: "quota-exhausted" }, toolsStarted: false, replaySafe: true });
	assert.equal(quota.providerMessage, budget);
	assert.deepEqual(quota.providerFailure, { kind: "quota-exhausted" });
	// Issue #1606: what was refused for certain, one closed word, on the two exits it belongs to and off a signed line only.
	assert.equal((await run({ code: 1, reason: "error", providerRefusal: "balance-exhausted" })).providerRefusal, "balance-exhausted");
	assert.equal((await run({ code: 2, reason: "provider-auth-refused", providerRefusal: "key-refused" })).providerRefusal, "key-refused");
	for (const [fields, options] of [[{ code: 1, reason: "error", providerRefusal: "balance-exhausted" }, { exitAuth: false }], [{ code: 1, reason: "error", providerRefusal: "anything" }], [{ code: 2, reason: "cost-cap", providerRefusal: "key-refused" }], [{ code: 0, reason: "stop", providerRefusal: "key-refused" }]]) assert.equal("providerRefusal" in (await run(fields, options)), false, JSON.stringify(fields));
	assert.equal((await run({ code: 1, reason: "error", refusedCalls: 3 })).refusedCalls, 3);
	assert.equal((await run({ code: 2, reason: "provider-auth-refused", refusedCalls: 0 })).refusedCalls, 0);
	for (const [fields, options] of [[{ code: 1, reason: "error", refusedCalls: 3 }, { exitAuth: false }], [{ code: 1, reason: "error", refusedCalls: "3" }], [{ code: 1, reason: "error", refusedCalls: -1 }], [{ code: 2, reason: "cost-cap", refusedCalls: 3 }], [{ code: 1, reason: "error" }]]) assert.equal("refusedCalls" in (await run(fields, options)), false, JSON.stringify(fields));
	// No key issued: the tail is the job's own to write, so it says nothing. A completed run has nothing to say.
	assert.equal("providerMessage" in (await run({ code: 1, reason: "error", message: budget }, { exitAuth: false })), false);
	assert.equal("providerMessage" in (await run({ code: 0, reason: "stop" })), false);
});

test("issue #1106: a message the runner cut partway through a held secret's JSON spelling reaches the result without that secret's start", { skip }, async () => {
	const { makeLogSink } = await import("../src/run-history.mjs");
	const { createExitWriter } = await import("../../image/runner/src/exit-line.mjs");
	const { capExitMessage } = await import("../../image/runner/src/outcome.mjs");
	// A held value with a quote, so a provider's JSON body holds it escaped: the spelling the cut lands in.
	const providerKey = 'opaque"provider/credential+0123456789';
	const json = JSON.stringify(providerKey).slice(1, -1);
	// Control characters cost six each against the runner's 1700, so it keeps 26 characters of that spelling, then its
	// marker: fewer than 500 code points in all, so the cut end reaches the record whole.
	const outcome = { code: 1, reason: "error", message: `${"\u0001".repeat(278)}k: ${json}"} and more text after it` };
	const capped = capExitMessage(outcome);
	assert.ok(capped.message.endsWith('k: opaque\\"provider/credential... [truncated 36 chars]'), "the premise: the runner cut inside the spelling");
	assert.ok(Array.from(capped.message).length < 500);
	let line = "";
	createExitWriter({ key: MINTED, jobId: "j1", write: (text) => (line += text), exit() {} }).writeExit({ ...capped, toolsStarted: false, replaySafe: true });
	const spawnFn = () => {
		const child = new EventEmitter();
		child.stdout = new EventEmitter();
		child.stderr = new EventEmitter();
		child.stdin = new EventEmitter();
		child.stdin.end = () => {};
		queueMicrotask(() => {
			child.stdout.emit("data", Buffer.from(line));
			child.emit("close", 1);
		});
		return child;
	};
	const fs = { mkdirSync() {}, createWriteStream: () => null };
	const job = { kind: "local", provider: "openrouter", model: "deepseek/deepseek-v4.1-flash-1017", maxTurns: 5 };
	const runContainer = mod.makeRunContainer({ image: "pi-job:x", hostEnv: { OPENROUTER_API_KEY: providerKey }, spawnFn, mintExitKey: () => MINTED, onOutput: () => {}, openJobLog: makeLogSink({ logsDir: "/logs", enabled: false, fs }) });
	const result = await runContainer({ job, prepared: PREPARED, name: "j1", signal: new AbortController().signal, exitAuth: true });
	assert.equal(result.exitAuth, "verified");
	assert.ok(result.providerMessage.endsWith("k: [redacted]... [truncated 36 chars]"), JSON.stringify(result.providerMessage.slice(-60)));
	assert.equal(result.providerMessage.includes("opaque"), false, "no start of the held value, in any spelling");
});

test("exitAuth off (an image that does not declare it): stdin ignored, no -i, no PI_EXIT_AUTH, no key minted, result unchanged", { skip }, async () => {
	const rec = {};
	let minted = 0;
	const opened = [];
	const runContainer = mod.makeRunContainer({
		image: "pi-job:x",
		hostEnv: HOST,
		spawnFn: fakeSpawnStdin(rec, 1),
		mintExitKey: () => (minted++, MINTED),
		openJobLog: (name, opts) => (opened.push(opts), { write() {}, close: async () => ({ turns: null, tokens: null, session: null, usage: null, context: null, exitReason: null }) }),
	});
	const result = await runContainer({ job: JOB, prepared: PREPARED, name: "j1", signal: new AbortController().signal });
	assert.deepEqual(rec.stdio, ["ignore", "pipe", "pipe"]);
	assert.equal(rec.stdin, "");
	assert.equal(rec.args.includes("-i"), false);
	assert.equal(rec.args.some((a) => a.startsWith("PI_EXIT_AUTH=")), false);
	assert.equal(minted, 0);
	assert.deepEqual(opened, [{ exitKey: null }]);
	assert.deepEqual(result, { code: 1, aborted: false, turns: null, tokens: null, session: null, usage: null, context: null, exitReason: null, exitLineCode: null, mainCredentialSource: { source: "host-env" }, credentials: HANDED });
});

test("exitAuth: the default key is 32 random bytes of hex, fresh per run", { skip }, async () => {
	const keys = [];
	const runContainer = mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, spawnFn: fakeSpawnStdin({}), openJobLog: (name, opts) => (keys.push(opts.exitKey), { write() {}, close: async () => ({}) }) });
	for (let i = 0; i < 2; i++) await runContainer({ job: JOB, prepared: PREPARED, name: "j1", signal: new AbortController().signal, exitAuth: true });
	assert.match(keys[0], /^[0-9a-f]{64}$/);
	assert.notEqual(keys[0], keys[1]);
});

test("exitAuth on a podman venue: the same key, -i on the podman argv", { skip }, async () => {
	const { buildPodmanRunArgs } = await import("../src/docker-run.mjs");
	const rec = {};
	const runContainer = mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, spawnFn: fakeSpawnStdin(rec), bin: "podman", buildArgs: buildPodmanRunArgs, mintExitKey: () => MINTED });
	await runContainer({ job: JOB, prepared: PREPARED, name: "j1", signal: new AbortController().signal, exitAuth: true, user: "1000:1000", home: "/home/pi" });
	assert.equal(rec.cmd, "podman");
	assert.ok(rec.args.includes("-i"));
	assert.ok(rec.args.includes("--userns=keep-id"));
	assert.equal(rec.stdin, `${MINTED}\n`);
});

// ---- issue #596: what the container used, and the supervisor's out-of-memory report ----

const USED = { memPeak: 123, swapPeak: 0, oomKills: 1, memSomeUsec: 0, memFullUsec: 0, cpuUsec: 9, throttledUsec: 0, throttled: 0, pidsPeak: 5, pidsRefused: 0 };

test("resources and the OOM report reach the result from a verified sink, and nothing reaches it from an unverified one", { skip }, async () => {
	const verified = { turns: null, tokens: null, session: null, usage: null, context: null, exitReason: null, exitLineCode: 137, resources: USED, exitOomKilled: true, exitAuth: "verified" };
	const runContainer = mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, spawnFn: fakeSpawnStdin({}, 137), mintExitKey: () => MINTED, openJobLog: () => ({ write() {}, close: async () => verified }) });
	const result = await runContainer({ job: JOB, prepared: PREPARED, name: "j1", signal: new AbortController().signal, exitAuth: true });
	assert.deepEqual(result.resources, USED);
	assert.equal(result.exitOomKilled, true);
	assert.equal(result.memoryLimit, 4 * 1024 ** 3, "the --memory=4g this container got, read off its own argv, beside the report");
	assert.equal(result.code, 137);
	for (const closed of [{ ...verified, exitAuth: "unverified" }, { ...verified, exitAuth: undefined }]) {
		const rc = mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, spawnFn: fakeSpawnStdin({}, 137), mintExitKey: () => MINTED, openJobLog: () => ({ write() {}, close: async () => closed }) });
		const r = await rc({ job: JOB, prepared: PREPARED, name: "j1", signal: new AbortController().signal, exitAuth: true });
		assert.equal(Object.hasOwn(r, "resources"), false, "an unverified line's block is a tool's");
		assert.equal(Object.hasOwn(r, "exitOomKilled"), false, "and so is its OOM report");
		assert.equal(Object.hasOwn(r, "memoryLimit"), false, "and the limit rides only beside a report");
	}
});

test("resources reach the result off a real disabled sink, and an exit line without them leaves the result unchanged", { skip }, async () => {
	const { makeLogSink } = await import("../src/run-history.mjs");
	const fs = { mkdirSync() {}, createWriteStream: () => null };
	const line = (fields) => `\n${JSON.stringify({ event: "exit", jobId: "j1", code: 0, ...fields })}\n`;
	for (const [chunk, want] of [[line({ resources: USED }), USED], [line({}), undefined]]) {
		const runContainer = mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, onOutput: () => {}, openJobLog: makeLogSink({ logsDir: "/logs", enabled: false, fs }), spawnFn: fakeSpawnWithData({}, { chunks: [Buffer.from(chunk)], exitCode: 0 }) });
		const result = await runContainer({ job: JOB, prepared: PREPARED, name: "j1", signal: new AbortController().signal });
		assert.deepEqual(result.resources, want, chunk);
		assert.equal(Object.hasOwn(result, "resources"), want !== undefined);
	}
});

test("issue #596: the size handed to runContainer is the size on the argv, never one off job.data, and the OOM limit is read off it", { skip }, async () => {
	const rec = {};
	const logs = [];
	// The supervisor's verified OOM report, the one result `memoryLimit` rides beside.
	const verified = { turns: null, tokens: null, session: null, usage: null, context: null, exitReason: null, exitLineCode: 137, resources: USED, exitOomKilled: true, exitAuth: "verified" };
	const runContainer = mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, spawnFn: fakeSpawnStdin(rec, 137), mintExitKey: () => MINTED, openJobLog: () => ({ write() {}, close: async () => verified }), log: (e, f) => logs.push([e, f]) });
	const job = { ...JOB, size: { memMiB: 65536, cpuCenti: 3200, source: "project" }, memory: "64g", cpus: 32 };
	const result = await runContainer({ job, prepared: PREPARED, name: "j1", signal: new AbortController().signal, exitAuth: true, size: { memMiB: 1536, cpuCenti: 50, source: "project" }, hostCpus: 14 });
	const sized = rec.args.filter((a) => /^--(?:memory|memory-swap|cpus|cpu-shares|shm-size)=/.test(a));
	assert.deepEqual(sized, ["--memory=1536m", "--memory-swap=1536m", "--cpus=13", "--cpu-shares=512", "--shm-size=768m"]);
	assert.ok(rec.args.includes("PI_CODEMODE_MAX_WORKERS=3"), "codemode follows the resolved size, not job.data or the host default (#693)");
	// Issue #865: the job's size on the argv beside its flags, from the same size: never job.data's 32 CPUs or 64g, and
	// 0.5 CPUs read as 1, while its --cpus is the host's 13.
	assert.ok(rec.args.includes("PI_JOB_SIZE_CPUS=1") && rec.args.includes("PI_JOB_SIZE_MEMORY_MIB=1536"), "the size the container was given");
	assert.equal(result.memoryLimit, 1536 * 1024 ** 2, "the 90% OOM rule compares with the size this container really got");
	assert.deepEqual(logs, [], "a CPU count was known, so nothing to say");
	// No size: the built-in 4g and 2. No CPU count: no --cpus, said once per job.
	await runContainer({ job: JOB, prepared: PREPARED, name: "j2", signal: new AbortController().signal });
	assert.deepEqual(rec.args.filter((a) => /^--(?:memory|memory-swap|cpus|cpu-shares|shm-size)=/.test(a)), ["--memory=4g", "--memory-swap=4g", "--cpu-shares=2048", "--shm-size=1g"]);
	assert.ok(rec.args.includes("PI_CODEMODE_MAX_WORKERS=8"), "the built-in 4g size derives eight workers (#693)");
	assert.ok(rec.args.includes("PI_JOB_SIZE_CPUS=2") && rec.args.includes("PI_JOB_SIZE_MEMORY_MIB=4096"), "the built-in size, as the job reads it (#865)");
	assert.deepEqual(logs, [["cpu_ceiling_unknown", { container: "j2" }]]);
});

/** A `docker run` that writes `stderr` and exits `code`; every other command answers 0 with nothing. */
function stderrDocker(recorder, { code, stderr = "" }) {
	return (cmd, args, opts) => {
		if (args[0] === "run") {
			recorder.args = args;
			recorder.opts = opts;
		}
		const child = new EventEmitter();
		child.stdout = new EventEmitter();
		child.stderr = new EventEmitter();
		child.kill = () => {};
		queueMicrotask(() => {
			if (args[0] === "run") for (const chunk of [stderr].flat()) if (chunk !== "") child.stderr.emit("data", Buffer.from(chunk));
			child.emit("close", args[0] === "run" ? code : 0);
		});
		return child;
	};
}

test("issue #596: docker refusing a stale --cpus drops the cached facts and names both counts; nothing else does", { skip }, async () => {
	const REFUSAL = "docker: Error response from daemon: Range of CPUs is from 0.01 to 4.00, as there are only 4 CPUs available.\nSee 'docker run --help'.\n";
	const attempt = async ({ code, stderr, hostCpus }) => {
		const rec = {};
		const logs = [];
		let stale = 0;
		const controller = new AbortController();
		const runContainer = mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, onOutput: () => {}, spawnFn: stderrDocker(rec, { code, stderr }), fs: cidFs(), detachedCheck: instantCheck(), log: (e, f) => logs.push([e, f]), onCpuCeilingStale: () => stale++ });
		const result = await runContainer({ job: JOB, prepared: PREPARED, name: "pi-job-j1", signal: controller.signal, ...(hostCpus !== undefined ? { hostCpus } : {}) });
		return { result, logs: logs.filter(([e]) => e === "cpu_ceiling_stale"), stale, rec };
	};
	// Docker Desktop's VM went from 14 CPUs to 4: the ceiling 13 is out of the daemon's range.
	const refused = await attempt({ code: 125, stderr: REFUSAL, hostCpus: 14 });
	assert.ok(refused.rec.args.includes("--cpus=13"));
	assert.equal(refused.result.code, 125, "the attempt stays a never-started one, refunded and retried by the processor");
	assert.deepEqual(refused.logs, [["cpu_ceiling_stale", { container: "pi-job-j1", cpus: 13, hostCpus: 14, runtimeCpus: 4 }]]);
	assert.equal(refused.stale, 1, "the wiring is told, so the next pickup reads the daemon again");
	// The refusal split across two chunks is still read: the head is kept across chunks.
	const split = await attempt({ code: 125, stderr: [REFUSAL.slice(0, 40), REFUSAL.slice(40)], hostCpus: 14 });
	assert.deepEqual([split.logs.length, split.stale], [1, 1]);
	for (const [label, args] of [
		["another 125 (a name conflict)", { code: 125, stderr: "docker: Error response from daemon: Conflict. The container name is already in use.\n", hostCpus: 14 }],
		["the text on a run that started (exit 0)", { code: 0, stderr: REFUSAL, hostCpus: 14 }],
		["the text on a real job failure (exit 1)", { code: 1, stderr: REFUSAL, hostCpus: 14 }],
		["no CPU count, so no --cpus was ours", { code: 125, stderr: REFUSAL }],
	]) {
		const other = await attempt(args);
		assert.deepEqual([other.logs, other.stale], [[], 0], label);
	}
	// A throwing hook does not rewrite the attempt's answer.
	const rec = {};
	const runContainer = mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, onOutput: () => {}, spawnFn: stderrDocker(rec, { code: 125, stderr: REFUSAL }), fs: cidFs(), detachedCheck: instantCheck(), onCpuCeilingStale: () => {
		throw new Error("boom");
	} });
	assert.equal((await runContainer({ job: JOB, prepared: PREPARED, name: "pi-job-j1", signal: new AbortController().signal, hostCpus: 14 })).code, 125);
});

test("issue #596: a size flag the runtime said it drops is logged per job, and stays on the argv", { skip }, async () => {
	const rec = {};
	const logs = [];
	const runContainer = mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, onOutput: () => {}, spawnFn: fakeSpawnWithData(rec, { exitCode: 0 }), log: (e, f) => logs.push([e, f]) });
	await runContainer({ job: JOB, prepared: PREPARED, name: "pi-job-j1", signal: new AbortController().signal, hostCpus: 4, unenforced: ["--memory-swap", "--cpu-shares"] });
	assert.deepEqual(logs, [["size_bound_unenforced", { container: "pi-job-j1", flags: ["--memory-swap", "--cpu-shares"] }]]);
	assert.ok(rec.args.includes("--memory-swap=4g") && rec.args.includes("--cpu-shares=2048"), "the flags are still passed: the runtime decides, the log names it");
	logs.length = 0;
	await runContainer({ job: JOB, prepared: PREPARED, name: "pi-job-j2", signal: new AbortController().signal, hostCpus: 4 });
	assert.deepEqual(logs, [], "a runtime that enforces both says nothing");
});

// --- durable runs (issue #645): the checkpoint handle ----------------------------------------------------------------

const CKPT_AT = Date.parse("2026-10-17T10:00:00.000Z");
const piLine = (o) => `${JSON.stringify({ timestamp: "2026-10-17T10:00:00.000Z", ...o })}\n`;
const QUIET = piLine({ type: "message", message: { role: "assistant", content: [{ type: "text", text: "done" }], stopReason: "stop" } });

/** A job dir with its staged live file, as the preparer leaves it. */
function stagedJob() {
	const dir = tempDir("pi-rc-ckpt-");
	const jobDir = join(dir, "job-ab12cd");
	mkdirSync(join(jobDir, "session"), { recursive: true });
	mkdirSync(join(jobDir, "workspace"));
	const file = join(jobDir, "session", "current.jsonl");
	writeFileSync(file, "");
	return { jobDir, file, prepared: { workspace: join(jobDir, "workspace"), jobDir, live: { hostDir: join(jobDir, "session") } } };
}

/** A fake runtime: the `run` child runs `during()` and closes with what it returns (stays up on undefined); a `kill` or `rm` closes the run child 137. */
function ckptSpawn(calls, during) {
	let runChild = null;
	return (cmd, args) => {
		calls.push(args[0] === "run" ? "run" : `${args[0]} ${args.at(-1)}`);
		const child = new EventEmitter();
		child.stdout = new EventEmitter();
		child.stderr = new EventEmitter();
		child.kill = () => {};
		if (args[0] !== "run") {
			setImmediate(() => {
				child.emit("close", 0);
				runChild?.emit("close", 137);
				runChild = null;
			});
			return child;
		}
		runChild = child;
		setImmediate(async () => {
			const code = await during();
			if (code !== undefined && runChild) {
				runChild.emit("close", code);
				runChild = null;
			}
		});
		return child;
	};
}

const until = async (cond) => {
	for (let i = 0; i < 400 && !cond(); i++) await new Promise((r) => setTimeout(r, 5));
	assert.ok(cond(), "the condition came true");
};

/** The recording checkpointer world: a fake store, a fake client, the venue's verbs. */
function ckptWorld({ unpause = async () => ({ ok: true }) } = {}) {
	const order = [];
	const pointers = new Map();
	const checkpointer = {
		readManifest: async () => ({ absent: true }),
		snapshot: async (args) => (order.push(`snapshot:${args.kind}:${args.quiesced}`), { ok: true, seq: args.seq, manifest: { host: "h" } }),
	};
	const redis = { get: async () => null, set: async (k, v) => (order.push("pointer"), pointers.set(k, v), "OK"), del: async () => 1 };
	const runCheckpointer = makeRunCheckpointer({ checkpointer, redis, hostName: "h", now: () => CKPT_AT, limits: { minIntervalMs: 0, pauseMaxMs: 1_000 }, sleep: async () => {} });
	const verbs = { pause: async (n) => (order.push(`pause:${n}`), { ok: true }), unpause: async (n) => (order.push(`unpause:${n}`), unpause(n)) };
	const opener = makeLiveTranscriptOpener({ redis: null, transcripts: false, progress: false, pollMs: 5, now: () => CKPT_AT, checkpoint: (args) => runCheckpointer.open(args) });
	return { order, pointers, opener, verbs };
}

test("an armed job: the live checkpoint runs through the venue's verbs, and the result hands back exit, close and stats (#645)", { skip }, async () => {
	const { file, prepared } = stagedJob();
	const w = ckptWorld();
	const calls = [];
	const result = await mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, openLiveTranscript: w.opener, spawnFn: ckptSpawn(calls, async () => {
		appendFileSync(file, QUIET);
		await until(() => w.order.includes("pointer"));
		return 1;
	}) })({ job: JOB, prepared, name: "pi-job-r1", signal: new AbortController().signal, jobId: "r1", recover: true, checkpoint: { runId: "r1", attempt: 0, baseSha: "b".repeat(40) }, ...w.verbs });
	assert.deepEqual(w.order, ["pause:pi-job-r1", "snapshot:live:frozen", "unpause:pi-job-r1", "pointer"]);
	assert.equal(result.code, 1);
	assert.equal(result.checkpointStopped, undefined, "a healthy thaw stops nothing");
	assert.deepEqual(result.checkpoint.stats(), { written: 1, failed: 0, skipped: 0, lastSeq: 1 });
	assert.deepEqual(await result.checkpoint.exit(), { seq: 2 }, "the processor's exit checkpoint, after the container");
	assert.deepEqual(w.order.slice(4), ["snapshot:exit:dead", "pointer"], "no pause for a dead container");
	assert.deepEqual(await result.checkpoint.close(), { written: 2, failed: 0, skipped: 0, lastSeq: 2 });
	assert.deepEqual(calls, ["run"]);
});

test("an unpause that never takes: runContainer kills the container and the run resolves checkpointStopped (#645)", { skip }, async () => {
	const { file, prepared } = stagedJob();
	const w = ckptWorld({ unpause: async () => ({ ok: false, reason: "exit-1" }) });
	const calls = [];
	const logs = [];
	const result = await mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, openLiveTranscript: w.opener, log: (e) => logs.push(e), spawnFn: ckptSpawn(calls, async () => {
		appendFileSync(file, QUIET);
		return undefined; // the frozen container never exits on its own
	}) })({ job: JOB, prepared, name: "pi-job-r2", signal: new AbortController().signal, jobId: "r2", recover: true, checkpoint: { runId: "r2", attempt: 0, baseSha: "b".repeat(40) }, ...w.verbs });
	assert.deepEqual(calls, ["run", "kill pi-job-r2"]);
	assert.equal(result.code, 137);
	assert.equal(result.aborted, false, "not the worker's abort: an infrastructure exit");
	assert.equal(result.checkpointStopped, true);
	assert.ok(logs.includes("checkpoint_container_stopped"));
	assert.deepEqual(w.order, ["pause:pi-job-r2", "snapshot:live:frozen", "unpause:pi-job-r2", "unpause:pi-job-r2", "unpause:pi-job-r2", "pointer"], "the committed checkpoint kept its pointer for the recovery");
	assert.equal(result.checkpoint.stats().written, 1);
});

test("a recover job with both live switches off: the file is staged in its job dir and tailed for the checkpoints; not armed, no checkpoint args (#645)", { skip }, async () => {
	const dir = tempDir("pi-rc-stage-");
	const jobDir = join(dir, "job-q1w2e3");
	mkdirSync(join(jobDir, "workspace"), { recursive: true });
	const prepared = { workspace: join(jobDir, "workspace"), jobDir };
	const consumed = [];
	const opened = [];
	const handle = { consume: (parsed, _ts, end) => consumed.push([parsed.type, end]), reset() {}, stats: () => ({ written: 0, failed: 0, skipped: 0, lastSeq: null }), close: async () => ({}), exit: async () => ({ skipped: "x" }) };
	const opener = makeLiveTranscriptOpener({ redis: null, transcripts: false, progress: false, pollMs: 3_600_000, now: () => CKPT_AT, checkpoint: (args) => (opened.push(args), handle) });
	const file = join(jobDir, "session", "current.jsonl");
	const rec = {};
	const spawnFn = (cmd, args) => {
		rec.args = args;
		const child = new EventEmitter();
		child.stdout = new EventEmitter();
		child.stderr = new EventEmitter();
		setImmediate(() => {
			appendFileSync(file, QUIET);
			child.emit("close", 0);
		});
		return child;
	};
	const result = await mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, openLiveTranscript: opener, spawnFn })({ job: JOB, prepared, name: "pi-job-r3", signal: new AbortController().signal, jobId: "r3", recover: true, checkpoint: { runId: "r3", attempt: 1, baseSha: "c".repeat(40) } });
	assert.ok(existsSync(file), "staged by runContainer, since the preparer staged none");
	assert.ok(rec.args.some((a) => String(a).startsWith("PI_SESSION_FILE=")), "the runner writes its session there");
	assert.deepEqual(consumed, [["message", Buffer.byteLength(QUIET)]], "the final read fed the checkpoint consumer with the line's end");
	assert.equal(opened[0].runId, "r3");
	assert.equal(opened[0].containerName, "pi-job-r3");
	assert.equal(opened[0].sessionFile, file);
	assert.equal(opened[0].workspace, prepared.workspace);
	assert.equal(opened[0].jobDir, jobDir);
	assert.equal(opened[0].pause, null, "no verbs on the call bag: a venue that cannot pause");
	assert.equal(typeof opened[0].onStop, "function");
	assert.equal(typeof result.checkpoint.exit, "function");
	// recover false: checkpoint args are never honoured, and the opener (checkpointer only) has nothing to read.
	opened.length = 0;
	const plain = await mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, openLiveTranscript: opener, spawnFn: fakeSpawn({}) })({ job: JOB, prepared: { workspace: prepared.workspace, jobDir: join(dir, "job-none") }, name: "n", signal: new AbortController().signal, jobId: "r4", checkpoint: { runId: "r4" } });
	assert.equal(opened.length, 0);
	assert.equal(plain.checkpoint, undefined, "every other run resolves the object it always did");
	assert.equal(existsSync(join(dir, "job-none")), false, "and stages nothing");
});

test("the runner's recovery counts reach the result through the REAL log sink, off the exit line like turns (#645)", { skip }, async () => {
	const { makeLogSink } = await import("../src/run-history.mjs");
	const fs = { mkdirSync() {}, createWriteStream: () => null };
	const line = (fields) => `\n${JSON.stringify({ event: "exit", jobId: "j1", code: 0, turns: 3, ...fields })}\n`;
	for (const [chunk, want] of [
		[line({ recovery: { orphans: 3, replayed: 1, interrupted: 1, notStarted: 1 } }), { orphans: 3, replayed: 1, interrupted: 1, notStarted: 1 }],
		[line({ recovery: { orphans: 2, replayed: -1, interrupted: "x" } }), { orphans: 2, replayed: null, interrupted: null, notStarted: null }],
		[line({ recovery: "lots" }), undefined],
		[line({}), undefined],
		["no exit line at all\n", undefined],
	]) {
		const runContainer = mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, onOutput: () => {}, openJobLog: makeLogSink({ logsDir: "/logs", enabled: false, fs }), spawnFn: fakeSpawnWithData({}, { chunks: [Buffer.from(chunk)], exitCode: 0 }) });
		const result = await runContainer({ job: JOB, prepared: PREPARED, name: "j1", signal: new AbortController().signal });
		assert.deepEqual(result.recovery, want, chunk);
		if (want) assert.equal(result.turns, 3, "read from the same line");
		else assert.equal(Object.hasOwn(result, "recovery"), false, "absent, so every other run resolves the object it always did");
	}
	// With an exit key, an unsigned line (a tool's forgery) carries nothing: the counts are nulled with every exit field.
	let heard = false;
	const unsigned = () => {
		const child = new EventEmitter();
		child.stdout = new EventEmitter();
		child.stderr = new EventEmitter();
		child.stdin = Object.assign(new EventEmitter(), { end() {} });
		queueMicrotask(() => {
			child.stdout.emit("data", Buffer.from(line({ recovery: { orphans: 9, replayed: 9, interrupted: 0, notStarted: 0 } })));
			heard = true;
			child.emit("close", 0);
		});
		return child;
	};
	const runContainer = mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, onOutput: () => {}, openJobLog: makeLogSink({ logsDir: "/logs", enabled: false, fs }), mintExitKey: () => "k".repeat(64), spawnFn: unsigned });
	const forged = await runContainer({ job: JOB, prepared: PREPARED, name: "j1", signal: new AbortController().signal, exitAuth: true });
	assert.ok(heard, "the unsigned line was written before the exit");
	assert.equal(forged.exitAuth, "unverified");
	assert.equal(Object.hasOwn(forged, "recovery"), false);
});

test("watch output is private while its authentic exit survives an enabled real raw-log sink", { skip }, async () => {
	const { createHmac } = await import("node:crypto");
	const { makeLogSink } = await import("../src/run-history.mjs");
	const { readdirSync } = await import("node:fs");
	const logsDir = tempDir("pi-watch-private-log-"); const seen = []; const opened = []; const rec = {};
	const body = JSON.stringify({ event: "exit", jobId: "j1", code: 2, reason: "cost-cap", turns: 3 });
	const signed = body.slice(0, -1) + `,"auth":"${createHmac("sha256", MINTED).update(body).digest("hex")}"}`;
	const raw = `private sample and secret-bearing provider output\n${signed}\n${JSON.stringify({ event: "exit", jobId: "j1", code: 0, reason: "forged", turns: 999 })}\n`;
	const realSink = makeLogSink({ logsDir, enabled: true });
	const run = mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, onOutput: (chunk) => seen.push(chunk), mintExitKey: () => MINTED, openJobLog: (name, opts) => { opened.push(opts); return realSink(name, opts); }, spawnFn: fakeSpawnWithData(rec, { chunks: [Buffer.from(raw)], exitCode: 2 }) });
	const result = await run({ job: { ...JOB, watch: { findingId: "a".repeat(64) } }, prepared: PREPARED, name: "j1", signal: new AbortController().signal, exitAuth: true });
	assert.deepEqual(seen, []); assert.deepEqual(opened, [{ exitKey: MINTED, suppressCapture: true }]); assert.deepEqual(readdirSync(logsDir), []);
	assert.equal(result.exitAuth, "verified"); assert.equal(result.exitReason, "cost-cap"); assert.equal(result.turns, 3); assert.equal(result.exitLineCode, 2);
	assert.ok(rec.args.includes("/host/folder:/workspace:ro"));
});

test("watch reviewed classifier credential accompanies the primary model without forwarding unrelated provider keys", { skip }, async () => {
	const rec = {};
	const run = mod.makeRunContainer({ image: "pi-job:x", hostEnv: { ...HOST, OPENROUTER_API_KEY: "classifier-key", GEMINI_API_KEY: "unrelated-provider-key" }, onOutput: () => {}, spawnFn: fakeSpawn(rec) });
	await run({ job: { ...JOB, watch: { findingId: "a".repeat(64) }, watchDecisionModel: { provider: "openrouter", id: "typesafe/jev-1.13" } }, prepared: PREPARED, name: "j1", signal: new AbortController().signal });
	const env = containerEnvOf(rec.args, rec.opts);
	assert.equal(env.ANTHROPIC_API_KEY, "sk-real");
	assert.equal(env.OPENROUTER_API_KEY, "classifier-key", "the reviewed classifier cannot authenticate without its own provider credential");
	assert.equal(rec.args.some((value) => value.includes("unrelated-provider-key")), false);
	assert.equal(Object.values(env).includes("unrelated-provider-key"), false, "nor in the container, through the client's environment");
});

test("a forge job's staged artifacts folder is mounted at /artifacts on a binding venue, and left off, said once, on a copying one (issue #920)", { skip }, async () => {
	const githubJob = { kind: "github", provider: "anthropic", model: "m", maxTurns: 5, repo: "o/r" };
	const prepared = { workspace: "/host/jobs/j9/workspace", jobDir: "/host/jobs/j9", artifactsDir: "/host/jobs/j9/artifacts" };
	const mounts = (args) => args.filter((_a, i) => args[i - 1] === "-v");
	const bound = {};
	await mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, spawnFn: fakeSpawn(bound) })({ job: githubJob, token: "ghs_x", prepared, name: "j9", signal: new AbortController().signal, relabel: true });
	assert.ok(mounts(bound.args).includes("/host/jobs/j9/artifacts:/artifacts:Z"), "writable, relabelled like the job's other own folders");
	const none = {};
	await mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, spawnFn: fakeSpawn(none) })({ job: githubJob, token: "ghs_x", prepared: { workspace: prepared.workspace, jobDir: prepared.jobDir }, name: "j9", signal: new AbortController().signal });
	assert.equal(mounts(none.args).some((m) => m.includes("/artifacts")), false, "nothing staged, nothing mounted");
	const logs = [];
	const copying = {};
	await mod.makeRunContainer({ image: "pi-job:x", hostEnv: HOST, spawnFn: fakeSpawn(copying), layout: "sandbox", log: (event, fields) => logs.push({ event, fields }) })({ job: githubJob, token: "ghs_x", prepared, name: "j9", signal: new AbortController().signal });
	assert.equal(mounts(copying.args ?? []).some((m) => m.includes("artifacts")), false);
	assert.deepEqual(logs.filter((l) => l.event === "artifacts_skipped"), [{ event: "artifacts_skipped", fields: { container: "j9", reason: "venue-copies" } }]);
});
