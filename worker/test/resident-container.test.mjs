import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { EventEmitter } from "node:events";
import * as fs from "node:fs";
import { join } from "node:path";
import { starterDeskPath, starterDeskReady, startersDirOf } from "../src/starter-format.mjs";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { tempDir } from "./helpers/temp-dir.mjs";
import { ISOLATION_FLAGS, PODMAN_PINNED_FLAGS } from "../src/docker-run.mjs";
import { RESIDENT_CGROUP_PARENT, RESIDENT_DOCKER_LOG_FLAGS, RESIDENT_MOUNTS, RESIDENT_NO_MODELS_VALUE, buildResidentRunArgs, listResidentContainers, listResidentNetworks, makeResidentRunner, residentEnv, residentExitOf, runResidentContainer, stopResidentContainer } from "../src/resident-container.mjs";
import { allowedModelsFrom } from "../src/config.mjs";
import { NO_MODELS, NO_MODELS_VALUE, parseAllowedModels } from "../../image/runner/src/config.mjs";
import { RESIDENT_MOUNT_ROOTS } from "../../image/runner/src/resident.mjs";
import { validateResidents } from "../src/residents.mjs";

// A resident's container (issue #1136, INT-RESIDENT-RUNTIME-CONTRACT): the argv holds every isolation flag a job's does,
// a read-only root, only the contract's mounts and its own size, network and parent; the run hands the key down stdin and
// closes it, writes output to a capped log and reads the signed exit line from stdout's tail.

const IMAGE = `ghcr.io/acme/triage@sha256:${"a".repeat(64)}`;
const KEY = "k".repeat(64);
const SEGMENT_END = Date.parse("2026-11-30T00:00:00.000Z");
const env = (over = {}) => residentEnv({ name: "triage", command: "/triage --watch", heartbeat: { missedAfterSeconds: 120 }, segmentEndMs: SEGMENT_END, maxTurns: 30, egressEnv: { HTTPS_PROXY: "http://pi-dispatch-egress-proxy:3128" }, ...over });
const spec = (over = {}) => ({ bin: "docker", name: "triage", image: IMAGE, memMiB: 1024, cpuCenti: 50, mounts: { state: "/srv/triage", heartbeat: "/var/r/triage/heartbeat", feed: "/var/r/triage/feed" }, env: env(), ...over });
const mountsOf = (args) => args.flatMap((a, i) => (args[i - 1] === "-v" ? [a] : []));

test("the argv: every isolation flag, a read-only root with a tmpfs /tmp, -i for the key, its own size, parent, network and labels, and the image last (#1136)", () => {
	const args = buildResidentRunArgs(spec());
	assert.equal(args[0], "run");
	assert.equal(args[1], "--name=pi-resident-triage");
	for (const flag of ISOLATION_FLAGS) assert.ok(args.includes(flag), flag);
	for (const flag of ["--read-only", "-i", "--memory=1g", "--memory-swap=1g", "--cpus=0.5", `--cgroup-parent=${RESIDENT_CGROUP_PARENT}`, "--network=pi-resident-triage-net", "--label=pi.dispatch.mem=1024", "--label=pi.dispatch.cpu=50", "--shm-size=512m", "--workdir=/state", ...RESIDENT_DOCKER_LOG_FLAGS]) assert.ok(args.includes(flag), flag);
	assert.equal(args[args.indexOf("--tmpfs") + 1], "/tmp");
	assert.equal(args.at(-1), IMAGE);
	assert.ok(!args.includes("--cgroup-parent=pidispatch.slice"), "never the jobs' parent: their quota must not cover a resident");
});

test("issue #1739: a resident's process limit follows its memory, as a job's does", () => {
	const of = (memMiB) => buildResidentRunArgs({ ...spec(), memMiB }).filter((arg) => arg.startsWith("--pids-limit"));
	assert.deepEqual([of(1024), of(4096), of(8192), of(65536)], [["--pids-limit=512"], ["--pids-limit=512"], ["--pids-limit=1024"], ["--pids-limit=4096"]]);
});

test("the argv carries nothing to steer a resident and no other mount: no -p, -t, -d, daemon socket, entrypoint or extra -v (#1136)", () => {
	const args = buildResidentRunArgs(spec());
	for (const flag of ["-p", "-t", "-d", "--entrypoint", "--privileged", "--pid", "--ipc", "--userns", "--device"]) assert.ok(!args.includes(flag), flag);
	assert.ok(!args.some((a) => /docker\.sock|podman\.sock/.test(a)), "no daemon socket");
	assert.deepEqual(mountsOf(args), ["/srv/triage:/state", "/var/r/triage/heartbeat:/run/pi-dispatch/heartbeat", "/var/r/triage/feed:/feed:ro"]);
	// An exchange adds exactly its two directories, the partner's read-only.
	const exchanged = buildResidentRunArgs(spec({ mounts: { ...spec().mounts, exchangeOut: "/srv/x/out", exchangeIn: "/srv/x/in" } }));
	assert.deepEqual(mountsOf(exchanged).slice(3), ["/srv/x/out:/exchange/out", "/srv/x/in:/exchange/in:ro"]);
});

test("the argv on SELinux relabels only the worker's own folders, never /state or an exchange directory; podman runs keep-id with its pinned namespaces (#1136)", () => {
	const args = buildResidentRunArgs(spec({ relabel: true, user: "1000:1000", mounts: { ...spec().mounts, exchangeOut: "/srv/x/out" } }));
	assert.deepEqual(mountsOf(args), ["/srv/triage:/state", "/var/r/triage/heartbeat:/run/pi-dispatch/heartbeat:Z", "/var/r/triage/feed:/feed:ro,Z", "/srv/x/out:/exchange/out"]);
	assert.ok(args.includes("--user=1000:1000"));
	const podman = buildResidentRunArgs(spec({ bin: "podman", user: "1000:1000", cgroupParent: null }));
	const at = podman.indexOf("--user=1000:1000");
	assert.deepEqual(podman.slice(at + 1, at + 2 + PODMAN_PINNED_FLAGS.length), ["--userns=keep-id", ...PODMAN_PINNED_FLAGS]);
	assert.ok(!podman.some((a) => a.startsWith("--cgroup-parent")), "no parent where the runtime cannot take one");
	assert.ok(!podman.some((a) => a.startsWith("--log-")), "podman keeps its own log driver");
	assert.ok(podman.includes("--cpu-shares=512"));
	assert.throws(() => buildResidentRunArgs(spec({ bin: "podman" })), /keep-id, which needs a user/);
});

test("the argv refuses what would weaken it: a tag without a digest, a relative or colon-bearing host path, root, another parent (#1136)", () => {
	assert.throws(() => buildResidentRunArgs(spec({ image: "ghcr.io/acme/triage:latest" })), /pinned by its digest/);
	assert.throws(() => buildResidentRunArgs(spec({ image: `--privileged@sha256:${"a".repeat(64)}` })), /pinned by its digest/);
	assert.throws(() => buildResidentRunArgs(spec({ mounts: { ...spec().mounts, state: "srv/triage" } })), /state/);
	assert.throws(() => buildResidentRunArgs(spec({ mounts: { ...spec().mounts, feed: "/var/r:/etc" } })), /feed/);
	assert.throws(() => buildResidentRunArgs(spec({ user: "0:0" })), /non-zero/);
	assert.throws(() => buildResidentRunArgs(spec({ cgroupParent: "pidispatch.slice" })), /cgroup parent/);
	assert.throws(() => buildResidentRunArgs(spec({ name: "pi-x" })), /not a resident name/);
});

test("the env is the contract's: resident mode, its name, beat file, segment end, command without its slash, a cap of 0, the key by stdin, the proxy (#1136)", () => {
	const e = env();
	assert.deepEqual(
		{ ...e },
		{ HTTPS_PROXY: "http://pi-dispatch-egress-proxy:3128", PI_RESIDENT: "1", PI_RESIDENT_NAME: "triage", PI_RESIDENT_HEARTBEAT: "/run/pi-dispatch/heartbeat/beat", PI_RESIDENT_SEGMENT_END_MS: String(SEGMENT_END), PI_COMMAND: "triage --watch", PI_MAX_TURNS: "30", PI_MAX_COST_MICROS: "0", PI_ALLOWED_MODELS: "none", PI_EXIT_AUTH: "stdin", PI_JOB_ID: "pi-resident-triage", PI_OFFLINE: "1" },
	);
	assert.equal(env({ heartbeat: false }).PI_RESIDENT_HEARTBEAT, undefined, "no heartbeat, no beat path");
	assert.equal(env({ user: "1000:1000" }).HOME, "/home/pi", "a job user takes the image's home, as a job does");
	for (const key of ["PI_JOB_IDLE_MS", "PI_JOB_STALL_MS", "PI_JOB_MAX_MS", "PI_JOB_LEFT_MS", "PI_PROVIDER", "PI_MODEL"]) assert.equal(e[key], undefined, key);
});

test("spend: the entry's model list goes on every container as PI_ALLOWED_MODELS, and the session model only with a key held, and only a listed one (#1136)", () => {
	const models = Object.freeze(["openrouter/nace-ai/drex-max-v2", "openai/gpt-5.5"]);
	const keyless = env({ models });
	assert.equal(keyless.PI_ALLOWED_MODELS, "openrouter/nace-ai/drex-max-v2,openai/gpt-5.5", "the model guard's own variable, comma-joined");
	assert.deepEqual([keyless.PI_PROVIDER, keyless.PI_MODEL, keyless.PI_MAX_COST_MICROS], [undefined, undefined, "0"], "after a spent hold: the list, no session model, a cap of 0");
	const keyed = env({ models, sessionModel: { provider: "openai", model: "gpt-5.5" }, maxCostMicros: 4_000_000 });
	assert.deepEqual([keyed.PI_PROVIDER, keyed.PI_MODEL, keyed.PI_MAX_COST_MICROS, keyed.PI_ALLOWED_MODELS], ["openai", "gpt-5.5", "4000000", keyless.PI_ALLOWED_MODELS]);
	assert.throws(() => env({ models, sessionModel: { provider: "openai", model: "gpt-4o" } }), /one of the listed models/, "never a session model the list does not hold");
	assert.throws(() => env({ sessionModel: { provider: "openai", model: "gpt-5.5" } }), /one of the listed models/, "nor one with no list");
	assert.throws(() => env({ models: [] }), /list of provider\/model refs/);
	assert.throws(() => env({ models: ["openrouter/a,b"] }), /list of provider\/model refs/, "a comma would split one entry into two");
	assert.equal(env().PI_ALLOWED_MODELS, RESIDENT_NO_MODELS_VALUE, "no models: the one value the runner and every pi child it starts read as no model at all");
	assert.equal(RESIDENT_NO_MODELS_VALUE, NO_MODELS_VALUE, "the runner's own spelling");
	assert.equal(parseAllowedModels({ PI_ALLOWED_MODELS: RESIDENT_NO_MODELS_VALUE }, "PI_ALLOWED_MODELS"), NO_MODELS);
	assert.throws(() => allowedModelsFrom({ PI_ALLOWED_MODELS: RESIDENT_NO_MODELS_VALUE }), /PI_ALLOWED_MODELS/, "never a deployment's list: the worker refuses it at boot");
});

test("spend: the keyless rest of a spent day is told PI_RESIDENT_KEYLESS=1, only with the list, no key, no session model and a cap of 0 (#1136)", () => {
	const models = Object.freeze(["openrouter/nace-ai/drex-max-v2"]);
	const keyless = env({ models, keyless: true });
	assert.deepEqual([keyless.PI_RESIDENT_KEYLESS, keyless.PI_MAX_COST_MICROS, keyless.PI_ALLOWED_MODELS, keyless.PI_PROVIDER], ["1", "0", "openrouter/nace-ai/drex-max-v2", undefined]);
	assert.equal(env({ models }).PI_RESIDENT_KEYLESS, undefined, "absent on every other container");
	assert.throws(() => env({ keyless: true }), /keyless/, "a model-side container only");
	assert.throws(() => env({ models, keyless: true, maxCostMicros: 5 }), /keyless/, "nothing to spend");
	assert.throws(() => env({ models, keyless: true, keys: { OPENROUTER_API_KEY: "sk-test-x" } }), /keyless/, "nothing to spend it with");
	assert.throws(() => env({ models, keyless: true, sessionModel: { provider: "openrouter", model: "nace-ai/drex-max-v2" } }), /keyless/);
	assert.throws(() => env({ models, keyless: "yes" }), /keyless/);
});

test("spend: the venue runner passes the entry's models on every container it builds, and the caller's session model and cap (#1136)", () => {
	const dir = tempDir("resident-runner-models-");
	const entry = { ...validateResidents({ triage: { purpose: "p", image: IMAGE, command: "/triage", folder: "/srv/triage", worker: "mini2", venue: "local", heartbeat: false } }, "t.json").triage, models: Object.freeze(["openrouter/nace-ai/drex-max-v2"]) };
	const seen = [];
	const runner = makeResidentRunner({ venue: "local", bin: "docker", spawnFn: (bin, args) => (seen.push(args), fakeChild()), logsDir: join(dir, "logs"), residentsDir: join(dir, "residents"), options: async () => ({}), hostEnv: {} });
	const options = { user: null, relabel: false, cgroupParent: RESIDENT_CGROUP_PARENT };
	runner.run({ entry, segment: 1, segmentEndMs: SEGMENT_END, maxTurns: 30, options }).kill();
	runner.run({ entry, segment: 2, segmentEndMs: SEGMENT_END, maxTurns: 30, options, sessionModel: { provider: "openrouter", model: "nace-ai/drex-max-v2" }, maxCostMicros: 500_000 }).kill();
	const envOf = (args) => args.flatMap((a, i) => (args[i - 1] === "-e" ? [a] : []));
	assert.ok(envOf(seen[0]).includes("PI_ALLOWED_MODELS=openrouter/nace-ai/drex-max-v2"), "keyless: the list still");
	assert.ok(envOf(seen[0]).includes("PI_MAX_COST_MICROS=0") && !envOf(seen[0]).some((e) => e.startsWith("PI_PROVIDER")));
	assert.ok(["PI_ALLOWED_MODELS=openrouter/nace-ai/drex-max-v2", "PI_PROVIDER=openrouter", "PI_MODEL=nace-ai/drex-max-v2", "PI_MAX_COST_MICROS=500000"].every((e) => envOf(seen[1]).includes(e)), envOf(seen[1]).join(" "));
	assert.throws(() => runner.check({ entry, segmentEndMs: SEGMENT_END, maxTurns: 30, options, sessionModel: { provider: "openai", model: "gpt-5.5" } }), /one of the listed models/, "the check refuses what the run would");
});

/** A fake `docker run` child: records its stdin, emits what the test says on its streams, closes with a code. */
function fakeChild() {
	const child = new EventEmitter();
	child.stdout = new PassThrough();
	child.stderr = new PassThrough();
	child.stdin = new PassThrough();
	child.received = "";
	child.stdin.on("data", (d) => (child.received += d));
	child.kill = (sig) => (child.killed = sig);
	return child;
}
const signedLine = (body, key = KEY) => `${body.slice(0, -1)},"auth":"${createHmac("sha256", key).update(body, "utf8").digest("hex")}"}`;

test("the run: the key down stdin and stdin closed, output to the log at 0600, the signed exit line read and verified against the exit code (#1136)", async () => {
	const dir = tempDir("resident-run-");
	const logPath = join(dir, "residents", "triage.s1.log");
	const children = [];
	const spawnFn = (bin, args, opts) => {
		const child = fakeChild();
		child.bin = bin;
		child.opts = opts;
		children.push(child);
		return child;
	};
	const args = buildResidentRunArgs(spec());
	const handle = runResidentContainer({ bin: "docker", args, env: env(), logPath, spawnFn, mintExitKey: () => KEY, hostEnv: { PATH: "/usr/bin" } });
	const child = children[0];
	assert.equal(child.bin, "docker");
	assert.deepEqual(child.opts.stdio, ["pipe", "pipe", "pipe"]);
	await new Promise((r) => setImmediate(r));
	assert.equal(child.received, `${KEY}\n`, "the key, then EOF");
	assert.ok(child.stdin.writableEnded, "stdin closed at once");
	assert.ok(!args.join(" ").includes(KEY), "never on the argv");
	const body = '{"event":"exit","code":143,"reason":"terminated"}';
	child.stdout.write("hello\n");
	child.stderr.write("a warning\n");
	child.stdout.write(`${signedLine(body)}\n`);
	await new Promise((r) => setImmediate(r));
	child.emit("close", 143, null);
	const result = await handle.done;
	assert.equal(result.code, 143);
	assert.equal(result.verified, true);
	assert.deepEqual(result.line, { event: "exit", code: 143, reason: "terminated" });
	assert.equal(fs.statSync(logPath).mode & 0o777, 0o600);
	assert.match(fs.readFileSync(logPath, "utf8"), /hello\na warning\n/);
	// A line signed with another key, or a code that differs from the container's, is not verified.
	assert.deepEqual(residentExitOf(`${signedLine(body, "x".repeat(64))}\n`, KEY, 143), { line: null, verified: false });
	assert.equal(residentExitOf(`${signedLine(body)}\n`, KEY, 1).verified, false);
});

test("the run's log never passes its cap: past it the file keeps its newest part, and the exit line still comes from stdout's tail (#1136)", async () => {
	const dir = tempDir("resident-cap-");
	const logPath = join(dir, "triage.s2.log");
	let child;
	const handle = runResidentContainer({ bin: "docker", args: buildResidentRunArgs(spec()), env: env(), logPath, spawnFn: () => (child = fakeChild()), mintExitKey: () => KEY, hostEnv: {}, logCap: 4096 });
	for (let i = 0; i < 100; i++) child.stdout.write(`${"x".repeat(99)}\n`);
	const body = '{"event":"exit","code":0,"reason":"command-completed"}';
	child.stdout.write(`${signedLine(body)}\n`);
	await new Promise((r) => setImmediate(r));
	child.emit("close", 0, null);
	const result = await handle.done;
	assert.ok(fs.statSync(logPath).size <= 4096, "never past its cap");
	assert.match(fs.readFileSync(logPath, "utf8"), /command-completed/, "the newest part kept");
	assert.equal(result.verified, true);
});

test("the run refuses an argv that is not its env map, and a child that cannot start answers a null code (#1136)", async () => {
	const dir = tempDir("resident-refuse-");
	const args = buildResidentRunArgs(spec());
	assert.throws(() => runResidentContainer({ bin: "docker", args, env: env({ maxTurns: 31 }), logPath: join(dir, "a.log"), spawnFn: () => assert.fail("never spawned") }), /refusing an argv/);
	const handle = runResidentContainer({ bin: "docker", args, env: env(), logPath: join(dir, "b.log"), spawnFn: () => {
		throw Object.assign(new Error("no docker"), { code: "ENOENT" });
	}, hostEnv: {} });
	assert.deepEqual(await handle.done, { code: null, line: null, verified: false, error: "ENOENT" });
});

test("the runtime steps: listings anchored to the resident namespace, a stop that is SIGTERM, a grace, then rm -f, and only of a resident's name (#1136)", async () => {
	const steps = [];
	const step = async (bin, args, opts) => {
		steps.push([bin, args, opts?.timeoutMs ?? null]);
		if (args[0] === "ps") return { code: 0, stdout: "pi-job-1\npi-sandbox-2\nnot-pi-resident-x\npi-resident-triage\npi-resident-pi-x\n" };
		if (args[0] === "network") return { code: 0, stdout: "pi-resident-triage-net\npi-job-1-net\npi-resident-x\n" };
		return { code: 0, stdout: "" };
	};
	assert.deepEqual(await listResidentContainers({ step, bin: "podman" }), [{ container: "pi-resident-triage", name: "triage" }]);
	assert.deepEqual(steps[0].slice(0, 2), ["podman", ["ps", "-a", "--filter", "name=pi-resident-", "--format", "{{.Names}}"]]);
	assert.deepEqual(await listResidentNetworks({ step, bin: "docker" }), [{ network: "pi-resident-triage-net", name: "triage" }]);
	steps.length = 0;
	assert.deepEqual(await stopResidentContainer({ step, bin: "docker", container: "pi-resident-triage" }), { stopped: true });
	assert.deepEqual(steps.map(([, a]) => a), [["stop", "-t", "30", "pi-resident-triage"], ["rm", "-f", "pi-resident-triage"]]);
	assert.equal(steps[0][2], 45_000, "the stop's bound covers its grace");
	await assert.rejects(stopResidentContainer({ step, bin: "docker", container: "pi-job-1" }), /not a resident container/);
	await assert.rejects(listResidentContainers({ step: async () => ({ code: null, stdout: "" }), bin: "docker" }), /did not answer/);
});

test("the venue runner builds the container from the entry: its folder at /state, its per-resident folders, the log beside its record (#1136)", async () => {
	const dir = tempDir("resident-runner-");
	const entry = validateResidents({ triage: { purpose: "p", image: IMAGE, command: "/triage", folder: "/srv/triage", worker: "mini2", venue: "local", heartbeat: false } }, "t.json").triage;
	let seen;
	const runner = makeResidentRunner({ venue: "local", bin: "docker", spawnFn: (bin, args) => ((seen = args), fakeChild()), logsDir: join(dir, "logs"), residentsDir: join(dir, "residents"), options: async () => ({}), hostEnv: {} });
	const handle = runner.run({ entry, segment: 7, segmentEndMs: SEGMENT_END, maxTurns: 30, options: { user: null, relabel: false, cgroupParent: RESIDENT_CGROUP_PARENT } });
	assert.deepEqual(mountsOf(seen), ["/srv/triage:/state", `${join(dir, "residents", "triage", "heartbeat")}:/run/pi-dispatch/heartbeat`, `${join(dir, "residents", "triage", "feed")}:/feed:ro`]);
	assert.ok(!seen.some((a) => a.startsWith("PI_RESIDENT_HEARTBEAT")), "heartbeat: false sends no beat path");
	assert.ok(fs.existsSync(join(dir, "logs", "residents", "triage.s7.log")));
	handle.kill();
	assert.throws(() => makeResidentRunner({ venue: "local", bin: "podman", options: async () => ({}) }), /local runs docker/);
});

test("spend: the provider keys go bare on the argv, each value only in the runtime client's environment, never on the argv; a key off the rule is refused (#1136)", () => {
	const dir = tempDir("resident-runner-keys-");
	const entry = { ...validateResidents({ triage: { purpose: "p", image: IMAGE, command: "/triage", folder: "/srv/triage", worker: "mini2", venue: "local", heartbeat: false } }, "t.json").triage, models: Object.freeze(["openrouter/nace-ai/drex-max-v2"]) };
	const seen = [];
	const runner = makeResidentRunner({ venue: "local", bin: "docker", spawnFn: (bin, args, opts) => (seen.push({ args, env: opts.env }), fakeChild()), logsDir: join(dir, "logs"), residentsDir: join(dir, "residents"), options: async () => ({}), hostEnv: { PATH: "/usr/bin", OPENROUTER_API_KEY: "sk-test-host-value" } });
	const options = { user: null, relabel: false, cgroupParent: RESIDENT_CGROUP_PARENT };
	runner.run({ entry, segment: 1, segmentEndMs: SEGMENT_END, maxTurns: 30, options, maxCostMicros: 500_000, keys: { OPENROUTER_API_KEY: "sk-test-start-1" } }).kill();
	runner.run({ entry, segment: 2, segmentEndMs: SEGMENT_END, maxTurns: 30, options, maxCostMicros: 500_000, keys: { OPENROUTER_API_KEY: "sk-test-start-2" } }).kill();
	const at = seen[0].args.indexOf("OPENROUTER_API_KEY");
	assert.equal(seen[0].args[at - 1], "-e", "a bare -e NAME");
	assert.ok(!seen[0].args.join(" ").includes("sk-test-start-1"), "never the value on the argv");
	assert.equal(seen[0].env.OPENROUTER_API_KEY, "sk-test-start-1", "the value in the client's environment, the host's never standing in");
	assert.equal(seen[1].env.OPENROUTER_API_KEY, "sk-test-start-2", "each start's own value");
	for (const keys of [{ PI_MAX_COST_MICROS: "9" }, { "BAD NAME": "x" }, { OPENROUTER_API_KEY: "" }, { HTTPS_PROXY: "x" }, []]) assert.throws(() => env({ keys }), /keys? is/, JSON.stringify(keys));
	assert.equal(env({ keys: { PI_DISPATCH_KEYLESS: "keyless" } }).PI_DISPATCH_KEYLESS, "keyless", "a keyless endpoint's fixed variable is a key too");
	runner.run({ entry, segment: 3, segmentEndMs: SEGMENT_END, maxTurns: 30, options, modelsFile: join(dir, "residents", "triage", "models.json") }).kill();
	assert.ok(mountsOf(seen[2].args).includes(`${join(dir, "residents", "triage", "models.json")}:/opt/pi-global/models.json:ro`), "the caller's copy, mounted by the venue runner");
});

test("spend: the per-resident models.json copy is mounted read-only as a file where a job's overlay puts it, relabelled as the worker's own, and only when there is one (#1136)", () => {
	const plain = buildResidentRunArgs(spec());
	assert.ok(!mountsOf(plain).some((m) => m.includes("/opt/pi-global")), "no copy, no mount");
	const withCopy = buildResidentRunArgs(spec({ mounts: { ...spec().mounts, models: "/var/r/triage/models.json" } }));
	assert.ok(mountsOf(withCopy).includes("/var/r/triage/models.json:/opt/pi-global/models.json:ro"));
	const relabelled = buildResidentRunArgs(spec({ relabel: true, mounts: { ...spec().mounts, models: "/var/r/triage/models.json" } }));
	assert.ok(mountsOf(relabelled).includes("/var/r/triage/models.json:/opt/pi-global/models.json:ro,Z"));
	assert.throws(() => buildResidentRunArgs(spec({ mounts: { ...spec().mounts, models: "relative/models.json" } })), /refusing models/);
});

test("the pages outlet: an entry with pages gets its own folder read-write at /pages, relabelled as the worker's own; one without gets no such mount (#1162)", () => {
	const dir = tempDir("resident-runner-pages-");
	const base = { purpose: "p", image: IMAGE, command: "/triage", folder: "/srv/triage", worker: "mini2", venue: "local", heartbeat: false };
	const seen = [];
	const runner = makeResidentRunner({ venue: "local", bin: "docker", spawnFn: (bin, args) => (seen.push(args), fakeChild()), logsDir: join(dir, "logs"), residentsDir: join(dir, "residents"), options: async () => ({}), hostEnv: {} });
	const run = (entry, relabel) => runner.run({ entry, segment: seen.length + 1, segmentEndMs: SEGMENT_END, maxTurns: 30, options: { user: null, relabel, cgroupParent: RESIDENT_CGROUP_PARENT } }).kill();
	run(validateResidents({ triage: { ...base, pages: { maxFiles: 10 } } }, "t.json").triage, false);
	run(validateResidents({ triage: { ...base, pages: {} } }, "t.json").triage, true);
	run(validateResidents({ triage: base }, "t.json").triage, false);
	assert.ok(mountsOf(seen[0]).includes(`${join(dir, "residents", "triage", "pages")}:/pages`), "read-write: no ro");
	assert.ok(mountsOf(seen[1]).includes(`${join(dir, "residents", "triage", "pages")}:/pages:Z`), "the worker's own folder carries the relabel");
	assert.ok(!mountsOf(seen[2]).some((m) => m.includes("/pages")), "no pages, no mount");
	assert.equal(RESIDENT_MOUNTS.pages, "/pages");
	assert.throws(() => buildResidentRunArgs(spec({ mounts: { ...spec().mounts, pages: "rel/pages" } })), /refusing pages/);
});

test("the inbox: an entry with pages gets its own folder read-only at /inbox (its questions' answers, #1166, and its pins' answer, #1192), relabelled as the worker's own; one without pages gets no such mount", () => {
	const dir = tempDir("resident-runner-inbox-");
	const base = { purpose: "p", image: IMAGE, command: "/triage", folder: "/srv/triage", worker: "mini2", venue: "local", heartbeat: false };
	const seen = [];
	const runner = makeResidentRunner({ venue: "local", bin: "docker", spawnFn: (bin, args) => (seen.push(args), fakeChild()), logsDir: join(dir, "logs"), residentsDir: join(dir, "residents"), options: async () => ({}), hostEnv: {} });
	const run = (entry, relabel) => runner.run({ entry, segment: seen.length + 1, segmentEndMs: SEGMENT_END, maxTurns: 30, options: { user: null, relabel, cgroupParent: RESIDENT_CGROUP_PARENT } }).kill();
	run(validateResidents({ triage: { ...base, pages: { questions: true } } }, "t.json").triage, false);
	run(validateResidents({ triage: { ...base, pages: { questions: true } } }, "t.json").triage, true);
	run(validateResidents({ triage: { ...base, pages: { questions: false } } }, "t.json").triage, false);
	run(validateResidents({ triage: { ...base, pages: {} } }, "t.json").triage, false);
	run(validateResidents({ triage: base }, "t.json").triage, false);
	const inbox = join(dir, "residents", "triage", "inbox");
	assert.ok(mountsOf(seen[0]).includes(`${inbox}:/inbox:ro`), "read-only");
	assert.ok(mountsOf(seen[1]).includes(`${inbox}:/inbox:ro,Z`), "the worker's own folder carries the relabel");
	assert.ok(mountsOf(seen[0]).includes(`${join(dir, "residents", "triage", "pages")}:/pages`), "beside its pages");
	for (const args of seen.slice(2, 4)) assert.ok(mountsOf(args).includes(`${inbox}:/inbox:ro`), "pages without questions: the pins' answer comes here (#1192)");
	assert.ok(!mountsOf(seen[4]).some((m) => m.includes("/inbox")), "no pages, no mount");
	assert.ok(!mountsOf(seen[0]).some((m) => m.includes("inbox.seq")), "the counter file beside it is never mounted");
	assert.ok(!mountsOf(seen[0]).some((m) => m.startsWith(`${inbox}:/state`) || m.endsWith(":/state/inbox")), "never under /state");
	assert.equal(RESIDENT_MOUNTS.inbox, "/inbox");
	assert.throws(() => buildResidentRunArgs(spec({ mounts: { ...spec().mounts, inbox: "rel/inbox" } })), /refusing inbox/);
});

test("an entry that declares messages runs with PI_RESIDENT_MESSAGES=1 and its inbox mounted read-only, where its messages land in inbox/messages; its counter is never mounted (#1266)", () => {
	const dir = tempDir("resident-runner-messages-");
	const base = { purpose: "p", image: IMAGE, command: "/triage", folder: "/srv/triage", worker: "mini2", venue: "local", heartbeat: false, pages: {} };
	const seen = [];
	const runner = makeResidentRunner({ venue: "local", bin: "docker", spawnFn: (bin, args) => (seen.push(args), fakeChild()), logsDir: join(dir, "logs"), residentsDir: join(dir, "residents"), options: async () => ({}), hostEnv: {} });
	const run = (entry) => runner.run({ entry, segment: seen.length + 1, segmentEndMs: SEGMENT_END, maxTurns: 30, options: { user: null, relabel: false, cgroupParent: RESIDENT_CGROUP_PARENT } }).kill();
	run(validateResidents({ triage: { ...base, messages: { people: true } } }, "t.json").triage);
	run(validateResidents({ triage: { ...base, messages: { people: false } } }, "t.json").triage);
	const envOf = (args) => args.flatMap((a, i) => (args[i - 1] === "-e" ? [a] : []));
	// Passed as PI_RESIDENT_QUESTIONS is, by name, its value "1" from the client's environment.
	assert.ok(envOf(seen[0]).some((e) => e === "PI_RESIDENT_MESSAGES" || e === "PI_RESIDENT_MESSAGES=1"), envOf(seen[0]).join(" "));
	assert.ok(!envOf(seen[1]).some((e) => e.startsWith("PI_RESIDENT_MESSAGES")), "people: false grants nothing, so the entry has no messages");
	const inbox = join(dir, "residents", "triage", "inbox");
	assert.ok(mountsOf(seen[0]).includes(`${inbox}:/inbox:ro`));
	assert.ok(!mountsOf(seen[0]).some((m) => m.includes("messages.seq")), "the counter beside the inbox is never mounted");
});

test("an entry whose worker reads items for it runs with PI_RESIDENT_FORGE_READ=1 and no forge token: not in its env, its argv or a mount, whatever the worker holds (#1263)", () => {
	const dir = tempDir("resident-runner-forge-read-");
	const token = "ghs_workerOwnInstallationToken0123456789";
	const base = { purpose: "p", image: IMAGE, command: "/triage", folder: "/srv/triage", worker: "mini2", venue: "local", heartbeat: false, pages: {}, reads: { repos: ["github:acme/api"] } };
	const seen = [];
	// The worker's own process holds its forge credentials; none of them may reach the container.
	const hostEnv = { GITHUB_TOKEN: token, GH_TOKEN: token, GITLAB_TOKEN: token, FORGEJO_TOKEN: token, AZURE_DEVOPS_TOKEN: token, PATH: "/usr/bin" };
	const runner = makeResidentRunner({ venue: "local", bin: "docker", spawnFn: (bin, args, opts) => (seen.push({ args, env: opts?.env ?? {} }), fakeChild()), logsDir: join(dir, "logs"), residentsDir: join(dir, "residents"), options: async () => ({}), hostEnv });
	const run = (entry) => runner.run({ entry, segment: seen.length + 1, segmentEndMs: SEGMENT_END, maxTurns: 30, options: { user: null, relabel: false, cgroupParent: RESIDENT_CGROUP_PARENT } }).kill();
	run(validateResidents({ triage: { ...base, forgeRead: true } }, "t.json").triage);
	run(validateResidents({ triage: base }, "t.json").triage);
	const envOf = (args) => args.flatMap((a, i) => (args[i - 1] === "-e" ? [a] : []));
	const names = envOf(seen[0].args).map((e) => e.split("=")[0]);
	assert.ok(names.includes("PI_RESIDENT_FORGE_READ"), names.join(" "));
	assert.equal(seen[0].env.PI_RESIDENT_FORGE_READ ?? envOf(seen[0].args).find((e) => e.startsWith("PI_RESIDENT_FORGE_READ="))?.split("=")[1], "1");
	assert.ok(!envOf(seen[1].args).some((e) => e.startsWith("PI_RESIDENT_FORGE_READ")), "without forgeRead, no flag");
	for (const { args, env } of seen) {
		assert.ok(!args.join("\n").includes(token), "no token in the argv");
		const passed = envOf(args).map((e) => e.split("=")[0]);
		for (const name of passed) assert.notEqual(env[name], token, `${name} carries no token`);
		assert.ok(!passed.some((name) => /TOKEN|^GH_|GITHUB|GITLAB|FORGEJO|AZURE/.test(name)), passed.join(" "));
		assert.ok(!mountsOf(args).some((m) => m.includes("credentials")), "no credential drop is mounted for a model side");
	}
	// residentEnv refuses the flag beside a writer's token or on the fleet chat.
	assert.throws(() => residentEnv({ name: "triage", command: "/triage", heartbeat: false, segmentEndMs: SEGMENT_END, maxTurns: 30, forgeToken: token, forgeRead: true }), /forgeRead/);
	assert.throws(() => residentEnv({ name: "triage", command: "/triage", heartbeat: false, segmentEndMs: SEGMENT_END, maxTurns: 30, forgeRead: "yes" }), /forgeRead/);
	assert.equal(residentEnv({ name: "triage", command: "/triage", heartbeat: false, segmentEndMs: SEGMENT_END, maxTurns: 30, forgeRead: true }).PI_RESIDENT_FORGE_READ, "1");
});

test("an entry with proposeNotes runs with PI_RESIDENT_PROPOSE_NOTES=1, never a job's flag, and one without has neither (#1317)", () => {
	const dir = tempDir("resident-runner-notes-");
	const base = { purpose: "p", image: IMAGE, command: "/triage", folder: "/srv/triage", worker: "mini2", venue: "local", heartbeat: false, pages: {}, project: "web" };
	const flags = [{ ...base, proposeNotes: true }, base].map((entry) => {
		let seen = null;
		const runner = makeResidentRunner({ venue: "local", bin: "docker", spawnFn: (bin, args, opts) => (seen = { args, env: opts?.env ?? {} }, fakeChild()), logsDir: join(dir, "logs"), residentsDir: join(dir, "residents"), options: async () => ({}), hostEnv: { PATH: "/usr/bin" } });
		runner.run({ entry: validateResidents({ triage: entry }, "t.json").triage, segment: 1, segmentEndMs: SEGMENT_END, maxTurns: 30, options: { user: null, relabel: false, cgroupParent: RESIDENT_CGROUP_PARENT } }).kill();
		return seen.args.filter((arg, i) => seen.args[i - 1] === "-e" && arg.includes("PROPOSE_NOTES")).map((arg) => [arg.split("=")[0], seen.env[arg] ?? arg.split("=")[1]]);
	});
	assert.deepEqual(flags, [[["PI_RESIDENT_PROPOSE_NOTES", "1"]], []]);
	const env = { name: "triage", command: "/triage", heartbeat: false, segmentEndMs: SEGMENT_END, maxTurns: 30 };
	assert.throws(() => residentEnv({ ...env, proposeNotes: "yes" }), /proposeNotes/);
	assert.throws(() => residentEnv({ ...env, command: "/fleet-chat", models: ["a/b"], fleetChat: true, proposeNotes: true }), /proposeNotes/);
});

test("every mount a resident's container gets but its models file is one the runner reads no configuration from: the worker's mounts and the runner's roots agree (#1162)", () => {
	for (const [field, path] of Object.entries(RESIDENT_MOUNTS)) {
		if (field === "models") continue;
		assert.ok(RESIDENT_MOUNT_ROOTS.some((root) => path === root || path.startsWith(`${root}/`)), `${field} (${path}) is under one of the runner's mount roots`);
	}
});

test("the writer side: its token bare as GH_TOKEN and GITHUB_TOKEN with PI_CREDENTIAL_REFRESH, its drop and file secrets mounted read-only, never a value on the argv (#1136)", () => {
	const dir = tempDir("resident-runner-writer-");
	const entry = validateResidents({ labeler: { purpose: "p", image: IMAGE, command: "/label", folder: "/srv/labeler", worker: "mini2", venue: "local", heartbeat: false, forge: { profile: "acme-labeler-app", host: "github.com" }, secretFiles: { DEPLOY_KEY: "op://ci/deploy" } } }, "t.json").labeler;
	const seen = [];
	const runner = makeResidentRunner({ venue: "local", bin: "docker", spawnFn: (bin, args, opts) => (seen.push({ args, env: opts.env }), fakeChild()), logsDir: join(dir, "logs"), residentsDir: join(dir, "residents"), options: async () => ({}), hostEnv: { PATH: "/usr/bin", GH_TOKEN: "ghs_host_value_never_used" } });
	const options = { user: null, relabel: true, cgroupParent: RESIDENT_CGROUP_PARENT };
	runner.run({ entry, segment: 1, segmentEndMs: SEGMENT_END, maxTurns: 30, options, forgeToken: "ghs_renewable_token_012345" }).kill();
	const { args, env: clientEnv } = seen[0];
	for (const name of ["GH_TOKEN", "GITHUB_TOKEN"]) {
		assert.equal(args[args.indexOf(name) - 1], "-e", `${name} is a bare -e NAME`);
		assert.equal(clientEnv[name], "ghs_renewable_token_012345", "its value only in the client's environment, the host's never standing in");
	}
	assert.ok(!args.join(" ").includes("ghs_renewable_token_012345"), "never the token on the argv");
	assert.ok(args.includes("PI_CREDENTIAL_REFRESH=1") || (args[args.indexOf("PI_CREDENTIAL_REFRESH") - 1] === "-e" && clientEnv.PI_CREDENTIAL_REFRESH === "1"), "the runner is told to read the drop");
	assert.equal(clientEnv.DEPLOY_KEY ?? args.find((a) => a.startsWith("DEPLOY_KEY=")), clientEnv.DEPLOY_KEY ? "/run/secrets/DEPLOY_KEY" : "DEPLOY_KEY=/run/secrets/DEPLOY_KEY", "a file secret's variable holds its path, never its value");
	assert.ok(args.includes("PI_SECRET_FILES=DEPLOY_KEY"));
	const mounts = mountsOf(args);
	assert.ok(mounts.includes(`${join(dir, "residents", "labeler", "credentials")}:/run/pi-dispatch/credentials:ro,Z`), "the drop, read-only, relabelled as the worker's own");
	assert.ok(mounts.includes(`${join(dir, "residents", "labeler", "secret-files")}:/run/secrets:ro,Z`), "the file secrets, read-only");
	assert.throws(() => runner.run({ entry, segment: 2, segmentEndMs: SEGMENT_END, maxTurns: 30, options }), /starts with its forge token/, "a writer never starts without the credential its entry grants");
	assert.doesNotThrow(() => runner.check({ entry, segmentEndMs: SEGMENT_END, maxTurns: 30, options }), "check builds the same mounts before a token exists");
	// A writer without file secrets gets no /run/secrets mount and no list.
	const plainWriter = validateResidents({ labeler: { purpose: "p", image: IMAGE, command: "/label", folder: "/srv/labeler", worker: "mini2", venue: "local", forge: { profile: "acme-labeler-app", host: "github.com" } } }, "t.json").labeler;
	runner.run({ entry: plainWriter, segment: 3, segmentEndMs: SEGMENT_END, maxTurns: 30, options, forgeToken: "ghs_renewable_token_012345" }).kill();
	assert.ok(!mountsOf(seen[1].args).some((m) => m.includes("/run/secrets")) && !seen[1].args.some((a) => a.startsWith("PI_SECRET_FILES")));
});

test("the either/or rule in the env map: a forge token or file secrets never beside a provider key or a model list (#1136)", () => {
	assert.equal(env({ forgeToken: "ghs_renewable_token_012345" }).GH_TOKEN, "ghs_renewable_token_012345");
	assert.throws(() => env({ forgeToken: "ghs_renewable_token_012345", keys: { OPENROUTER_API_KEY: "sk-test-x" } }), /never both/);
	assert.throws(() => env({ forgeToken: "ghs_renewable_token_012345", models: ["openrouter/nace-ai/drex-max-v2"] }), /never both/);
	assert.throws(() => env({ secretFileNames: ["DEPLOY_KEY"], models: ["openrouter/nace-ai/drex-max-v2"] }), /never both/);
	for (const forgeToken of ["", "short", "ghs_with space", 7]) assert.throws(() => env({ forgeToken }), /forgeToken/, String(forgeToken));
	for (const secretFileNames of [["GH_TOKEN"], ["PI_X"], ["HOME"], ["HTTPS_PROXY"], ["a", "A"], ["bad name"]]) assert.throws(() => env({ secretFileNames }), /secretFileNames/, JSON.stringify(secretFileNames));
});

test("the Assistant's container: stdin-frames and PI_FLEET_CHAT in its env, its key as frame 1 with stdin kept open, frames out, records to the relay and the rest to the log (#1191)", async () => {
	const runnerChat = await import("../../image/runner/src/fleet-chat.mjs");
	const steer = await import("../../image/runner/src/steer-frames.mjs");
	const HEX = "3e".repeat(32);
	const chatEnv = env({ command: "/fleet-chat", models: ["anthropic/claude-sonnet-5-5"], sessionModel: { provider: "anthropic", model: "claude-sonnet-5-5" }, keys: { ANTHROPIC_API_KEY: "sk-test" }, maxCostMicros: 3_000_000, fleetChat: true });
	assert.deepEqual([chatEnv.PI_EXIT_AUTH, chatEnv.PI_FLEET_CHAT, chatEnv.PI_COMMAND], ["stdin-frames", "1", "fleet-chat"]);
	assert.equal(env().PI_FLEET_CHAT, undefined, "only the Assistant's");
	assert.equal(residentEnv({ name: "triage", command: "/desk board", heartbeat: { missedAfterSeconds: 60 }, segmentEndMs: SEGMENT_END, maxTurns: 30, questions: true }).PI_RESIDENT_QUESTIONS, "1", "a page that may ask (#1193)");
	assert.equal(env().PI_RESIDENT_QUESTIONS, undefined);
	// Issue #1462: and the newest page version its worker reads, 2, which may ask for a To do; none where its page asks nothing.
	assert.equal(residentEnv({ name: "triage", command: "/desk board", heartbeat: { missedAfterSeconds: 60 }, segmentEndMs: SEGMENT_END, maxTurns: 30, questions: true }).PI_RESIDENT_PAGE_VERSION, "3");
	assert.equal(env().PI_RESIDENT_PAGE_VERSION, undefined);
	// Issue #1266: an entry that declares messages tells its runner so, and one without says nothing.
	assert.equal(residentEnv({ name: "triage", command: "/desk board", heartbeat: { missedAfterSeconds: 60 }, segmentEndMs: SEGMENT_END, maxTurns: 30, messages: true }).PI_RESIDENT_MESSAGES, "1");
	assert.equal(env().PI_RESIDENT_MESSAGES, undefined);
	assert.throws(() => residentEnv({ name: "triage", command: "/desk board", heartbeat: { missedAfterSeconds: 60 }, segmentEndMs: SEGMENT_END, maxTurns: 30, messages: "yes" }), /messages says/);
	assert.throws(() => env({ fleetChat: true }), /fleetChat is a model side running \/fleet-chat/);
	assert.throws(() => env({ command: "/fleet-chat", fleetChat: true }), /fleetChat is a model side/, "no models, no Assistant");
	const dir = tempDir("resident-chat-");
	const logPath = join(dir, "fleet-chat.s1.log");
	let child;
	const raw = [];
	const handle = runResidentContainer({ bin: "docker", args: buildResidentRunArgs(spec({ name: "fleet-chat", env: chatEnv })), env: chatEnv, logPath, spawnFn: () => { child = fakeChild(); child.stdin.on("data", (d) => raw.push(Buffer.from(d))); return child; }, mintExitKey: () => HEX, hostEnv: {}, chat: true });
	await new Promise((r) => setImmediate(r));
	assert.equal(child.stdin.writableEnded, false, "stdin stays open for the frames");
	const first = Buffer.concat(raw);
	let at = 0;
	const keyRead = steer.readKeyFrame({ read: (fd, buf, off, len) => { const n = Math.min(len, first.length - at); first.copy(buf, off, at, at + n); at += n; return n; } });
	assert.equal(keyRead.key, HEX, "frame 1 is the key, as the supervisor reads it");
	assert.equal(keyRead.bytes.length, first.length, "and nothing after it yet");
	// A frame the worker sends is one the runner's decoder takes, its budget counting the key frame.
	const frames = [];
	const dec = runnerChat.createChatFrameDecoder({ key: HEX, consumed: keyRead.bytes.length, onFrame: (f) => frames.push(f) });
	raw.length = 0;
	assert.equal(handle.chat.send({ t: "turn", turn: "t0000001", conv: "c0000001", text: "hi" }), true);
	await new Promise((r) => setImmediate(r));
	dec.push(Buffer.concat(raw));
	assert.deepEqual(frames.map((f) => [f.seq, f.t, f.text]), [[1, "turn", "hi"]]);
	// Records before the relay listens are held, then handed over; the resident's own lines go to the log alone.
	const rec = runnerChat.createChatRecorder({ key: HEX, write: (l) => child.stderr.write(l) });
	child.stderr.write("pi says hello\n");
	rec.send("ready", {});
	await new Promise((r) => setImmediate(r));
	const got = [];
	handle.chat.listen((r) => got.push(r));
	rec.send("done", { turn: "t0000001", conv: "c0000001", message: { parts: [{ type: "text", text: "secret words of a conversation" }] }, usage: null, saved: true });
	await new Promise((r) => setImmediate(r));
	assert.deepEqual(got.map((r) => r.type), ["ready", "done"]);
	handle.chat.close();
	assert.ok(child.stdin.writableEnded);
	child.emit("close", 0, null);
	await handle.done;
	const log = fs.readFileSync(logPath, "utf8");
	assert.match(log, /pi says hello/);
	assert.ok(!log.includes("pifc") && !log.includes("secret words"), "no record and none of a conversation's words in the log");
});

test("a subscription session's env and mounts: each token a bare -e, the closed metadata, renewal on, the allowance for a notional one, its drop and its adapter's folder read-only, never with a forge token or keyless (#1218)", () => {
	const snapshot = { provider: "anthropic", connectionId: "claude-main", adapter: "pi-anthropic-oauth@0.3.11", generation: 3, expiresAt: 3_600_000, deadlineAt: 1_800_000, root: "/opt/pi-global/packages/pi-anthropic-oauth-0.3.11", digest: "a".repeat(64), env: { ANTHROPIC_OAUTH_TOKEN: "sk-ant-oat-lease-1" }, notional: true };
	const base = { name: "triage", command: "/fleet-chat", heartbeat: false, segmentEndMs: 1_800_000_000_000, maxTurns: 30, maxCostMicros: 2_000_000, models: ["anthropic/claude-sonnet-5-5"], sessionModel: { provider: "anthropic", model: "claude-sonnet-5-5" } };
	const env = residentEnv({ ...base, subscriptions: [snapshot], allowanceMicros: 2_000_000 });
	assert.equal(env.ANTHROPIC_OAUTH_TOKEN, "sk-ant-oat-lease-1");
	assert.equal(env.PI_CREDENTIAL_REFRESH, "1");
	assert.equal(env.PI_SUBSCRIPTION_ALLOWANCE_MICROS, "2000000");
	assert.deepEqual(JSON.parse(env.PI_SUBSCRIPTION_AUTH), [{ provider: "anthropic", connectionId: "claude-main", adapter: "pi-anthropic-oauth@0.3.11", generation: 3, expiresAt: 3_600_000, deadlineAt: 1_800_000, root: snapshot.root, digest: snapshot.digest, notional: true }], "metadata only, never the token");
	assert.ok(!JSON.stringify(JSON.parse(env.PI_SUBSCRIPTION_AUTH)).includes("sk-ant-oat"));
	assert.equal(residentEnv({ ...base, subscriptions: [snapshot] }).PI_SUBSCRIPTION_ALLOWANCE_MICROS, undefined, "a paid connection's calls count against the cap");
	assert.throws(() => residentEnv({ ...base, subscriptions: [snapshot], forgeToken: "ghs_0123456789abcdef" }), /never both|model login/);
	assert.throws(() => residentEnv({ ...base, subscriptions: [snapshot], keyless: true, maxCostMicros: 0, sessionModel: null }), /model login|keyless/);
	assert.throws(() => residentEnv({ ...base, allowanceMicros: 5 }), /allowance/);
	assert.throws(() => residentEnv({ ...base, subscriptions: [{ ...snapshot, env: { PI_SNEAKY: "x" } }] }), /subscription token/);
	// Issue #1397: a Google AI Ultra plan session gets its day hold's rest as the allowance too, which its runner counts the
	// plan's calls against at the Gemini API list price; its token rides in the route's own variable.
	const plan = { provider: "google-ai-ultra", connectionId: "ultra", adapter: "google-ai-ultra", generation: 1, expiresAt: 3_600_000, deadlineAt: 1_800_000, env: { PI_DISPATCH_GOOGLE_AI_ULTRA_TOKEN: "ya29.lease-1-google-access" }, notional: true };
	const planEnv = residentEnv({ ...base, models: ["google-ai-ultra/gemini-4-hydrogen"], sessionModel: { provider: "google-ai-ultra", model: "gemini-4-hydrogen" }, subscriptions: [plan], allowanceMicros: 2_000_000 });
	assert.deepEqual([planEnv.PI_DISPATCH_GOOGLE_AI_ULTRA_TOKEN, planEnv.PI_SUBSCRIPTION_ALLOWANCE_MICROS], ["ya29.lease-1-google-access", "2000000"]);
	assert.ok(!planEnv.PI_SUBSCRIPTION_AUTH.includes("ya29."), "metadata only, never the token");
	const args = buildResidentRunArgs({ bin: "docker", name: "triage", image: `pi-job@sha256:${"b".repeat(64)}`, memMiB: 1024, cpuCenti: 50, mounts: { state: "/srv/triage", heartbeat: "/r/triage/heartbeat", feed: "/r/triage/feed", credentials: "/r/triage/credentials", adapters: [{ host: "/srv/pi-global/packages/pi-anthropic-oauth-0.3.11", container: snapshot.root }] }, env });
	assert.ok(args.includes(`/r/triage/credentials:${RESIDENT_MOUNTS.credentials}:ro`));
	assert.ok(args.includes(`/srv/pi-global/packages/pi-anthropic-oauth-0.3.11:${snapshot.root}:ro`), "only the adapter's own folder, read-only");
	assert.ok(!args.some((a) => a.includes("/opt/pi-global:")), "never the whole overlay");
	assert.ok(args.includes("ANTHROPIC_OAUTH_TOKEN") && !args.some((a) => a.includes("sk-ant-oat")), "the token rides the client env, never the argv");
	assert.throws(() => buildResidentRunArgs({ bin: "docker", name: "triage", image: `pi-job@sha256:${"b".repeat(64)}`, memMiB: 1024, cpuCenti: 50, mounts: { state: "/srv/triage", heartbeat: "/h", feed: "/f", adapters: [{ host: "/x", container: "/opt/pi-global/../etc" }] }, env }), /adapter mount/);
});

test("a desk mounts its starter's desk/ folder read-only at /starter, never relabelled, and nothing else of the starter (#1193)", () => {
	const args = buildResidentRunArgs(spec({ relabel: true, mounts: { state: "/srv/triage", heartbeat: "/var/r/triage/heartbeat", feed: "/var/r/triage/feed", starter: "/srv/deploy/starters/dev-team/desk" } }));
	assert.ok(args.includes("/srv/deploy/starters/dev-team/desk:/starter:ro"), args.join(" "));
	assert.equal(args.filter((a) => a.includes("/starters/")).length, 1);
	assert.equal(buildResidentRunArgs(spec()).some((a) => a.endsWith(":/starter:ro")), false, "an entry that is not a desk mounts none");
	assert.throws(() => buildResidentRunArgs(spec({ mounts: { state: "/srv/triage", heartbeat: "/h", feed: "/f", starter: "relative/desk" } })));
	const dir = tempDir("starter-desk-");
	assert.equal(starterDeskReady(dir, "dev-team"), false);
	fs.mkdirSync(join(dir, "dev-team", "desk"), { recursive: true });
	assert.equal(starterDeskReady(dir, "dev-team"), true);
	fs.symlinkSync(join(dir, "dev-team"), join(dir, "linked"));
	assert.equal(starterDeskReady(dir, "linked"), false, "a starter folder that is a link is no desk");
	assert.equal(starterDeskReady(dir, "../dev-team"), false);
	assert.equal(starterDeskPath(startersDirOf("/srv/deploy/triggers.json"), "dev-team"), "/srv/deploy/starters/dev-team/desk");
});
