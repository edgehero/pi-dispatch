/**
 * A resident's container (issue #1136, `DES-RESIDENT-SUPERVISOR` "Running the container", `INT-RESIDENT-RUNTIME-CONTRACT`):
 * its argv, its run and the runtime steps the supervisor takes around it. Its OWN path, never the job's
 * (`run-container.mjs` through `makeProcessor`): a job attempt is bounded by the job's limits and, with no activity watch
 * armed, by the 30-minute wall clock (`WALL_CLOCK_FALLBACK_MS`, job-limit-rules.mjs), which would end a resident a
 * half hour into its day. A resident runs until the worker stops it; the heartbeat is its watch.
 *
 *   `buildResidentRunArgs(spec)`  the `docker run` or `podman run` argv: the job's isolation flags (`ISOLATION_FLAGS`),
 *                                 the job's env rule (`jobEnvArgs`), Podman's pinned namespaces, plus a read-only root
 *                                 with a tmpfs `/tmp`, `-i` for the exit key, the resident's own size, parent cgroup,
 *                                 network and mounts. Nothing else: no `-p`, no `-t`, no daemon socket, no other mount.
 *   `runResidentContainer(...)`   the attached run: a fresh exit key down stdin and stdin closed, stdout and stderr to a
 *                                 size-capped segment log on disk, the signed exit line read from a bounded tail of
 *                                 stdout, as a job's is (`authenticExitLines`).
 *   the runtime steps             listing, stopping and removing what is in the resident namespace (`pi-resident-`),
 *                                 anchored, so a `pi-job-` or `pi-sandbox-` container is never touched.
 *
 * Every runtime call goes through an injected spawn or step, so a test never reaches a real docker or podman.
 */

import { spawn as nodeSpawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import * as nodeFs from "node:fs";
import { dirname } from "node:path";
import { CONTAINER_HOME, SIZE_LABEL_CPU, SIZE_LABEL_MEM, assertJobUser } from "./container-spec.mjs";
import { isResidentNamespace, residentContainerName, residentNameProblem, residentNetworkName, residentOfContainer, residentOfNetwork } from "./container-names.mjs";
import { ISOLATION_FLAGS, PODMAN_PINNED_FLAGS, assertJobEnvArgv, jobClientEnv, jobEnvArgs } from "./docker-run.mjs";
import { runWithInput } from "./endpoint-grants.mjs";
import { CPU_SHARES_MAX, PARENTLESS_SHARES_MAX, cpuSharesOf, formatCpus, formatMemory, shmMiBOf } from "./job-size.mjs";
import { RESIDENT_HEARTBEAT_CONTAINER_PATH, RESIDENT_HEARTBEAT_MOUNT, mountableHostPath, residentPaths } from "./residents.mjs";
import { residentLogPath } from "./resident-records.mjs";
import { authenticExitLines } from "./run-history.mjs";

/**
 * The parent cgroup every resident runs under (`DES-HOST-BUDGET`): its own slice beside the jobs' `pidispatch.slice`,
 * so the jobs' quota (the host's CPU budget less the residents' reservations) never covers a resident, and each resident
 * is held to its own hard `--cpus`. Created by the runtime on first use, as the jobs' parent is.
 */
export const RESIDENT_CGROUP_PARENT = "piresident.slice";

/** The mounts' container paths (`INT-RESIDENT-RUNTIME-CONTRACT`, "Mounts"). */
export const RESIDENT_MOUNTS = Object.freeze({
	state: "/state",
	heartbeat: RESIDENT_HEARTBEAT_MOUNT,
	feed: "/feed",
	exchangeOut: "/exchange/out",
	exchangeIn: "/exchange/in",
	credentials: "/run/pi-dispatch/credentials",
	secretFiles: "/run/secrets",
});

/** How long the worker's stop waits for the resident to end on its own after SIGTERM, in seconds. */
export const RESIDENT_STOP_GRACE_S = 30;
/** The segment log's cap in bytes: past it the log keeps its newest part, so a day of output never fills a disk. */
export const RESIDENT_LOG_CAP_BYTES = 16 * 1024 * 1024;
/** What the log keeps of itself when it passes the cap. */
export const RESIDENT_LOG_KEEP_BYTES = 64 * 1024;
/** The bounded tail of stdout the exit line is read from, the job sink's (`TAIL_CAP_BYTES`, run-history.mjs). */
export const RESIDENT_EXIT_TAIL_BYTES = 8 * 1024;
/**
 * The Docker daemon's copy of the container's output, bounded: `local` is a built-in driver that takes these options
 * whatever the daemon's default driver is (the default `json-file` keeps everything for a container's life, a day for a
 * resident). The worker reads the attached stream, never this copy. Podman keeps its own default: its options depend on
 * the account's driver, and an option the driver does not take refuses the run, which nothing here has measured.
 */
export const RESIDENT_DOCKER_LOG_FLAGS = Object.freeze(["--log-driver=local", "--log-opt=max-size=10m", "--log-opt=max-file=2"]);
/** The bound on one listing or stop step, beyond a stop's own grace. */
export const RESIDENT_STEP_TIMEOUT_MS = 15_000;

const DIGEST_IMAGE = /^[^\s"\\\x00-\x1f\x7f-][^\s"\\\x00-\x1f\x7f]{0,511}@sha256:[0-9a-f]{64}$/;

function checkedHostPath(field, path, { optional = false } = {}) {
	if (optional && (path === null || path === undefined)) return null;
	// One `-v` token holds `host:container[:options]`: a `:` or a control byte in the host path would move where the
	// container path starts, and a relative path names a volume. The loader holds an entry's folders to the same rule.
	if (!mountableHostPath(path)) throw new Error(`resident run: refusing ${field}: not an absolute host path a mount can carry`);
	return path;
}

/**
 * The resident's container env (the closed map, `INT-RESIDENT-RUNTIME-CONTRACT` "Environment"), built from nothing but
 * its arguments: `name`, `command` (the entry's, with its slash), `heartbeat` (false for none), `segmentEndMs`,
 * `maxTurns`, `maxCostMicros` (0 for a resident that holds no model key), `egressEnv` (the proxy variables of a job on an
 * egress network) and `user` (with a job user, HOME is the image's home, the job path's pairing). The exit key is
 * stdin's, never here.
 */
export function residentEnv({ name, command, heartbeat, segmentEndMs, maxTurns, maxCostMicros = 0, egressEnv = {}, user = null }) {
	if (residentNameProblem(name) !== null) throw new TypeError("residentEnv: not a resident name");
	if (typeof command !== "string" || !command.startsWith("/") || command.length < 2) throw new TypeError("residentEnv: command is the entry's /name args");
	if (!Number.isSafeInteger(segmentEndMs) || segmentEndMs <= 0) throw new TypeError("residentEnv: segmentEndMs is an epoch in milliseconds");
	if (!Number.isSafeInteger(maxTurns) || maxTurns < 1) throw new TypeError("residentEnv: maxTurns is a positive integer");
	if (!Number.isSafeInteger(maxCostMicros) || maxCostMicros < 0) throw new TypeError("residentEnv: maxCostMicros is a count of micro-dollars");
	return {
		...egressEnv,
		PI_RESIDENT: "1",
		PI_RESIDENT_NAME: name,
		...(heartbeat === false ? {} : { PI_RESIDENT_HEARTBEAT: RESIDENT_HEARTBEAT_CONTAINER_PATH }),
		PI_RESIDENT_SEGMENT_END_MS: String(segmentEndMs),
		// The runner adds the slash back (`parseCommand`, image/runner/src/config.mjs).
		PI_COMMAND: command.slice(1),
		PI_MAX_TURNS: String(maxTurns),
		PI_MAX_COST_MICROS: String(maxCostMicros),
		PI_EXIT_AUTH: "stdin",
		// The name a runner log line and the exit line carry, as a job's carry its container's.
		PI_JOB_ID: residentContainerName(name),
		// The job's narrowing, for the job's reason: nothing in a resident installs a package at run time.
		PI_OFFLINE: "1",
		...(user !== null ? { HOME: CONTAINER_HOME } : {}),
	};
}

/**
 * The `docker run` or `podman run` argv for one resident container (the leading binary excluded). `spec`:
 *
 *   bin            `docker` or `podman`: Podman's argv carries `--userns=keep-id` and its pinned namespaces after the
 *                  user, as a podman job's does (`podmanArgsFromSpec`), and needs a user for it
 *   name, image    the entry's name and its digest-pinned image
 *   memMiB, cpuCenti  the entry's size: `--memory` with swap equal to it, its own hard `--cpus`, the CPU weight and
 *                  `/dev/shm` from the job's rules
 *   cgroupParent   `RESIDENT_CGROUP_PARENT`, or null where the runtime cannot take a parent (`cgroupParentFor`)
 *   user           `"<uid>:<gid>"` or null for the image's own user, the job path's decision for that venue
 *   relabel        true where the runtime confines containers with SELinux: the worker's own per-resident folders
 *                  (heartbeat, feed, credentials, file secrets) carry `:Z`; the operator's `/state` and exchange
 *                  directories never do, as a local job's workspace never does
 *   mounts         `{ state, heartbeat, feed, exchangeOut?, exchangeIn?, credentials?, secretFiles? }` host paths
 *   env            the closed map, `residentEnv`'s
 *
 * Throws on anything outside those rules: a builder refusal is a resident that does not start, never a container with
 * less isolation.
 */
export function buildResidentRunArgs(spec) {
	const { bin, name, image, memMiB, cpuCenti, cgroupParent = RESIDENT_CGROUP_PARENT, user = null, relabel = false, mounts = {}, env = {} } = spec ?? {};
	if (bin !== "docker" && bin !== "podman") throw new Error("resident run: bin must be docker or podman");
	if (residentNameProblem(name) !== null) throw new Error("resident run: not a resident name");
	if (typeof image !== "string" || !DIGEST_IMAGE.test(image)) throw new Error("resident run: the image must be pinned by its digest");
	if (!Number.isSafeInteger(memMiB) || memMiB < 64 || !Number.isSafeInteger(cpuCenti) || cpuCenti < 1) throw new Error("resident run: memMiB and cpuCenti are the entry's size");
	if (cgroupParent !== RESIDENT_CGROUP_PARENT && cgroupParent !== null) throw new Error(`resident run: the cgroup parent is ${RESIDENT_CGROUP_PARENT} or none`);
	if (typeof relabel !== "boolean") throw new Error("resident run: relabel must be a boolean");
	assertJobUser(user);
	if (bin === "podman" && user === null) throw new Error("resident run: a podman resident runs keep-id, which needs a user");
	const memory = formatMemory(memMiB);
	const shares = cpuSharesOf(cpuCenti);
	const args = ["run", `--name=${residentContainerName(name)}`, ...ISOLATION_FLAGS, `--memory=${memory}`, `--memory-swap=${memory}`, `--cpus=${formatCpus(cpuCenti)}`];
	args.push(`--cpu-shares=${Math.min(cgroupParent === null ? PARENTLESS_SHARES_MAX : CPU_SHARES_MAX, shares)}`, `--shm-size=${formatMemory(shmMiBOf(memMiB))}`);
	if (cgroupParent !== null) args.push(`--cgroup-parent=${cgroupParent}`);
	args.push(`--label=${SIZE_LABEL_MEM}=${memMiB}`, `--label=${SIZE_LABEL_CPU}=${cpuCenti}`);
	args.push(`--network=${residentNetworkName(name)}`);
	if (user !== null) args.push(`--user=${user}`);
	if (bin === "podman") args.push("--userns=keep-id", ...PODMAN_PINNED_FLAGS);
	// A read-only root: `/state` is the one place that survives a restart, and `/tmp` is memory, inside `--memory`.
	args.push("--read-only", "--tmpfs", "/tmp", "-i");
	if (bin === "docker") args.push(...RESIDENT_DOCKER_LOG_FLAGS);
	args.push(...jobEnvArgs(env).args);
	const own = relabel ? ["Z"] : [];
	const mount = (host, container, readOnly, options) => {
		const list = [...(readOnly ? ["ro"] : []), ...options];
		args.push("-v", `${host}:${container}${list.length > 0 ? `:${list.join(",")}` : ""}`);
	};
	mount(checkedHostPath("state", mounts.state), RESIDENT_MOUNTS.state, false, []);
	mount(checkedHostPath("heartbeat", mounts.heartbeat), RESIDENT_MOUNTS.heartbeat, false, own);
	mount(checkedHostPath("feed", mounts.feed), RESIDENT_MOUNTS.feed, true, own);
	const out = checkedHostPath("exchangeOut", mounts.exchangeOut, { optional: true });
	const into = checkedHostPath("exchangeIn", mounts.exchangeIn, { optional: true });
	if (out !== null) mount(out, RESIDENT_MOUNTS.exchangeOut, false, []);
	if (into !== null) mount(into, RESIDENT_MOUNTS.exchangeIn, true, []);
	const credentials = checkedHostPath("credentials", mounts.credentials, { optional: true });
	const secretFiles = checkedHostPath("secretFiles", mounts.secretFiles, { optional: true });
	if (credentials !== null) mount(credentials, RESIDENT_MOUNTS.credentials, true, own);
	if (secretFiles !== null) mount(secretFiles, RESIDENT_MOUNTS.secretFiles, true, own);
	args.push(`--workdir=${RESIDENT_MOUNTS.state}`, image);
	return args;
}

/**
 * The signed exit line of a finished run: the last line in `tail` signed with `key` (`authenticExitLines`), parsed, or
 * null. `verified` is true when there is one and its `code` is the container's own exit code.
 */
export function residentExitOf(tail, key, code) {
	const lines = authenticExitLines(String(tail ?? ""), key);
	if (lines === "") return { line: null, verified: false };
	let line = null;
	try {
		line = JSON.parse(lines.split("\n").at(-1));
	} catch {
		line = null;
	}
	return { line, verified: line !== null && Number.isSafeInteger(code) && line.code === code };
}

/**
 * One attached resident container. `bin` and `args` are the venue's CLI and `buildResidentRunArgs`'s argv, `env` the
 * closed map they were built from (each bare `-e NAME` takes its value from the CLI's environment, `jobClientEnv`, and
 * the argv is held to the map first, `assertJobEnvArgv`), `logPath` the segment log (`residentLogPath`).
 *
 * Returns `{ key, done, kill }` at once, or throws when nothing could be started (the log could not be opened, the argv
 * is not the map's). `done` resolves `{ code, line, verified, error }` when the CLI child has closed: `code` the
 * container's exit code (null when the child died on a signal or never ran, `error` then naming why), `line` and
 * `verified` `residentExitOf`'s. `kill(signal)` ends the CLI child; it does not stop the container, which the
 * supervisor's stop does by name.
 *
 * The key is minted here, written down stdin and stdin closed at once, as a job's is: never in the argv, the env or a
 * log. Output goes to the log by `writeSync` on one descriptor, never collected in memory past the 8 KiB tail of stdout
 * the exit line is read from and the part a cut keeps; past `logCap` bytes the file is cut to its newest part (at most
 * `RESIDENT_LOG_KEEP_BYTES`, a quarter of the cap) and goes on.
 */
export function runResidentContainer({ bin, args, env, logPath, spawnFn = nodeSpawn, fs = nodeFs, hostEnv = process.env, mintExitKey = () => randomBytes(32).toString("hex"), logCap = RESIDENT_LOG_CAP_BYTES }) {
	const clientEnv = jobClientEnv(env, hostEnv);
	assertJobEnvArgv(args, env, clientEnv);
	// What a cut keeps: the newest part, never more than a quarter of the cap, so a cut always makes room.
	const keepBytes = Math.min(RESIDENT_LOG_KEEP_BYTES, Math.floor(logCap / 4));
	const key = mintExitKey();
	fs.mkdirSync(dirname(logPath), { recursive: true, mode: 0o700 });
	const fd = fs.openSync(logPath, "w", 0o600);
	let size = 0;
	let recent = Buffer.alloc(0);
	let tail = Buffer.alloc(0);
	let closed = false;
	const keepTail = (buf, chunk, cap) => {
		const joined = Buffer.concat([buf, chunk]);
		return joined.length > cap ? joined.subarray(joined.length - cap) : joined;
	};
	const write = (chunk) => {
		if (closed) return;
		const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
		try {
			if (size + data.length > logCap) {
				// Cut to the newest part rather than stop: what the resident said last is what a person reading the log
				// after a crash wants, and the file never grows past the cap.
				fs.ftruncateSync(fd, 0);
				const keep = keepTail(recent, data, keepBytes);
				fs.writeSync(fd, keep, 0, keep.length, 0);
				size = keep.length;
			} else {
				fs.writeSync(fd, data, 0, data.length, size);
				size += data.length;
			}
		} catch {
			// A log that cannot be written loses output, never the run: the exit line is read from the tail below.
		}
		recent = keepTail(recent, data, keepBytes);
	};
	let settle;
	const done = new Promise((resolve) => {
		settle = resolve;
	});
	let finished = false;
	const finish = (code, error = null) => {
		if (finished) return;
		finished = true;
		closed = true;
		try {
			fs.closeSync(fd);
		} catch {
			// already closed
		}
		const exit = residentExitOf(tail.toString("utf8"), key, code);
		settle({ code, line: exit.line, verified: exit.verified, error });
	};
	let child;
	try {
		child = spawnFn(bin, args, { stdio: ["pipe", "pipe", "pipe"], env: clientEnv });
	} catch (error) {
		finish(null, typeof error?.code === "string" ? error.code : "spawn-failed");
		return { key, done, kill() {} };
	}
	child.stdout?.on("data", (chunk) => {
		const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
		tail = keepTail(tail, data, RESIDENT_EXIT_TAIL_BYTES);
		write(data);
	});
	child.stderr?.on("data", (chunk) => write(chunk));
	child.on("error", (error) => finish(null, typeof error?.code === "string" ? error.code : "spawn-failed"));
	child.on("close", (code, signal) => finish(typeof code === "number" ? code : null, typeof code === "number" ? null : signal ? "signal" : "no-code"));
	// The runner drains stdin to EOF before anything else runs, so the key is out of the pipe before any code of the
	// resident's exists. A child that exits without reading it must not throw EPIPE out of the worker.
	child.stdin?.on?.("error", () => {});
	try {
		child.stdin?.end(`${key}\n`);
	} catch {
		// the close above answers
	}
	return {
		key,
		done,
		kill(sig = "SIGKILL") {
			try {
				child.kill?.(sig);
			} catch {
				// already gone
			}
		},
	};
}

/**
 * A runtime step for the supervisor and the boot sweep: `(bin, args, { timeoutMs }) => Promise<{ code, stdout }>`, never
 * a throw (`code` null when it could not run or ran out of time), over `spawnFn`.
 */
export function residentStep(spawnFn = nodeSpawn) {
	return (bin, args, { timeoutMs = RESIDENT_STEP_TIMEOUT_MS } = {}) => runWithInput(spawnFn, bin, args, "", { timeoutMs });
}

const lines = (stdout) => String(stdout ?? "").split("\n").map((l) => l.trim()).filter(Boolean);

/**
 * The resident containers a runtime holds, in any state, as `[{ container, name }]`: the namespace filter narrows on the
 * runtime's side (a substring match there), and the name is re-anchored here (`residentOfContainer`), so an operator's
 * `my-pi-resident-notes` and every `pi-job-` or `pi-sandbox-` name are left alone. Throws when the runtime did not
 * answer: a sweep that could not look must not read as one that found nothing.
 */
export async function listResidentContainers({ step, bin }) {
	const answer = await step(bin, ["ps", "-a", "--filter", "name=pi-resident-", "--format", "{{.Names}}"]);
	if (answer?.code !== 0) throw Object.assign(new Error(`${bin} ps did not answer`), { code: "runtime-unavailable" });
	return lines(answer.stdout).filter(isResidentNamespace).map((container) => ({ container, name: residentOfContainer(container) })).filter((row) => row.name !== null);
}

/** The resident networks a runtime holds, as `[{ network, name }]`, anchored as the containers are. Throws as they do. */
export async function listResidentNetworks({ step, bin }) {
	const answer = await step(bin, ["network", "ls", "--filter", "name=pi-resident-", "--format", "{{.Name}}"]);
	if (answer?.code !== 0) throw Object.assign(new Error(`${bin} network ls did not answer`), { code: "runtime-unavailable" });
	return lines(answer.stdout).map((network) => ({ network, name: residentOfNetwork(network) })).filter((row) => row.name !== null);
}

/**
 * Stop a resident's container by its name: SIGTERM, `graceSeconds` for it to end on its own (the runner writes its
 * signed line at once), then the runtime's SIGKILL; then remove whatever is left (`--rm` usually took it). Refuses a name
 * outside the namespace. `{ stopped }` says whether the stop answered; the removal's answer is not needed, a name already
 * gone is the goal.
 */
export async function stopResidentContainer({ step, bin, container, graceSeconds = RESIDENT_STOP_GRACE_S }) {
	if (residentOfContainer(container) === null) throw new Error("stopResidentContainer: not a resident container");
	const stop = await step(bin, ["stop", "-t", String(graceSeconds), container], { timeoutMs: graceSeconds * 1000 + RESIDENT_STEP_TIMEOUT_MS });
	await step(bin, ["rm", "-f", container]);
	return { stopped: stop?.code === 0 };
}

/**
 * The runner's reason when its backstop ended a segment a minute past its end with no SIGTERM
 * (`INT-RUNNER-EXIT-CODE-PROTOCOL`, image/runner/src/resident.mjs `RESIDENT_SEGMENT_BACKSTOP`): a planned end, read by
 * the supervisor as the segment's end, never as a crash.
 */
export const RESIDENT_SEGMENT_BACKSTOP_REASON = "resident-segment-backstop";

/**
 * One venue's runner for the supervisor: everything it asks of a runtime, bound to that venue's CLI.
 *
 *   venue, bin       `local` with `docker`, or `podman` with `podman`
 *   spawnFn, step    the spawn the run goes through and the bounded step the listings and stops go through
 *   logsDir          the run history, where `residentLogPath` puts each segment's log
 *   residentsDir     `PI_RESIDENTS_DIR`, the per-resident folders mounted into the container (`residentPaths`)
 *   egressEnv        the proxy variables a container on an egress network gets
 *   options(entry)   `async`: `{ user, relabel, cgroupParent }` from this venue's own job-user and cgroup decisions, the
 *                    ones its jobs are run under, or `{ refused: reason }` when the venue cannot run it now
 *
 * Returns `{ venue, bin, options, check, run, stop, listContainers, listNetworks }`. `check` builds the argv `run` would
 * build and runs nothing: the supervisor asks it before anything is made, so an entry this venue cannot run (a Podman
 * resident with no job user to map, a path the builder refuses) is a refused start, never a container that failed.
 */
export function makeResidentRunner({ venue, bin, spawnFn = nodeSpawn, step = residentStep(spawnFn), logsDir, residentsDir, egressEnv = {}, options, fs = nodeFs, hostEnv = process.env, mintExitKey }) {
	if ((venue === "local" && bin !== "docker") || (venue === "podman" && bin !== "podman") || (venue !== "local" && venue !== "podman")) throw new Error("makeResidentRunner: local runs docker, podman runs podman");
	if (typeof options !== "function") throw new TypeError("makeResidentRunner: options is required");
	/** The env and the argv of one segment's container, built from the entry and the venue's decisions; throws on a refusal. */
	const argvOf = ({ entry, segmentEndMs, maxTurns, options: chosen }) => {
		const paths = residentPaths(residentsDir, entry.name);
		const user = chosen?.user ?? null;
		const env = residentEnv({ name: entry.name, command: entry.command, heartbeat: entry.heartbeat, segmentEndMs, maxTurns, maxCostMicros: 0, egressEnv, user });
		const args = buildResidentRunArgs({
			bin,
			name: entry.name,
			image: entry.image,
			memMiB: entry.memMiB,
			cpuCenti: entry.cpuCenti,
			cgroupParent: chosen?.cgroupParent === null ? null : RESIDENT_CGROUP_PARENT,
			user,
			relabel: chosen?.relabel === true,
			mounts: { state: entry.folder, heartbeat: paths.heartbeat, feed: paths.feed, exchangeOut: entry.exchange?.out ?? null, exchangeIn: entry.exchange?.in ?? null },
			env,
		});
		return { env, args };
	};
	return {
		venue,
		bin,
		options,
		/** The argv `run` would build for these inputs, built and dropped: throws exactly where `run` would. */
		check(inputs) {
			argvOf(inputs);
		},
		/** Start one segment's container: `runResidentContainer`'s handle. Throws when the argv is refused. */
		run({ entry, segment, segmentEndMs, maxTurns, options: chosen }) {
			const { env, args } = argvOf({ entry, segmentEndMs, maxTurns, options: chosen });
			return runResidentContainer({ bin, args, env, logPath: residentLogPath(logsDir, entry.name, segment), spawnFn, fs, hostEnv, ...(mintExitKey ? { mintExitKey } : {}) });
		},
		stop: (container, { graceSeconds } = {}) => stopResidentContainer({ step, bin, container, ...(Number.isSafeInteger(graceSeconds) ? { graceSeconds } : {}) }),
		listContainers: () => listResidentContainers({ step, bin }),
		listNetworks: () => listResidentNetworks({ step, bin }),
	};
}
