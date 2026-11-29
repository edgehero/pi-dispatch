import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { EventEmitter } from "node:events";
import * as fs from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { tempDir } from "./helpers/temp-dir.mjs";
import { ISOLATION_FLAGS, PODMAN_PINNED_FLAGS } from "../src/docker-run.mjs";
import { RESIDENT_CGROUP_PARENT, RESIDENT_DOCKER_LOG_FLAGS, buildResidentRunArgs, listResidentContainers, listResidentNetworks, makeResidentRunner, residentEnv, residentExitOf, runResidentContainer, stopResidentContainer } from "../src/resident-container.mjs";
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
		{ HTTPS_PROXY: "http://pi-dispatch-egress-proxy:3128", PI_RESIDENT: "1", PI_RESIDENT_NAME: "triage", PI_RESIDENT_HEARTBEAT: "/run/pi-dispatch/heartbeat/beat", PI_RESIDENT_SEGMENT_END_MS: String(SEGMENT_END), PI_COMMAND: "triage --watch", PI_MAX_TURNS: "30", PI_MAX_COST_MICROS: "0", PI_EXIT_AUTH: "stdin", PI_JOB_ID: "pi-resident-triage", PI_OFFLINE: "1" },
	);
	assert.equal(env({ heartbeat: false }).PI_RESIDENT_HEARTBEAT, undefined, "no heartbeat, no beat path");
	assert.equal(env({ user: "1000:1000" }).HOME, "/home/pi", "a job user takes the image's home, as a job does");
	for (const key of ["PI_JOB_IDLE_MS", "PI_JOB_STALL_MS", "PI_JOB_MAX_MS", "PI_JOB_LEFT_MS", "PI_PROVIDER", "PI_MODEL"]) assert.equal(e[key], undefined, key);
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
