import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { tempDir } from "./helpers/temp-dir.mjs";
import { containerEnvOf } from "./helpers/container-env.mjs";
import { isThinkingLevelNearMiss, parseTriggers, parseTriggersDocument, RESERVED_ENV_NAMES, TRIGGERS_FILE_VERSION, TRIGGER_RUN_FIELD_VERSIONS, triggersFileVersionFor } from "../src/triggers.mjs";
import { AUTHORED_NARROWING_FIELDS, makeCheckWaitSkew, makeFindThinkingLevel, THINKING_LEVEL_EXEMPT_FIELDS } from "../src/triggers-file.mjs";
import { THINKING_SKIPPED_REASONS } from "../src/fork-job.mjs";
import { FORK_THINKING_LEVELS } from "../src/fork-job.mjs";
import { localRunData } from "../src/local-job.mjs";
import { cronForgeRunData, loadSchedules } from "../src/schedules.mjs";
import { DRIVE_RUN_FIELDS, driveRunFields } from "../src/roadmap-drive-start.mjs";
import { recoveryDataOf } from "../src/recovery-queue.mjs";
import { enqueueForgeJob, enqueueLocalJob } from "../src/queue.mjs";
import { JOB_DATA_FIELD_VERSIONS, JOB_DATA_VERSION, withJobDataVersion } from "../src/job-data-version.mjs";
import { CAPABILITY_GATES, FIELD_SEP, makeImagePreflight } from "../src/image-preflight.mjs";
import { NON_SECRET_ENV_KEYS } from "../src/redact-secrets.mjs";
import { buildRecord, makeLogSink, parseExitThinkingLevel, recordedThinking } from "../src/run-history.mjs";
import { runJob } from "../src/processor.mjs";
import { THINKING_LEVEL_INVALID_COMMENT } from "../src/comment-tables.mjs";

// Issue #1409: `run.thinkingLevel`, the thinking level every job of a trigger asks pi for. Loaded and checked by the
// triggers loader, carried on every job the trigger queues as `thinkingLevel` (the run key's own name, beside a managed
// fork's chosen level of the same name), clamped per model in the runner, never refused for a fallback that lacks it, and
// stated in the run record as requested and effective. An older worker holds the job (job data version 20), an older
// image is refused before spend (`runThinkingLevel`), and a job a stale receiver dropped it from takes its live level at pickup.

const doc = (triggers, version = TRIGGERS_FILE_VERSION) => JSON.stringify({ version, triggers });
const load = (entry, version) => parseTriggers(doc([entry], version), "/triggers.json")[0];
const LABEL = { on: { type: "label", any: ["pi:build"] }, run: { kind: "github", flow: "build", thinkingLevel: "xhigh" } };
const CRON = { on: { type: "cron", id: "bench", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/srv/bench", flow: "bench", task: "run the bench", thinkingLevel: "xhigh" } };
const CRON_FORGE = { on: { type: "cron", id: "nightly-deploy", pattern: "0 2 * * *" }, run: { kind: "github", repository: "acme/web", flow: "deploy", task: "deploy main", thinkingLevel: "high" } };

test("run.thinkingLevel loads on every forge kind, on cron and on a local event, takes each of pi's seven, and needs triggers file version 20", () => {
	assert.equal(TRIGGER_RUN_FIELD_VERSIONS.thinkingLevel, 20);
	assert.deepEqual([...FORK_THINKING_LEVELS], ["off", "minimal", "low", "medium", "high", "xhigh", "max"], "pi's own seven, in pi's order");
	for (const level of FORK_THINKING_LEVELS) assert.equal(load({ on: LABEL.on, run: { ...LABEL.run, thinkingLevel: level } }).run.thinkingLevel, level, level);
	assert.equal(load(CRON).run.thinkingLevel, "xhigh");
	assert.equal(load(CRON_FORGE).run.thinkingLevel, "high");
	for (const [kind, on] of [["gitlab", { type: "label", any: ["x"] }], ["forgejo", { type: "comment", phrase: "@pi" }], ["azure", { type: "label", any: ["x"] }], ["github", { type: "issue", action: ["closed"] }], ["github", { type: "pull_request", action: ["opened"] }]]) {
		const run = { kind, flow: "x", thinkingLevel: "max", ...(kind === "azure" ? { repository: "repo" } : {}) };
		assert.equal(load({ on, run }).run.thinkingLevel, "max", `${kind} ${on.type}`);
	}
	// A local event command takes it through the cron rules its run is read by.
	const event = load({ on: { type: "label", forge: "github", id: "build", any: ["x"] }, run: { kind: "local", folder: "/srv/a", command: "build", worker: "build3", thinkingLevel: "low" } });
	assert.equal(event.run.thinkingLevel, "low");
	// Absent means pi's default, and the normalized run carries no key at all, so every consumer sees what it always saw.
	const plain = load({ on: LABEL.on, run: { kind: "github", flow: "build" } });
	assert.equal(Object.hasOwn(plain.run, "thinkingLevel"), false);
	assert.equal(triggersFileVersionFor({ triggers: [{ on: LABEL.on, run: { kind: "github", flow: "build" } }] }), 1, "a file without it keeps its version");
	assert.equal(triggersFileVersionFor({ triggers: [LABEL] }), 20);
	assert.throws(() => load(LABEL, 19), /run\.thinkingLevel needs triggers file version 20, and the file declares 19/);
	// What a loader of 19 meets: a file stamped 20 is newer, so it holds jobs for an upgrade instead of refusing the file.
	assert.throws(() => parseTriggersDocument(doc([LABEL]), "/t.json", { supported: 19 }), (error) => error.newer === true);
});

test("an unknown value refuses the file naming the key and the list, never the value; a near miss and a watch rule are refused", () => {
	for (const bad of ["ultra", "HIGH", " high", "", 3, null, ["high"], { level: "high" }]) {
		assert.throws(() => load({ on: LABEL.on, run: { kind: "github", flow: "x", thinkingLevel: bad } }), (error) => {
			assert.match(error.message, /run\.thinkingLevel must be one of off, minimal, low, medium, high, xhigh, max/);
			if (typeof bad === "string" && bad.trim() !== "") assert.equal(error.message.includes(JSON.stringify(bad)), false, "the value is never echoed");
			assert.equal(error.message.includes("ultra"), false);
			return true;
		}, JSON.stringify(bad));
	}
	assert.throws(() => load({ on: CRON.on, run: { ...CRON.run, thinkingLevel: "auto" } }), /cron trigger "bench": run\.thinkingLevel must be one of/);
	for (const key of ["thinking", "thinking_level", "ThinkingLevel", "THINKINGLEVEL", "thinkingLevels", "reasoningEffort", "reasoning", "effort"]) {
		assert.throws(() => load({ on: LABEL.on, run: { kind: "github", flow: "x", [key]: "high" } }), /did you mean run\.thinkingLevel\?/, key);
	}
	assert.throws(() => load({ on: { ...LABEL.on, thinkingLevel: "high" }, run: { kind: "github", flow: "x" } }), /on\.thinkingLevel is not a field/);
	assert.equal(isThinkingLevelNearMiss("thinkingLevel"), false, "the field itself");
	assert.equal(isThinkingLevelNearMiss("thinkıngLevel"), true, "a dotless i drawn like the field");
	assert.equal(isThinkingLevelNearMiss("maxTurns"), false, "another field");
	// A watch rule's run keys are a closed list that leaves it out, so it is refused rather than dropped.
	const watch = { on: { type: "watch", id: "errors", source: "s", every: "15m" }, run: { kind: "local", folder: "/srv/a", flow: "x", maxCostUsd: "1", thinkingLevel: "high" } };
	assert.throws(() => parseTriggersDocument(JSON.stringify({ version: TRIGGERS_FILE_VERSION, watchSources: { s: { kind: "command", command: ["/bin/true"] } }, triggers: [watch] }), "/t.json"), /watch|unsupported/);
});

test("the level rides every job a trigger queues, stamped job data version 20; a job without it keeps its data and its stamp", async () => {
	assert.equal(JOB_DATA_FIELD_VERSIONS.thinkingLevel, 20);
	assert.equal(JOB_DATA_VERSION, 20);
	// A cron schedule's template, through its builder and as the scheduler installs it.
	const cron = withJobDataVersion({ ...localRunData(load(CRON).run), trigger: { id: "bench" } });
	assert.equal(cron.thinkingLevel, "xhigh");
	assert.equal(cron.dataVersion, 20, "a job carrying it is stamped with the version that knows it");
	const [schedule] = loadSchedules({ triggersFile: "/t.json" }, { readFileSync: () => doc([CRON]), existsSync: () => true });
	assert.equal(schedule.data.thinkingLevel, "xhigh");
	assert.equal(schedule.data.dataVersion, 20);
	assert.equal(cronForgeRunData(load(CRON_FORGE).run).thinkingLevel, "high", "a cron run on a repository");
	const plain = withJobDataVersion({ ...localRunData(load({ on: CRON.on, run: { ...CRON.run, thinkingLevel: undefined } }).run), trigger: { id: "bench" } });
	assert.equal(Object.hasOwn(plain, "thinkingLevel"), false);
	assert.notEqual(plain.dataVersion, 20, "a job without it keeps its stamp, so an older worker still runs it");
	// A local event command's job, the same builder.
	assert.equal(localRunData(load({ on: { type: "label", forge: "github", id: "build", any: ["x"] }, run: { kind: "local", folder: "/srv/a", command: "build", worker: "build3", thinkingLevel: "low" } }).run).thinkingLevel, "low");
	// A roadmap drive's real start, as the receiver's label rule carries it.
	assert.ok(DRIVE_RUN_FIELDS.includes("thinkingLevel"));
	assert.equal(driveRunFields(load(LABEL).run).thinkingLevel, "xhigh");
	// The queue's own field lists, the last hand-written hops: a forge job and a local job (an outbox child's).
	const stored = [];
	const queue = { add: async (_name, data, opts) => (stored.push(JSON.parse(JSON.stringify(data))), { id: opts.jobId }) };
	await enqueueForgeJob(queue, "github", { repo: "acme/web", target: { type: "issue", number: 7 }, flow: "build", trigger: { deliveryId: "d-1409", matched: { index: 0 } }, thinkingLevel: "xhigh" });
	assert.equal(stored[0].thinkingLevel, "xhigh");
	assert.equal(stored[0].dataVersion, 20);
	await enqueueForgeJob(queue, "github", { repo: "acme/web", target: { type: "issue", number: 8 }, flow: "build", trigger: { deliveryId: "d-1409b", matched: { index: 0 } } });
	assert.equal(Object.hasOwn(stored[1], "thinkingLevel"), false, "absent stays absent");
	assert.equal(Object.hasOwn(stored[1], "dataVersion"), false, "and the data is unstamped, as before");
	await enqueueLocalJob(queue, { folder: "/srv/a", flow: "tidy", task: "t", thinkingLevel: "high", jobId: "child-1" });
	assert.equal(stored[2].thinkingLevel, "high");
	assert.equal(stored[2].dataVersion, 20);
	// A recovery is the run it recovers, and a retry is the same job data: both keep it.
	assert.equal(recoveryDataOf(stored[0], { runId: "gh-1", n: 1, recoverBy: 1 }).thinkingLevel, "xhigh");
});

/** A triggers file the live reads see, with one label trigger at index 0; `text` may be swapped to rewrite or break it. */
function liveFile(run, { version = 20 } = {}) {
	const file = { text: JSON.stringify({ version, triggers: [{ on: { type: "label", any: ["pi:go"] }, run: { kind: "github", flow: "fix", ...run } }] }), mtimeMs: 1 };
	return { file, fs: { statSync: () => ({ mtimeMs: file.mtimeMs, size: file.text.length }), readFileSync: () => file.text } };
}
const arrived = (extra = {}) => ({ trigger: { matched: { index: 0, type: "label", label: "pi:go" } }, kind: "github", flow: "fix", ...extra });

test("a job queued with no level takes its trigger's live level at pickup, one that carries a level keeps it, and none is refused for it", async () => {
	// Not a skew row: a level set on a busy trigger must reach the jobs it already has queued, never refuse them.
	assert.equal(AUTHORED_NARROWING_FIELDS.some((row) => row.key === "thinkingLevel"), false);
	assert.deepEqual(await makeCheckWaitSkew({ triggersPath: "/t.json", fs: liveFile({ thinkingLevel: "xhigh" }).fs })(arrived()), { ok: true }, "a job queued before the level was set is not refused");
	const { file, fs } = liveFile({ thinkingLevel: "xhigh" });
	const logs = [];
	const find = makeFindThinkingLevel({ triggersPath: "/t.json", fs, log: (event, fields) => logs.push({ event, ...fields }) });
	assert.deepEqual(find(arrived()), { level: "xhigh" }, "queued before the field was added: it runs at the live level");
	assert.deepEqual(find(arrived({ thinkingLevel: "high" })), { level: "high" }, "a level the job carries is kept, whatever the file says now");
	assert.deepEqual(find(arrived({ thinkingLevel: "ultra" })), { level: "ultra" }, "a carried value is returned as it is, for the processor to refuse");
	for (const key of THINKING_LEVEL_EXEMPT_FIELDS) assert.deepEqual(find(arrived({ [key]: key === "fork" ? { id: "b".repeat(32) } : 1 })), {}, `${key}: a copy of a run keeps what it carries`);
	assert.deepEqual(find({ kind: "local", folder: "/srv/a", flow: "fix" }), {}, "a job that is no trigger's run has no entry to read");
	assert.deepEqual(find(arrived({ flow: "other" })), {}, "a trigger the file no longer holds as it was adds nothing");
	// A level taken off the trigger: a queued job with none runs at pi's default, one that carries it keeps it.
	file.text = JSON.stringify({ triggers: [{ on: { type: "label", any: ["pi:go"] }, run: { kind: "github", flow: "fix" } }] });
	file.mtimeMs = 2;
	assert.deepEqual(find(arrived()), {});
	// A file that breaks after a good read is answered from the last good one, said once.
	file.text = JSON.stringify({ version: 20, triggers: [{ on: { type: "label", any: ["pi:go"] }, run: { kind: "github", flow: "fix", thinkingLevel: "max" } }] });
	file.mtimeMs = 3;
	assert.deepEqual(find(arrived()), { level: "max" });
	file.text = "{ broken";
	file.mtimeMs = 4;
	assert.deepEqual(find(arrived()), { level: "max" }, "the last version that validated");
	assert.deepEqual(logs, [{ event: "thinking_level_last_good", why: "invalid", kept: true }]);
});

test("a pickup that cannot read the triggers file fails open and says which: the job runs as it arrived, and its record names why", async () => {
	const never = makeFindThinkingLevel({ triggersPath: "/t.json", fs: { statSync: () => ({ mtimeMs: 1, size: 1 }), readFileSync: () => "{ broken" } });
	assert.deepEqual(never(arrived()), { skipped: "triggers-unreadable" }, "never read well");
	const enoent = () => { throw Object.assign(new Error("gone"), { code: "ENOENT" }); };
	// No file or no path is a fleet host whose jobs carry their level from enqueue: nothing filled, nothing recorded.
	assert.deepEqual(makeFindThinkingLevel({ triggersPath: "/t.json", fs: { statSync: enoent, readFileSync: enoent } })(arrived()), {}, "no file on disk");
	assert.deepEqual(makeFindThinkingLevel({ triggersPath: "" })(arrived()), {}, "no path");
	assert.deepEqual(never(arrived({ thinkingLevel: "high" })), { level: "high" }, "a job that carries a level needs no read");
	assert.deepEqual(never({ kind: "local", folder: "/srv/a", flow: "fix" }), {}, "nor does a job that is no trigger's run");
	assert.deepEqual([...THINKING_SKIPPED_REASONS], ["triggers-unreadable"]);
	// Through the processor: the job runs at pi's default, and the record says the read was skipped, in closed words.
	const h = harness({ findThinkingLevel: never, runContainer: async ({ job }) => { h.seen.job = job; return { code: 0, aborted: false }; } });
	const job = { ...ISSUE, flow: "fix", trigger: { ...ISSUE.trigger, matched: { index: 0, type: "label", label: "pi:go" } } };
	const result = await runJob(job, h.deps);
	assert.equal(result.outcome, "completed");
	assert.equal(Object.hasOwn(h.seen.job, "thinkingLevel"), false, "it ran as it arrived");
	assert.equal(result.thinkingSkipped, "triggers-unreadable");
	assert.deepEqual(buildRecord({ job: { id: "gh-1", name: "github", data: job }, result, startedAt: 0, endedAt: 1 }).thinking, { requested: null, effective: null, skipped: "triggers-unreadable" });
	assert.deepEqual(recordedThinking(undefined, undefined, "/etc/passwd"), null, "never a word outside the list");
	assert.deepEqual(recordedThinking(undefined, undefined, "triggers-missing"), null, "a missing file is no skip");
	// A job that read the file well and found no level, and one on a host with no triggers file, keep the record they had.
	for (const [why, find] of [["no level set", makeFindThinkingLevel({ triggersPath: "/t.json", fs: liveFile({}).fs })], ["no file", makeFindThinkingLevel({ triggersPath: "/t.json", fs: { statSync: enoent, readFileSync: enoent } })]]) {
		const plain = harness({ findThinkingLevel: find });
		const ran = await runJob(job, plain.deps);
		assert.equal(Object.hasOwn(ran, "thinkingSkipped"), false, why);
		assert.equal(Object.hasOwn(buildRecord({ job: { id: "gh-2", name: "github", data: job }, result: ran, startedAt: 0, endedAt: 1 }), "thinking"), false, why);
	}
});

test("the container gets a trigger's level as PI_RUN_THINKING_LEVEL and a fork's as PI_THINKING_LEVEL, never both, and neither name can be bound", async () => {
	for (const name of ["PI_RUN_THINKING_LEVEL", "PI_THINKING_LEVEL"]) {
		assert.ok(RESERVED_ENV_NAMES.has(name), `${name} is reserved: run.secrets cannot set it`);
		assert.ok(NON_SECRET_ENV_KEYS.has(name), `${name} is structural: the live transcript's redactor leaves it alone`);
	}
	let mod;
	try { mod = await import("../src/run-container.mjs"); } catch { return; }
	const env = await containerEnv(mod, { kind: "local", provider: "anthropic", model: "m", maxTurns: 5, thinkingLevel: "xhigh" });
	assert.equal(env.PI_RUN_THINKING_LEVEL, "xhigh");
	assert.equal(env.PI_THINKING_LEVEL, undefined, "a trigger's level is a request, never a fork's strict choice");
	const fork = await containerEnv(mod, { kind: "local", provider: "anthropic", model: "m", maxTurns: 5, thinkingLevel: "high", fork: { id: "b".repeat(32), fromEntry: "aabbccdd", position: "at" } });
	assert.equal(fork.PI_THINKING_LEVEL, "high");
	assert.equal(fork.PI_RUN_THINKING_LEVEL, undefined);
	const none = await containerEnv(mod, { kind: "local", provider: "anthropic", model: "m", maxTurns: 5 });
	assert.deepEqual([none.PI_RUN_THINKING_LEVEL, none.PI_THINKING_LEVEL], [undefined, undefined], "a job with no level gets the environment it always got");
});

/** The container env runContainer builds for `job`, and its result, through a fake `docker` that exits at once with `stdout` written. */
async function containerEnv(mod, job, { stdout = "" } = {}) {
	const recorder = {};
	const spawnFn = (cmd, args, opts) => {
		recorder.args = args;
		recorder.opts = opts;
		const child = new EventEmitter();
		child.stdout = new EventEmitter();
		child.stderr = new EventEmitter();
		setImmediate(() => {
			if (stdout) child.stdout.emit("data", Buffer.from(stdout));
			child.emit("close", 0);
		});
		return child;
	};
	const jobDir = tempDir("thinking-run-");
	// The real log sink, so the exit line is read as the worker reads it.
	const openJobLog = makeLogSink({ logsDir: tempDir("thinking-run-logs-"), enabled: false });
	const run = mod.makeRunContainer({ image: "pi-job:x", hostEnv: { ANTHROPIC_API_KEY: "sk-real" }, spawnFn, openJobLog, log: () => {} });
	const result = await run({ job, prepared: { workspace: jobDir, jobDir }, name: "pi-job-think-1", jobId: "think-1" });
	const env = containerEnvOf(recorder.args, recorder.opts);
	Object.defineProperty(env, "result", { value: result });
	return env;
}

test("the run record states the level asked for and the level the session ran at, both closed words, only on a job that asked", async () => {
	assert.equal(parseExitThinkingLevel('{"event":"exit","code":0,"reason":"stop","thinkingLevel":"high"}\n'), "high");
	assert.equal(parseExitThinkingLevel('{"event":"exit","code":0,"reason":"stop","thinkingLevel":"/etc/passwd"}\n'), null, "a forged word outside pi's seven is not a level");
	assert.equal(parseExitThinkingLevel('{"event":"exit","code":0,"reason":"stop"}\n'), null, "not reported is not pi's default");
	assert.deepEqual(recordedThinking("xhigh", "high"), { requested: "xhigh", effective: "high" });
	assert.deepEqual(recordedThinking("xhigh", undefined), { requested: "xhigh", effective: null });
	assert.equal(recordedThinking(undefined, "high"), null);
	assert.equal(recordedThinking("ultra", "high"), null);
	const job = (data) => ({ id: "gh-1409", name: "github", data: { kind: "github", repo: "acme/web", target: { type: "issue", number: 7 }, flow: "build", ...data } });
	assert.deepEqual(buildRecord({ job: job({ thinkingLevel: "xhigh" }), result: { outcome: "completed", thinkingLevel: "high" }, startedAt: 0, endedAt: 1 }).thinking, { requested: "xhigh", effective: "high" });
	assert.deepEqual(buildRecord({ job: job({ thinkingLevel: "xhigh" }), result: { outcome: "policy", reason: "job-image-run-thinking-level-unsupported" }, startedAt: 0, endedAt: 1 }).thinking, { requested: "xhigh", effective: null }, "refused before a container: nothing ran");
	assert.equal(Object.hasOwn(buildRecord({ job: job({}), result: { outcome: "completed", thinkingLevel: "high" }, startedAt: 0, endedAt: 1 }), "thinking"), false, "a job that asked for none keeps the record it had");
	// The log sink hands the runner's word on, read off the decisive exit line.
	const open = makeLogSink({ logsDir: tempDir("thinking-logs-"), enabled: false });
	const sink = open("gh-1409");
	sink.write('noise\n{"event":"exit","code":0,"reason":"stop","thinkingLevel":"max"}\n');
	assert.equal((await sink.close()).thinkingLevel, "max");
	const quiet = open("gh-1410");
	quiet.write('{"event":"exit","code":0,"reason":"stop"}\n');
	assert.equal(Object.hasOwn(await quiet.close(), "thinkingLevel"), false, "a line without it closes to the object it always did");
	// And runContainer hands it to the processor.
	let mod;
	try { mod = await import("../src/run-container.mjs"); } catch { return; }
	const ran = await containerEnv(mod, { kind: "local", provider: "anthropic", model: "m", maxTurns: 5, thinkingLevel: "xhigh" }, { stdout: '{"event":"exit","code":0,"reason":"stop","thinkingLevel":"high"}\n' });
	assert.equal(ran.result.thinkingLevel, "high");
});

test("an image without runThinkingLevel is refused before spend for a trigger's level; a fork's level and a job without one never ask for it", async () => {
	const row = CAPABILITY_GATES.find((gate) => gate.token === "runThinkingLevel");
	assert.deepEqual([row.result, row.reason, row.event], ["runThinkingLevelUnsupported", "job-image-run-thinking-level-unsupported", "refused_image_run_thinking_level_unsupported"]);
	assert.equal(row.needed({ kind: "github", thinkingLevel: "xhigh" }), true);
	assert.equal(row.needed({ kind: "github", thinkingLevel: "xhigh", fork: { id: "b".repeat(32) } }), false, "a fork's level is the fork row's");
	assert.equal(row.needed({ kind: "github" }), false);
	assert.equal(CAPABILITY_GATES.find((gate) => gate.token === "fork").needed({ kind: "github", thinkingLevel: "xhigh" }), false, "and a trigger's level never asks an image for forks");
	const label = (caps) => `sha256:abc${FIELD_SEP}1.9.0${FIELD_SEP}github${FIELD_SEP}${caps}\n`;
	const declared = CAPABILITY_GATES.filter((gate) => gate !== row).flatMap((gate) => [gate.token, ...(gate.also ?? [])]);
	const spawnFn = (caps) => () => {
		const child = new EventEmitter();
		child.stdout = new EventEmitter();
		child.stderr = new EventEmitter();
		setImmediate(() => {
			child.stdout.emit("data", Buffer.from(label(caps)));
			child.emit("close", 0);
		});
		return child;
	};
	const older = makeImagePreflight({ image: "i", spawnFn: spawnFn(declared.join(",")) });
	assert.deepEqual(await older({ kind: "github", thinkingLevel: "xhigh" }), { runThinkingLevelUnsupported: "i", declared });
	assert.equal((await older({ kind: "github" })).ok, true, "a job without a level runs on it as before");
	const current = makeImagePreflight({ image: "i", spawnFn: spawnFn([...declared, row.token].join(",")) });
	assert.equal((await current({ kind: "github", thinkingLevel: "xhigh" })).ok, true);
	assert.match(row.comment("img", "is absent"), /does not declare support for a trigger's thinking level .* so its runner would run the job at pi's default level instead of `run\.thinkingLevel`/);
});

/** A non-fork issue job's processor run, with every gate passing and the container recorded. */
function harness(overrides = {}) {
	const calls = [];
	const seen = {};
	const deps = {
		redis: { incr: async () => (calls.push("reserve"), 1), expire: async () => {}, decr: async () => 0 },
		caps: { day: 10, week: null, month: null }, now: new Date("2026-12-11T10:00:00Z"), hostName: "worker",
		imagePreflight: async () => ({ ok: true, piVersion: "1.9.0" }),
		mintToken: async () => (calls.push("mint"), "scoped-token"), isDefaultBranchProtected: async () => true,
		prepareWorkspace: async () => (calls.push("clone"), { workspace: "/workspace", jobDir: "/job", sha: "a".repeat(40) }),
		runContainer: async ({ job }) => { calls.push("container"); seen.job = job; return { code: 0, aborted: false, thinkingLevel: "high" }; },
		comment: async (_job, text) => { seen.comment = text; }, cleanup: async () => {},
		...overrides,
	};
	return { deps, calls, seen };
}
const ISSUE = { kind: "github", repo: "org/repo", target: { type: "issue", number: 7 }, flow: "build", provider: "anthropic", model: "m", maxTurns: 10, trigger: { deliveryId: "11111111-1111-4111-8111-111111111111" } };

test("the processor runs a job queued before its trigger gained a level at the live level, and the record says it asked for it", async () => {
	const { fs } = liveFile({ thinkingLevel: "xhigh" });
	const h = harness({ findThinkingLevel: makeFindThinkingLevel({ triggersPath: "/t.json", fs }) });
	const job = { ...ISSUE, flow: "fix", trigger: { ...ISSUE.trigger, matched: { index: 0, type: "label", label: "pi:go" } } };
	const result = await runJob(job, h.deps);
	assert.equal(result.outcome, "completed", JSON.stringify(result));
	assert.equal(h.seen.job.thinkingLevel, "xhigh", "the container gets the live level");
	assert.equal(result.thinkingRequested, "xhigh");
	assert.deepEqual(buildRecord({ job: { id: "gh-1", name: "github", data: job }, result, startedAt: 0, endedAt: 1 }).thinking, { requested: "xhigh", effective: "high" }, "requested from the pickup's read, effective from the runner");
	const kept = harness({ findThinkingLevel: makeFindThinkingLevel({ triggersPath: "/t.json", fs }) });
	await runJob({ ...job, thinkingLevel: "low" }, kept.deps);
	assert.equal(kept.seen.job.thinkingLevel, "low", "a job that carries a level keeps it");
	const none = harness();
	const plain = await runJob(job, none.deps);
	assert.equal(Object.hasOwn(none.seen.job, "thinkingLevel"), false, "no live read wired: the job runs as it arrived");
	assert.equal(Object.hasOwn(plain, "thinkingRequested"), false);
});

test("a parent queued before its trigger set a level, filled at pickup, chains a child at the level it ran with", async () => {
	const { fs } = liveFile({ thinkingLevel: "xhigh" });
	const seen = [];
	const h = harness({ findThinkingLevel: makeFindThinkingLevel({ triggersPath: "/t.json", fs }), collectChain: async (ctx) => (seen.push(ctx), { enqueued: 0, refused: 0 }) });
	const job = { ...ISSUE, flow: "fix", trigger: { ...ISSUE.trigger, matched: { index: 0, type: "label", label: "pi:go" } } };
	assert.equal((await runJob(job, h.deps)).outcome, "completed");
	assert.equal(seen[0].parentThinkingLevel, "xhigh", "the collector is told the level the parent ran with, which its stored data lacks");
	const fork = harness({ collectChain: async (ctx) => (seen.push(ctx), { enqueued: 0, refused: 0 }) });
	await runJob({ ...ISSUE, thinkingLevel: "low" }, fork.deps);
	assert.equal(seen[1].parentThinkingLevel, "low");
	const none = harness({ collectChain: async (ctx) => (seen.push(ctx), { enqueued: 0, refused: 0 }) });
	await runJob(ISSUE, none.deps);
	assert.equal(Object.hasOwn(seen[2], "parentThinkingLevel"), false, "a parent without a level hands none");
});

test("a retried attempt's record keeps the level the session ran at: a throw after the container carries it", async () => {
	// Exit 1 is an infrastructure failure the queue retries: the processor throws, and the record is built from the throw.
	const h = harness({ runContainer: async ({ job }) => { h.seen.job = job; return { code: 1, aborted: false, thinkingLevel: "high" }; } });
	await assert.rejects(runJob({ ...ISSUE, thinkingLevel: "xhigh" }, h.deps), (error) => {
		assert.equal(error.name, "InfraRetry");
		assert.equal(error.thinkingLevel, "high");
		assert.equal(error.thinkingRequested, "xhigh");
		assert.deepEqual(buildRecord({ job: { id: "gh-1", name: "github", data: ISSUE }, error, startedAt: 0, endedAt: 1 }).thinking, { requested: "xhigh", effective: "high" });
		return true;
	});
});

test("a trigger's level never refuses a job for its model, which runs at its nearest level; only a value outside pi's seven is refused, before spend", async () => {
	// `checkThinking` is a fork's strict check; the default answers "unsupported", so reaching it would refuse this job.
	const h = harness();
	const result = await runJob({ ...ISSUE, thinkingLevel: "xhigh" }, h.deps);
	assert.equal(result.outcome, "completed", JSON.stringify(result));
	assert.equal(h.seen.job.thinkingLevel, "xhigh", "the container gets the level as asked; the runner clamps it");
	assert.equal(result.thinkingLevel, "high", "and the level it ran at rides the result to the record");
	assert.deepEqual(h.calls, ["mint", "clone", "reserve", "container"]);
	const bad = harness();
	const refused = await runJob({ ...ISSUE, thinkingLevel: "ultra" }, bad.deps);
	assert.deepEqual([refused.outcome, refused.reason, refused.budgetReserved], ["policy", "thinking-level-unsupported", false]);
	assert.deepEqual(bad.calls, [], "before the mint, the clone and the reservation");
	assert.equal(bad.seen.comment, THINKING_LEVEL_INVALID_COMMENT);
	assert.equal(bad.seen.comment.includes("ultra"), false, "the comment never echoes the value");
});
