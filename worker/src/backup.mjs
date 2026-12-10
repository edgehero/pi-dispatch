/**
 * Backup and restore as commands (issue #1322; REQ-BACKUP-RESTORE, DES-BACKUP-RESTORE, INT-BACKUP-MANIFEST).
 *
 *   pi-dispatch backup <folder> [--drain [--drain-timeout <s>]] [--yes] [--with-sessions]
 *   pi-dispatch restore <folder> --check
 *   pi-dispatch restore <folder> [--drain [--drain-timeout <s>]] [--yes] [--files-only]
 *
 * docs/backup.md's six manual steps, done in their order and checked. Two of them fail silently when done wrong (stop the
 * writers outermost first; keep the timestamps, or the retention sweep brings retired run records back for a second
 * window), and a restore brings back older counters, older one-shots and older holds without a word. So:
 *
 *   - RESOLVE every stateful path the way the services do (`BACKUP_STORES`: doctor's durable state line for the run
 *     history and the settings overlay, the `*_FILE` and `*_DIR` settings for the rest, read from this shell and the
 *     deployment's `.env` as every CLI verb reads them, refusing a disagreement);
 *   - STOP the writers in the documented order (worker, receiver, console, sandbox gateway) through `service stop`, see
 *     each one stopped, and refuse to copy while any writer still runs, a hand-run one included (`writerProcesses`);
 *     running jobs are listed and asked about first, and `--drain` waits for them as `service restart --drain` does;
 *   - COPY: the Valkey volume where this host runs the deployment's Valkey (stopped first, as a live BGSAVE is not
 *     enough with AOF on), then every file with its modification time kept, each one's size and sha256 in
 *     `manifest.json`; the session store and the checkpoints only with `--with-sessions`;
 *   - START everything again in reverse, and name the entries that hold secrets.
 *
 * A restore refuses a backup a newer release wrote and a manifest whose checksums do not match, BEFORE anything changes,
 * then says what it brings back (`restoreFindings`): the one-shots that fire again, the spend windows that under-count
 * (doctor's `dollars.window-reset`, judged on the counters the backup recorded), the held jobs that come back, and the
 * run records newer than the backup, which it keeps. It changes nothing with `--check`.
 *
 * Each host backs up its own files; the host that runs the deployment's Valkey also takes the volume (`scope: "full"`,
 * else `"files-only"`). Nothing here spends: no job, no model call (`CONST-BUDGET-BEFORE-TOKENS`). The run records are
 * read and copied only (`INT-RUN-HISTORY-FILE-CONTRACT`), and so are the run budget ledger's keys, inside the volume
 * (`INT-RUN-BUDGET-LEDGER`).
 */
import { spawn as nodeSpawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import * as nodeFs from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, posix, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { artifactsDirPath, checkpointsDirPath, logsDirPath, residentsDirPath, settingsFilePath, workerName } from "./config.mjs";
import { tokensFilePath } from "./console-tokens.mjs";
import { DEPLOYMENT_WINDOWS, deploymentWindowsAt, valkeyEndpointTag } from "./dollar-budget.mjs";
import { PRIVATE_DIR_NAME } from "./egress-proxy-state.mjs";
import { HOST_SEAL_KEY_FILE } from "./host-seal.mjs";
import { UPGRADE_RECORD_FILE } from "./host-upgrade.mjs";
import { MODEL_ENDPOINTS_INCLUDE_NAME } from "./model-endpoints.mjs";
import { openerDirectory } from "./opener-cli.mjs";
import { quadletDir, valkeyEnvPath, valkeyTarget } from "./podman-stack.mjs";
import { cliDeploymentEnv } from "./service-env.mjs";
import { compareVersions } from "./updates.mjs";
import { VALKEY_IMAGE, composeProjectName, isLoopbackHost, valkeyContainerIsOurs } from "./valkey-auth.mjs";

/** The manifest's own format. A restore refuses a higher one: a newer release wrote it. */
export const BACKUP_FORMAT = 1;
export const MANIFEST_NAME = "manifest.json";
export const VALKEY_ARCHIVE = "valkey.tgz";
const FILES_DIR = "files";

/** How long a stopped writer may take to be seen stopped (the units give the worker 30 s before SIGKILL). */
export const STOP_WAIT_MS = 60_000;
/** How long Valkey may take to answer again after its start, before the writers are started regardless. */
export const READY_WAIT_MS = 60_000;
/** `--drain`'s default wait, `service restart --drain`'s. */
export const DRAIN_TIMEOUT_S = 600;
/** How many of a long list a line names before it says how many more. */
const LISTED = 20;

/** A run record's temporary file (`<job id>.json.<pid>.<12 hex>.tmp`), never a backup source. */
const RECORD_TMP_RE = /\.json\.\d+\.[0-9a-f]{12}\.tmp$/;
/** A session store's directory a sweep already committed to deleting (#924). */
const RETIRED_RE = /^\.retired-\d+-\d+-\d+$/;

/**
 * The console's seal key pins beside its tokens file (issue #1293, PR 6b). The console's own module names the file
 * (`admin/src/seal-pins.mjs`, `SEAL_PINS_FILE`), and the worker never imports the console, so this copy is held to it by
 * worker/test/backup.test.mjs.
 */
export const SEAL_PINS_FILE = "console-seal-pins.json";

const fileOf = (key, name) => ({ env, cwd }) => (env[key] ? resolve(cwd, env[key]) : join(cwd, name));
const setOnly = (key) => ({ env, cwd }) => (env[key] ? resolve(cwd, env[key]) : null);
const triggersAt = fileOf("PI_TRIGGERS_FILE", "triggers.json");

/**
 * Every store a backup copies, in docs/backup.md's "What is stateful" order, each with where THIS host keeps it. `kind`
 * is `file`, `dir` (walked) or `files` (a list); `secret` marks a store whose entries must be kept encrypted;
 * `sessions` one copied only with `--with-sessions`; `records` the run history, whose newer files a restore keeps;
 * `skip(rel)` leaves a path (and below it) out; `inPlace` restores only into the folder the backup was taken from;
 * `sameHost` restores only on the host whose worker name the backup carries: the seal key IS the host to the console
 * (issue #1293), so a copy on a second host would let either open what is sealed to the other, while the same host
 * restored keeps its key and the console's pin of it, and no value has to be sealed again.
 * Not here, on purpose (docs/backup.md, "What is deliberately not backed up"): the jobs and sandbox folders, the
 * service manager's logs, console sign-in codes, egress grants, a staged secret file, and `console-devices/`, which a
 * restore would only bring back a removed browser with.
 */
export const BACKUP_STORES = Object.freeze([
	{ id: "env", kind: "file", secret: true, at: ({ cwd }) => join(cwd, ".env") },
	{ id: "run-history", kind: "dir", records: true, at: ({ env, home, cwd }) => resolve(cwd, logsDirPath(env, home)), skip: (rel) => rel === "sandbox-gateway-active" || rel.startsWith("sandbox-gateway-active/") || RECORD_TMP_RE.test(rel) },
	{ id: "artifacts", kind: "dir", at: ({ env, home, cwd }) => resolve(cwd, artifactsDirPath(env, home)) },
	{ id: "resident-counters", kind: "dir", at: ({ env, cwd }) => resolve(cwd, residentsDirPath(env)), only: (rel, isDir) => (isDir ? /^[^/]+(\/inbox(\/.*)?)?$/.test(rel) : /^[^/]+\/(inbox\.seq|messages\.seq|inbox\/.+)$/.test(rel)) },
	{ id: "settings", kind: "file", at: ({ env, home, cwd }) => resolve(cwd, settingsFilePath(env, home)) },
	{ id: "subscription-auth", kind: "dir", secret: true, at: ({ env, home, cwd }) => (env.PI_AUTH_STORE_DIR ? resolve(cwd, env.PI_AUTH_STORE_DIR) : join(dirname(resolve(cwd, settingsFilePath(env, home))), "subscription-auth")) },
	{ id: "auth-connections", kind: "file", at: setOnly("PI_AUTH_CONNECTIONS_FILE") },
	{ id: "triggers", kind: "file", at: triggersAt },
	{ id: "starters", kind: "dir", at: (c) => join(dirname(triggersAt(c)), "starters") },
	{ id: "pause-windows", kind: "file", at: fileOf("PI_PAUSE_WINDOWS_FILE", "pause-windows.json") },
	{ id: "scoped-limits", kind: "file", at: fileOf("PI_SCOPED_LIMITS_FILE", "scoped-limits.json") },
	{ id: "projects", kind: "file", at: fileOf("PI_PROJECTS_FILE", "projects.json") },
	{ id: "envelope", kind: "file", at: setOnly("PI_ENVELOPE_FILE") },
	{ id: "subscriptions", kind: "file", at: fileOf("PI_SUBSCRIPTIONS_FILE", "subscriptions.json") },
	{ id: "pi-packages", kind: "file", at: fileOf("PI_PACKAGES_FILE", "pi-packages.json") },
	{ id: "global-pi", kind: "dir", at: setOnly("PI_GLOBAL_PI_DIR") },
	{ id: "egress-allowlist", kind: "file", at: ({ cwd }) => join(cwd, "egress-allowlist.conf") },
	{ id: "model-endpoints", kind: "file", at: fileOf("PI_MODEL_ENDPOINTS_FILE", "model-endpoints.json") },
	// Rendered from the two files above, but the egress proxy mounts them and squid does not start without them, so a
	// restore into a clean folder that left them out would need an `egress render` before doctor is green again.
	{ id: "model-endpoints-rendered", kind: "file", at: ({ cwd }) => join(cwd, MODEL_ENDPOINTS_INCLUDE_NAME) },
	{ id: "private-endpoints", kind: "file", at: fileOf("PI_PRIVATE_ENDPOINTS_FILE", "private-endpoints.json") },
	{ id: "egress-private", kind: "dir", at: ({ cwd }) => join(cwd, PRIVATE_DIR_NAME) },
	{ id: "model-proposals", kind: "file", at: ({ cwd }) => join(cwd, "model-proposals.json") },
	{ id: "host-seal-key", kind: "file", secret: true, sameHost: true, at: ({ cwd }) => join(cwd, HOST_SEAL_KEY_FILE) },
	{ id: "upgrade-record", kind: "file", at: ({ cwd }) => join(cwd, UPGRADE_RECORD_FILE) },
	{ id: "valkey-volume-record", kind: "file", at: ({ cwd }) => join(cwd, ".pi-dispatch-valkey-volume.json") },
	{ id: "console-tokens", kind: "file", secret: true, at: ({ env, cwd }) => tokensFilePath(env, cwd) },
	{ id: "seal-pins", kind: "file", at: ({ env, cwd }) => join(dirname(tokensFilePath(env, cwd)), SEAL_PINS_FILE) },
	{ id: "forge-keys", kind: "files", secret: true, at: forgeKeyPaths },
	{ id: "sandbox-hosts", kind: "file", at: fileOf("PI_SANDBOX_HOSTS_FILE", "sandbox-hosts.json") },
	{ id: "sandbox-gateways", kind: "file", at: fileOf("PI_SANDBOX_GATEWAYS_FILE", "sandbox-gateways.json") },
	{ id: "opener-hosts", kind: "file", at: ({ env, home }) => join(openerDirectory({ ...env, HOME: home }), "hosts.json") },
	{ id: "valkey-env", kind: "file", secret: true, at: ({ home }) => valkeyEnvPath(home) },
	{ id: "deployment-pointer", kind: "file", inPlace: true, at: ({ env, home, cwd }) => (env.PI_DISPATCH_DEPLOYMENT_FILE ? resolve(cwd, env.PI_DISPATCH_DEPLOYMENT_FILE) : join(env.PI_CODING_AGENT_DIR ? resolve(cwd, env.PI_CODING_AGENT_DIR) : join(home, ".pi", "agent"), "pi-dispatch-deployment.json")) },
	{ id: "sessions", kind: "dir", sessions: true, at: setOnly("PI_SESSIONS_DIR"), skip: (rel) => rel.split("/").some((part) => RETIRED_RE.test(part)) },
	{ id: "checkpoints", kind: "dir", sessions: true, at: ({ env, cwd }) => (checkpointsDirPath(env) ? resolve(cwd, checkpointsDirPath(env)) : null) },
]);

/** Every key a store's path reads, which the deployment env is resolved for (`cliDeploymentEnv`). */
export const BACKUP_ENV_KEYS = Object.freeze(["PI_LOGS_DIR", "PI_SETTINGS_FILE", "PI_ARTIFACTS_DIR", "PI_RESIDENTS_DIR", "PI_AUTH_STORE_DIR", "PI_AUTH_CONNECTIONS_FILE", "PI_TRIGGERS_FILE", "PI_PAUSE_WINDOWS_FILE", "PI_SCOPED_LIMITS_FILE", "PI_PROJECTS_FILE", "PI_ENVELOPE_FILE", "PI_SUBSCRIPTIONS_FILE", "PI_PACKAGES_FILE", "PI_GLOBAL_PI_DIR", "PI_MODEL_ENDPOINTS_FILE", "PI_PRIVATE_ENDPOINTS_FILE", "PI_CONSOLE_TOKENS_FILE", "GITHUB_APP_PRIVATE_KEY_PATH", "MERGE_APP_PRIVATE_KEY_PATH", "PI_SANDBOX_HOSTS_FILE", "PI_SANDBOX_GATEWAYS_FILE", "PI_SESSIONS_DIR", "PI_CHECKPOINTS_DIR", "VALKEY_URL", "PI_WORKER_NAME"]);

/**
 * The forge keys: each `*.pem` in the deployment folder (the GitHub App's `github-app-<slug>.pem` and its merge identity
 * twin `merge-app-<slug>.pem`, as `setup github` and the console's GitHub App write them), and the two key paths wherever
 * they point. A key held inline in `.env` (`GITHUB_APP_PRIVATE_KEY`, the console's sealed copy) goes with `.env`.
 */
function forgeKeyPaths({ env, cwd, fs = nodeFs }) {
	const found = new Set();
	try {
		for (const name of fs.readdirSync(cwd)) if (name.endsWith(".pem")) found.add(join(cwd, name));
	} catch {}
	for (const key of ["GITHUB_APP_PRIVATE_KEY_PATH", "MERGE_APP_PRIVATE_KEY_PATH"]) if (typeof env[key] === "string" && env[key].trim() !== "") found.add(resolve(cwd, env[key].trim()));
	return [...found].sort();
}

/** Each store's path on this host: `{ id, kind, secret, sessions, records, inPlace, sameHost, path, paths }`. */
export function resolveStores({ env, cwd, home, fs = nodeFs }) {
	return BACKUP_STORES.map((s) => {
		const at = s.at({ env, cwd, home, fs });
		return { id: s.id, kind: s.kind, secret: s.secret === true, sessions: s.sessions === true, records: s.records === true, inPlace: s.inPlace === true, sameHost: s.sameHost === true, path: s.kind === "files" ? null : at, paths: s.kind === "files" ? at : null };
	});
}

const storeDef = (id) => BACKUP_STORES.find((s) => s.id === id);
const posixRel = (rel) => rel.split(sep).join("/");
const sameOrInside = (child, parent) => {
	const rel = relative(parent, child);
	return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
};

/**
 * The files to copy: one entry per regular file, `{ store, path, rel, name, size, mode, mtimeMs }`. A directory is
 * walked without following a link (links are counted in `links`, never copied); a directory that is another store's
 * root is that store's, so nothing is copied twice. A file store's own path may be a link, which is read through, as
 * the services read it (a symlinked triggers file).
 */
export function collectEntries(stores, { fs = nodeFs, withSessions = false } = {}) {
	const entries = [];
	const links = [];
	// Every dir store's root, the ones left out included: a session store under the run history is still never walked.
	const roots = new Set(stores.filter((s) => s.kind === "dir" && s.path).map((s) => resolve(s.path)));
	const used = new Set();
	const nameFor = (store, rel) => {
		// Only a `files` store's names can meet (two keys of one name in two folders); its entries go back by their path.
		let name = `${FILES_DIR}/${store}/${rel}`;
		for (let i = 2; used.has(name); i += 1) name = `${FILES_DIR}/${store}/${i}-${rel}`;
		used.add(name);
		return name;
	};
	const statFile = (path, follow) => {
		try {
			const st = follow ? fs.statSync(path) : fs.lstatSync(path);
			return st.isFile() ? st : null;
		} catch {
			return null;
		}
	};
	const add = (store, path, rel, st) => entries.push({ store, path, rel, name: nameFor(store, rel), size: st.size, mode: st.mode & 0o777, mtimeMs: st.mtimeMs });
	for (const store of stores) {
		if (store.sessions && !withSessions) continue;
		const def = storeDef(store.id);
		if (store.kind === "file") {
			if (!store.path) continue;
			const st = statFile(store.path, true);
			if (st) add(store.id, store.path, basename(store.path), st);
		} else if (store.kind === "files") {
			for (const path of store.paths ?? []) {
				const st = statFile(path, true);
				if (st) add(store.id, path, basename(path), st);
			}
		} else if (store.path) {
			const root = resolve(store.path);
			const walk = (dir) => {
				let names;
				try {
					names = fs.readdirSync(dir).sort();
				} catch {
					return;
				}
				for (const name of names) {
					const path = join(dir, name);
					const rel = posixRel(relative(root, path));
					if (def?.skip?.(rel)) continue;
					let st;
					try {
						st = fs.lstatSync(path);
					} catch {
						continue;
					}
					if (st.isSymbolicLink()) {
						links.push(path);
					} else if (st.isDirectory()) {
						if (roots.has(path) && path !== root) continue;
						if (def?.only && !def.only(rel, true)) continue;
						walk(path);
					} else if (st.isFile()) {
						if (def?.only && !def.only(rel, false)) continue;
						add(store.id, path, rel, st);
					}
				}
			};
			walk(root);
		}
	}
	return { entries, links };
}

/** Copy `src` to `dst` (created, never over a file), hashing as it goes; the mode and modification time kept. */
export function copyHashed(src, dst, { fs = nodeFs, mode = 0o600, mtimeMs } = {}) {
	fs.mkdirSync(dirname(dst), { recursive: true, mode: 0o700 });
	const hash = createHash("sha256");
	const buf = Buffer.allocUnsafe(1 << 20);
	const input = fs.openSync(src, "r");
	let size = 0;
	try {
		const output = fs.openSync(dst, "wx", 0o600);
		try {
			for (;;) {
				const n = fs.readSync(input, buf, 0, buf.length, null);
				if (n === 0) break;
				hash.update(buf.subarray(0, n));
				let off = 0;
				while (off < n) off += fs.writeSync(output, buf, off, n - off);
				size += n;
			}
		} finally {
			fs.closeSync(output);
		}
	} finally {
		fs.closeSync(input);
	}
	fs.chmodSync(dst, mode);
	if (Number.isFinite(mtimeMs)) fs.utimesSync(dst, mtimeMs / 1000, mtimeMs / 1000);
	return { size, sha256: hash.digest("hex") };
}

/** A file's size and sha256, read a MiB at a time; null when it cannot be read. */
export function hashFile(path, { fs = nodeFs } = {}) {
	let fd;
	try {
		fd = fs.openSync(path, "r");
	} catch {
		return null;
	}
	try {
		const hash = createHash("sha256");
		const buf = Buffer.allocUnsafe(1 << 20);
		let size = 0;
		for (;;) {
			const n = fs.readSync(fd, buf, 0, buf.length, null);
			if (n === 0) break;
			hash.update(buf.subarray(0, n));
			size += n;
		}
		return { size, sha256: hash.digest("hex") };
	} finally {
		fs.closeSync(fd);
	}
}

// ---------------------------------------------------------------------------------------------------------------------
// The writers, and what still runs
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Processes that write the deployment's state, from a `ps` listing (`[{ pid, command }]`), with this process left out:
 * the worker (`cli.mjs worker`, the `pi-dispatch worker` bin, or the launchd wrapper that runs it), the receiver, the
 * console's `serve` and the sandbox gateway. Seen this way, a writer someone runs by hand in a terminal is as much a
 * writer as one a service manager runs, and the copy waits for both.
 */
export function writerProcesses(listing, selfPid = process.pid) {
	const kinds = [
		["worker", /(?:\bcli\.mjs|\bpi-dispatch)\s+worker(?:\s|$)/],
		["receiver", /receiver\/src\/start\.mjs|\bpi-dispatch-receiver(?:\s|$)/],
		["console", /\bconsole\.mjs\s+serve\b|\bpi-dispatch-console\s+serve\b/],
		["sandbox gateway", /pi-dispatch-sandbox-gateway|sandbox-gateway\/dist\/cli\.mjs/],
	];
	const found = [];
	for (const p of Array.isArray(listing) ? listing : []) {
		if (!Number.isSafeInteger(p?.pid) || p.pid === selfPid || typeof p.command !== "string") continue;
		const kind = kinds.find(([, re]) => re.test(p.command));
		const named = /\s--deployment[ =](\S+)/.exec(p.command)?.[1] ?? null;
		if (kind) found.push({ pid: p.pid, writer: kind[0], ...(named ? { deployment: named } : {}) });
	}
	return found;
}

/**
 * The writer processes of THIS deployment among `found` (`writerProcesses`): `{ ours, others }`. A process is another
 * deployment's only when what it says proves it: its working directory (`cwdOf`, a service's is its deployment folder)
 * is known and is another folder, and it names no `--deployment` that is this one. Anything unknown counts as ours, so
 * a doubt refuses the copy rather than lets a writer run through it.
 */
export async function ownWriterProcesses(found, { cwd, cwdOf, realpath = (p) => nodeFs.realpathSync(p) }) {
	const real = (p) => {
		try {
			return realpath(p);
		} catch {
			return resolve(p);
		}
	};
	const here = real(cwd);
	const ours = [];
	const others = [];
	for (const p of found) {
		if (p.deployment && real(resolve(cwd, p.deployment)) === here) {
			ours.push(p);
			continue;
		}
		const at = await cwdOf(p.pid);
		if (typeof at === "string" && at !== "" && real(at) !== here) others.push(p);
		else ours.push(p);
	}
	return { ours, others };
}

/** A process's working directory: `/proc/<pid>/cwd` on Linux, `lsof` on macOS; null where it cannot be read. */
async function defaultProcessCwd(pid, { spawn = nodeSpawn, platform = process.platform } = {}) {
	if (platform === "linux") {
		try {
			return nodeFs.readlinkSync(`/proc/${pid}/cwd`);
		} catch {
			return null;
		}
	}
	if (platform !== "darwin") return null;
	const res = await runCmd(spawn, "lsof", ["-a", "-p", String(pid), "-d", "cwd", "-Fn"], { timeoutMs: 10_000 });
	return res.code === 0 ? (/^n(.+)$/m.exec(res.stdout)?.[1] ?? null) : null;
}

/** `ps -A -o pid=,command=` as `[{ pid, command }]`, or null where it cannot be asked (Windows, no `ps`). */
async function defaultProcesses({ spawn = nodeSpawn, platform = process.platform } = {}) {
	if (platform === "win32") return null;
	const res = await runCmd(spawn, "ps", ["-A", "-o", "pid=,command="]);
	if (res.code !== 0) return null;
	return res.stdout.split("\n").map((line) => /^\s*(\d+)\s+(.*)$/.exec(line)).filter(Boolean).map((m) => ({ pid: Number(m[1]), command: m[2] }));
}

/** A command's exit code and its output, or code null when it could not be started. Never throws. */
function runCmd(spawn, cmd, args, { stdinFile = null, stdoutFile = null, timeoutMs = 0, fs = nodeFs } = {}) {
	return new Promise((resolvePromise) => {
		let child;
		let inFd = null;
		let outFd = null;
		try {
			inFd = stdinFile ? fs.openSync(stdinFile, "r") : null;
			outFd = stdoutFile ? fs.openSync(stdoutFile, "wx", 0o600) : null;
			child = spawn(cmd, args, { stdio: [inFd ?? "ignore", outFd ?? "pipe", "pipe"] });
		} catch (error) {
			for (const fd of [inFd, outFd]) if (fd !== null) fs.closeSync(fd);
			resolvePromise({ code: null, stdout: "", stderr: String(error?.message ?? error) });
			return;
		}
		let stdout = "";
		let stderr = "";
		const timer = timeoutMs > 0 ? setTimeout(() => child.kill("SIGKILL"), timeoutMs) : null;
		child.stdout?.on("data", (d) => (stdout += d));
		child.stderr?.on("data", (d) => (stderr += d));
		const done = (code) => {
			if (timer) clearTimeout(timer);
			for (const fd of [inFd, outFd]) if (fd !== null) {
				try {
					fs.closeSync(fd);
				} catch {}
			}
			resolvePromise({ code, stdout, stderr });
		};
		child.on("error", () => done(null));
		child.on("close", (code) => done(code));
	});
}

/**
 * The writers in the order they stop (docs/backup.md: worker, receiver, console, sandbox gateway), each a controller
 * `{ id, label, state(), stop(), start() }`: `state()` resolves `{ running, cannot? }` (`running` null when it could not
 * be read; `cannot` when this command may not stop it), `stop()` and `start()` an exit code. The first three are the
 * units `pi-dispatch service` installs, stopped and started through it; the receiver may instead be the compose
 * receiver container of this folder. The gateway is a hand-installed systemd unit on Linux (user or system scope).
 */
export function defaultWriters({ env, cwd, home, platform, spawn = nodeSpawn, out, err }) {
	const serviceWriter = (which, label) => ({
		id: which,
		label,
		async state() {
			const { serviceUnitState } = await import("./service.mjs");
			const s = await serviceUnitState({ which, platform, home, spawn });
			if (s.system) return { running: true, cannot: `a system unit runs it (${s.system}), and this command never runs a root command: \`sudo systemctl stop ${s.system}\` first, and start it again yourself afterwards` };
			return { running: s.running };
		},
		async stop() {
			const { runService } = await import("./service.mjs");
			return runService(["stop", ...(which === "worker" ? [] : [`--${which}`])], { env, cwd, home, platform, spawn, out, err });
		},
		async start() {
			const { runService } = await import("./service.mjs");
			return runService(["start", ...(which === "worker" ? [] : [`--${which}`])], { env, cwd, home, platform, spawn, out, err });
		},
	});
	const writers = [serviceWriter("worker", "the worker"), serviceWriter("receiver", "the receiver")];
	writers.push(composeReceiverWriter({ cwd, spawn }));
	writers.push(serviceWriter("console", "the console"));
	if (platform === "linux") writers.push(gatewayWriter({ home, spawn }));
	return writers;
}

/** The compose receiver container of this folder (deploy/docker-compose.yml's `receiver` profile), when one runs. */
function composeReceiverWriter({ cwd, spawn }) {
	const names = [...new Set([`${composeProjectName(cwd)}-receiver-1`, "deploy-receiver-1"])];
	let mine = null;
	const find = async () => {
		for (const name of names) {
			const res = await runCmd(spawn, "docker", ["container", "inspect", name], { timeoutMs: 15_000 });
			if (res.code !== 0) continue;
			let info;
			try {
				info = JSON.parse(res.stdout)[0];
			} catch {
				continue;
			}
			const wd = info?.Config?.Labels?.["com.docker.compose.project.working_dir"];
			if (wd === cwd || wd === join(cwd, "deploy")) return { name, running: info?.State?.Running === true };
		}
		return null;
	};
	return {
		id: "receiver-container",
		label: "the receiver container",
		async state() {
			mine = await find();
			return { running: mine?.running === true };
		},
		async stop() {
			return (await runCmd(spawn, "docker", ["stop", mine.name], { timeoutMs: 120_000 })).code;
		},
		async start() {
			return (await runCmd(spawn, "docker", ["start", mine.name], { timeoutMs: 120_000 })).code;
		},
	};
}

/** The sandbox gateway's systemd unit (deploy/sandbox-gateway.service), user scope stopped here, system scope named. */
function gatewayWriter({ home, spawn }) {
	const unit = "sandbox-gateway.service";
	const active = async (args) => {
		const res = await runCmd(spawn, "systemctl", [...args, "show", "--property=ActiveState", unit], { timeoutMs: 15_000 });
		if (res.code !== 0) return null;
		const state = /^ActiveState=(\S*)$/m.exec(res.stdout)?.[1];
		return state === undefined ? null : !["inactive", "failed"].includes(state);
	};
	const userUnit = join(home, ".config", "systemd", "user", unit);
	return {
		id: "sandbox-gateway",
		label: "the sandbox gateway",
		async state() {
			if (nodeFs.existsSync(join("/etc/systemd/system", unit)) && (await active([])) !== false) return { running: true, cannot: `a system unit runs it (${unit}), and this command never runs a root command: \`sudo systemctl stop ${unit}\` first, and start it again yourself afterwards` };
			if (!nodeFs.existsSync(userUnit)) return { running: false };
			return { running: await active(["--user"]) };
		},
		async stop() {
			return (await runCmd(spawn, "systemctl", ["--user", "stop", unit], { timeoutMs: 120_000 })).code;
		},
		async start() {
			return (await runCmd(spawn, "systemctl", ["--user", "start", unit], { timeoutMs: 120_000 })).code;
		},
	};
}

// ---------------------------------------------------------------------------------------------------------------------
// The deployment's Valkey on this host
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Where this host runs the deployment's Valkey, the way `up` and the deploy files run it:
 *   - `{ none: why }`: VALKEY_URL names another host, or no Valkey of this deployment runs here (the backup is then
 *     `files-only`);
 *   - `{ unknown: why }`: it could not be told (docker did not answer), which refuses rather than guess;
 *   - else a host: `{ kind, describe, volume, image, isRunning(), stop(), start(), othersOnVolume(), archive(to),
 *     restore(from) }`. The rootless Podman venue's Quadlet unit (`pi-dispatch-valkey.service`, stopped and started
 *     through systemd, since it runs its container with `--rm`), else the container `up` starts (`pi-dispatch-valkey`)
 *     or compose's `valkey` of this folder, each only when it is PROVABLY this deployment's (`valkeyContainerIsOurs`),
 *     its volume read off the container's own mounts.
 * The archive streams the volume through `tar` in a short-lived container of the Valkey's own image, so nothing new is
 * pulled, no folder is bind-mounted, and the archive is owned by this account.
 */
export async function findValkeyHost({ env, cwd, home, spawn = nodeSpawn, fs = nodeFs, realpath = (p) => fs.realpathSync(p) }) {
	const target = valkeyTarget(env.VALKEY_URL);
	if (target.error) return { unknown: target.error };
	if (!isLoopbackHost(target.host)) return { none: `VALKEY_URL names ${target.host}, so this host keeps files only; the host that runs the Valkey takes the volume` };
	const quadlet = join(quadletDir(home), "pi-dispatch-valkey.container");
	if (fs.existsSync(quadlet)) {
		let image = `docker.io/${VALKEY_IMAGE}`;
		try {
			image = /^Image=(.+)$/m.exec(fs.readFileSync(quadlet, "utf8"))?.[1]?.trim() || image;
		} catch {}
		return volumeHost({ kind: "podman", bin: "podman", spawn, fs, volume: "pi-dispatch-valkey-data", image, describe: "the pi-dispatch-valkey Quadlet unit (rootless Podman)", unit: "pi-dispatch-valkey.service" });
	}
	let deployment = cwd;
	try {
		deployment = realpath(cwd);
	} catch {}
	const dirs = [deployment, cwd];
	const names = [...new Set(["pi-dispatch-valkey", `${composeProjectName(cwd)}-valkey-1`, "deploy-valkey-1"])];
	let answered = false;
	for (const name of names) {
		const res = await runCmd(spawn, "docker", ["container", "inspect", name], { timeoutMs: 15_000 });
		if (res.code === null) return { none: "docker is not installed here, so no Valkey container of this deployment runs on this host" };
		if (res.code !== 0) {
			if (/no such (container|object)/i.test(res.stderr)) {
				answered = true;
				continue;
			}
			return { unknown: `docker container inspect ${name} exited ${res.code}` };
		}
		answered = true;
		let info;
		try {
			info = JSON.parse(res.stdout)[0];
		} catch {
			return { unknown: `docker container inspect ${name} printed no record` };
		}
		if (!valkeyContainerIsOurs(info, { dirs, port: target.port })) continue;
		const mount = (info?.Mounts ?? []).find((m) => m?.Destination === "/data" && m?.Type === "volume" && typeof m?.Name === "string");
		if (!mount) return { unknown: `${name} keeps its data in no named volume at /data, so there is no volume to archive` };
		return volumeHost({ kind: "docker", bin: "docker", spawn, fs, volume: mount.Name, image: info?.Config?.Image ?? VALKEY_IMAGE, describe: `the ${name} container`, container: name });
	}
	return { none: answered ? "no Valkey container of this deployment runs on this host" : "docker did not answer" };
}

function volumeHost({ kind, bin, spawn, fs, volume, image, describe, unit = null, container = null }) {
	const stopTimeout = { timeoutMs: 120_000 };
	return {
		kind,
		describe,
		volume,
		image,
		container,
		unit,
		async isRunning() {
			if (unit) {
				const res = await runCmd(spawn, "systemctl", ["--user", "show", "--property=ActiveState", unit], { timeoutMs: 15_000 });
				const state = /^ActiveState=(\S*)$/m.exec(res.stdout)?.[1];
				return res.code !== 0 || state === undefined ? null : !["inactive", "failed"].includes(state);
			}
			const res = await runCmd(spawn, bin, ["container", "inspect", "--format", "{{.State.Running}}", container], { timeoutMs: 15_000 });
			return res.code !== 0 ? null : res.stdout.trim() === "true";
		},
		async stop() {
			return (unit ? await runCmd(spawn, "systemctl", ["--user", "stop", unit], stopTimeout) : await runCmd(spawn, bin, ["stop", container], stopTimeout)).code === 0;
		},
		async start() {
			return (unit ? await runCmd(spawn, "systemctl", ["--user", "start", unit], stopTimeout) : await runCmd(spawn, bin, ["start", container], stopTimeout)).code === 0;
		},
		/** Running containers that mount the volume, by name, or null when that could not be read. */
		async othersOnVolume() {
			const res = await runCmd(spawn, bin, ["ps", "--filter", `volume=${volume}`, "--format", "{{.Names}}"], { timeoutMs: 15_000 });
			return res.code !== 0 ? null : res.stdout.split("\n").map((l) => l.trim()).filter(Boolean);
		},
		async archive(to) {
			const res = await runCmd(spawn, bin, ["run", "--rm", "--network", "none", "-v", `${volume}:/data:ro`, "--entrypoint", "tar", image, "czf", "-", "-C", "/data", "."], { stdoutFile: to, timeoutMs: 30 * 60_000, fs });
			return res.code === 0 ? { ok: true } : { ok: false, why: `${bin} run tar exited ${res.code}${res.stderr ? `: ${res.stderr.trim().split("\n").pop()}` : ""}` };
		},
		async restore(from) {
			const res = await runCmd(spawn, bin, ["run", "--rm", "-i", "--network", "none", "-v", `${volume}:/data`, "--entrypoint", "sh", image, "-c", "find /data -mindepth 1 -delete && tar xzf - -C /data"], { stdinFile: from, timeoutMs: 30 * 60_000, fs });
			return res.code === 0 ? { ok: true } : { ok: false, why: `${bin} run tar exited ${res.code}${res.stderr ? `: ${res.stderr.trim().split("\n").pop()}` : ""}` };
		},
	};
}

// ---------------------------------------------------------------------------------------------------------------------
// What Valkey says: running jobs, the drain, the facts a later --check judges
// ---------------------------------------------------------------------------------------------------------------------

/** This host's queues, as `service restart --drain` names them: the shared one, and its own when PI_WORKER_NAME is set. */
async function hostQueueNames(env) {
	const { QUEUE, hostQueueName } = await import("./queue.mjs");
	return env.PI_WORKER_NAME ? [QUEUE, hostQueueName(workerName(env))] : [QUEUE];
}

const within = (promise, ms, what) =>
	new Promise((resolvePromise, reject) => {
		const t = setTimeout(() => reject(new Error(`${what} did not answer within ${Math.round(ms / 1000)} s`)), ms);
		Promise.resolve(promise).then(
			(v) => (clearTimeout(t), resolvePromise(v)),
			(e) => (clearTimeout(t), reject(e)),
		);
	});

/**
 * The reads and writes the commands make in the deployment's Valkey, every one through a fail-fast client opened for
 * it and closed after, since Valkey itself is stopped and started in between:
 *   runningJobs()  this host's running jobs `[{ id, what }]` (its own queue's, and the shared queue's it processes);
 *   pause()        pauses this host's queues not already paused, `{ held, kept }`;
 *   resume(names)  resumes those;
 *   facts(nowMs)   `{ valkey, dollarWindows, held }` for a later `restore --check`;
 *   heldNow()      the held job ids now (`wait:held`);
 *   ready()        whether it answers PING.
 */
export function defaultLive({ env, cwd }) {
	const urlOf = async () => (await import("./connection.mjs")).cliValkeyUrl(env, { cwd, warn: () => {} });
	const withClient = async (fn) => {
		const { makeRedisClient, valkeyClientContext } = await import("./connection.mjs");
		const client = makeRedisClient(await urlOf(), { failFast: true, lazyConnect: true, disconnectTimeoutMs: 0, context: valkeyClientContext({ env, cwd }) });
		client.on?.("error", () => {});
		try {
			await within(client.connect(), 10_000, "Valkey");
			return await within(fn(client), 15_000, "Valkey");
		} finally {
			try {
				client.disconnect();
			} catch {}
		}
	};
	const withQueues = async (fn) => {
		const { makeQueue } = await import("./queue.mjs");
		const { parseConnection, valkeyClientContext } = await import("./connection.mjs");
		const url = await urlOf();
		const names = await hostQueueNames(env);
		const queues = [];
		try {
			for (const name of names) queues.push({ name, queue: makeQueue(parseConnection(url, { failFast: true, context: valkeyClientContext({ env, cwd }) }), { name, metaWrite: false }) });
			return await within(fn(queues), 20_000, "Valkey");
		} finally {
			for (const { queue } of queues) await queue.close().catch(() => {});
		}
	};
	return {
		async runningJobs() {
			const { QUEUE } = await import("./queue.mjs");
			const { targetFor } = await import("./run-history.mjs");
			const me = workerName(env);
			return withQueues(async (queues) => {
				const jobs = [];
				for (const { name, queue } of queues) {
					for (const job of await queue.getJobs(["active"], 0, 999)) {
						if (!job || (name === QUEUE && job.processedBy !== me)) continue;
						let target = null;
						try {
							target = targetFor(job.data?.kind ?? job.name, job.data ?? {});
						} catch {}
						jobs.push({ id: String(job.id), what: [job.data?.kind ?? job.name, target, job.data?.flow ? `flow ${job.data.flow}` : null].filter(Boolean).join(", ") });
					}
				}
				return jobs;
			});
		},
		async pause() {
			return withQueues(async (queues) => {
				const held = [];
				const kept = [];
				for (const { name, queue } of queues) {
					if ((await queue.isPaused()) === true) kept.push(name);
					else {
						await queue.pause();
						held.push(name);
					}
				}
				return { held, kept };
			});
		},
		async resume(names) {
			return withQueues(async (queues) => {
				for (const { name, queue } of queues) if (names.includes(name)) await queue.resume();
			});
		},
		async facts(nowMs) {
			const url = await urlOf();
			return withClient(async (client) => {
				const at = deploymentWindowsAt(nowMs);
				const keys = DEPLOYMENT_WINDOWS.map((w) => at[w].key);
				const values = await client.mget(...keys);
				const dollarWindows = Object.fromEntries(keys.map((k, i) => [k, values[i] ?? null]));
				const ids = (await client.smembers("wait:held")).sort().slice(0, 500);
				const held = [];
				for (const id of ids) {
					const [target, label] = await client.hmget(`wait:job:${id}`, "target", "label");
					if (target === null && label === null) continue;
					held.push({ id, target, label });
				}
				return { valkey: valkeyEndpointTag(url), dollarWindows, held };
			});
		},
		async heldNow() {
			return withClient(async (client) => new Set(await client.smembers("wait:held")));
		},
		async ready() {
			try {
				return (await withClient((client) => client.ping())) === "PONG";
			} catch {
				return false;
			}
		},
	};
}

// ---------------------------------------------------------------------------------------------------------------------
// The commands
// ---------------------------------------------------------------------------------------------------------------------

const BACKUP_USAGE = `pi-dispatch backup <folder> [--drain [--drain-timeout <s>]] [--yes] [--with-sessions]
  stops the writers (worker, receiver, console, sandbox gateway), copies the Valkey volume where this host runs it and
  every stateful file with its timestamps, writes manifest.json, and starts everything again (docs/backup.md)
pi-dispatch restore <folder> --check
  changes nothing: refuses a backup a newer release wrote or whose checksums do not match, and lists what it brings back
pi-dispatch restore <folder> [--drain [--drain-timeout <s>]] [--yes] [--files-only]
  stops the writers, puts the files and the volume back, starts everything again and runs doctor
`;

/** The seams and their defaults, shared by both commands. */
function contextOf(deps) {
	const env = deps.env ?? process.env;
	const platform = deps.platform ?? process.platform;
	const out = deps.out ?? ((s) => process.stdout.write(s));
	const err = deps.err ?? ((s) => process.stderr.write(s));
	const spawn = deps.spawn ?? nodeSpawn;
	const fs = deps.fs ?? nodeFs;
	return {
		env,
		platform,
		out,
		err,
		spawn,
		fs,
		cwd: deps.cwd ?? process.cwd(),
		// The account's home, as every store default is resolved under it.
		home: deps.home ?? homedir(),
		now: deps.now ?? (() => Date.now()),
		sleep: deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))),
		isTTY: deps.isTTY ?? process.stdin.isTTY === true,
		ask: deps.ask ?? defaultAsk,
		pid: deps.pid ?? process.pid,
		stopWaitMs: deps.stopWaitMs ?? STOP_WAIT_MS,
		readyWaitMs: deps.readyWaitMs ?? READY_WAIT_MS,
		pollMs: deps.pollMs ?? 1000,
		deploymentEnv: deps.deploymentEnv ?? ((e, keys, opts) => cliDeploymentEnv(e, keys, opts)),
		writers: deps.writers ?? null,
		processes: deps.processes ?? (() => defaultProcesses({ spawn, platform })),
		processCwd: deps.processCwd ?? ((pid) => defaultProcessCwd(pid, { spawn, platform })),
		valkeyHost: deps.valkeyHost ?? ((c) => findValkeyHost({ ...c, spawn, fs })),
		live: deps.live ?? ((c) => defaultLive(c)),
		runDoctor: deps.runDoctor ?? (async (e) => (await import("./doctor.mjs")).runDoctor(e, { publish: true })),
		versions: deps.versions ?? ownVersions,
	};
}

async function defaultAsk(question) {
	const { createInterface } = await import("node:readline/promises");
	const rl = createInterface({ input: process.stdin, output: process.stdout });
	try {
		return await rl.question(question);
	} catch {
		return "";
	} finally {
		rl.close();
	}
}

/** This release and the components found beside it: `{ "pi-dispatch", receiver, console }` (null where none is). */
function ownVersions() {
	const read = (path) => {
		try {
			return JSON.parse(nodeFs.readFileSync(path, "utf8")).version ?? null;
		} catch {
			return null;
		}
	};
	const near = (specifier, up) => {
		try {
			return read(join(dirname(fileURLToPath(import.meta.resolve(specifier))), ...up, "package.json"));
		} catch {
			return null;
		}
	};
	return { "pi-dispatch": read(fileURLToPath(new URL("../package.json", import.meta.url))), receiver: near("@edgehero/pi-dispatch-receiver/start", [".."]), console: near("@edgehero/pi-dispatch-admin/dist/console.mjs", [".."]) };
}

const refuse = (ctx, message) => {
	ctx.err(`error: ${message}\n`);
	return 1;
};
const usage = (ctx, message) => {
	ctx.err(`error: ${message}\n${BACKUP_USAGE}`);
	return 2;
};
const listed = (items) => (items.length > LISTED ? `${items.slice(0, LISTED).join("; ")}; and ${items.length - LISTED} more` : items.join("; "));

function drainTimeoutOf(values) {
	if (values["drain-timeout"] !== undefined && !values.drain) return { error: "--drain-timeout goes with --drain" };
	const s = Number(values["drain-timeout"] ?? DRAIN_TIMEOUT_S);
	return Number.isFinite(s) && s > 0 ? { seconds: s } : { error: `--drain-timeout must be a positive number of seconds, got: ${values["drain-timeout"]}` };
}

/** The deployment env, or a refusal: this shell's values, else the `.env`'s, refusing a disagreement (`cliDeploymentEnv`). */
function deploymentOf(ctx) {
	const got = ctx.deploymentEnv(ctx.env, BACKUP_ENV_KEYS, { cwd: ctx.cwd, platform: ctx.platform });
	return got.problem ? { problem: got.problem } : { env: { ...ctx.env, ...got.env } };
}

/**
 * Asks about this host's running jobs before anything stops: none, or `--drain`, or `--yes`, or a person's yes on a
 * terminal goes on; anything else refuses with the list. A list that cannot be read goes on only with `--yes`.
 */
async function runningJobsGate(ctx, live, values, verb) {
	let jobs;
	try {
		jobs = await live.runningJobs();
	} catch (error) {
		if (values.yes) {
			ctx.out(`note: which jobs run on this host could not be read (${error.message}); --yes goes on\n`);
			return true;
		}
		refuse(ctx, `which jobs run on this host could not be read (${error.message}), so nothing was stopped. Pass --yes to ${verb} anyway (a running job is interrupted)`);
		return false;
	}
	if (jobs.length === 0) return true;
	ctx.out(`${jobs.length} job(s) run on this host now: ${listed(jobs.map((j) => `${j.id} (${j.what})`))}\n`);
	if (values.drain) return true;
	if (values.yes) {
		ctx.out("--yes: stopping the worker interrupts them, as `pi-dispatch service stop` does\n");
		return true;
	}
	if (!ctx.isTTY) {
		refuse(ctx, `nothing was stopped: there is no terminal to ask whether to interrupt them. Pass --drain to let them finish first (this host's queues are paused meanwhile), or --yes to interrupt them`);
		return false;
	}
	const answer = String((await ctx.ask(`Stop the worker now and interrupt ${jobs.length === 1 ? "it" : "them"}? (--drain waits for them instead) [y/N] `)) ?? "").trim();
	if (/^y(es)?$/i.test(answer)) return true;
	refuse(ctx, "nothing was stopped");
	return false;
}

/** `--drain`: this host's queues paused, then a wait until no job runs here. `{ held }`, or null after a refusal. */
async function drainFirst(ctx, live, seconds) {
	let paused;
	try {
		paused = await live.pause();
	} catch (error) {
		refuse(ctx, `could not pause this host's queues (${error.message}), so nothing was stopped`);
		return null;
	}
	ctx.out(`paused ${paused.held.join(" and ") || "nothing (already paused)"}: no new job starts here; waiting for the running ones to finish\n`);
	const deadline = ctx.now() + seconds * 1000;
	for (;;) {
		let jobs;
		try {
			jobs = await live.runningJobs();
		} catch (error) {
			jobs = null;
			ctx.out(`  could not read the running jobs (${error.message}), asking again\n`);
		}
		if (jobs !== null && jobs.length === 0) return paused;
		if (ctx.now() >= deadline) {
			await resumeHeld(ctx, live, paused.held);
			refuse(ctx, `the drain timed out after ${seconds} s with job(s) still running, so nothing was stopped`);
			return null;
		}
		if (jobs !== null) ctx.out(`  ${jobs.length} running, waiting\n`);
		await ctx.sleep(2000);
	}
}

async function resumeHeld(ctx, live, held) {
	if (!held || held.length === 0) return true;
	try {
		await live.resume(held);
		ctx.out(`resumed ${held.join(" and ")}\n`);
		return true;
	} catch (error) {
		ctx.err(`error: ${held.join(" and ")} STAY PAUSED (${error.message}): run \`pi-dispatch resume\` once Valkey answers\n`);
		return false;
	}
}

async function waitStopped(ctx, check) {
	const deadline = ctx.now() + ctx.stopWaitMs;
	for (;;) {
		if ((await check()) === false) return true;
		if (ctx.now() >= deadline) return false;
		await ctx.sleep(ctx.pollMs);
	}
}

/**
 * Stops the running writers in order and sees each one stopped, then looks for any writer process still running (a
 * hand-run one). Every writer it stopped is pushed onto `stopped`, so the caller starts each again whatever happens.
 * Resolves null when all are stopped, else the refusal's words.
 */
async function stopWriters(ctx, writers, stopped, nothing = "Nothing was copied") {
	const lower = nothing[0].toLowerCase() + nothing.slice(1);
	for (const w of writers) {
		const s = await w.state();
		if (s.cannot) return `${w.label}: ${s.cannot}. ${nothing}`;
		if (s.running === null) return `whether ${w.label} runs could not be read from its service manager, so ${lower}`;
		if (!s.running) continue;
		ctx.out(`stopping ${w.label}\n`);
		stopped.push(w);
		const code = await w.stop();
		if (code !== 0) return `${w.label} did not stop (exit ${code}), so ${lower}`;
		if (!(await waitStopped(ctx, async () => (await w.state()).running))) return `${w.label} still runs ${Math.round(ctx.stopWaitMs / 1000)} s after its stop, so ${lower}`;
	}
	const listing = await ctx.processes();
	if (listing === null) {
		ctx.out("note: the process list could not be read here, so only the service units were checked for writers\n");
		return null;
	}
	const { ours: left, others } = await ownWriterProcesses(writerProcesses(listing, ctx.pid), { cwd: ctx.cwd, cwdOf: ctx.processCwd });
	if (others.length > 0) ctx.out(`note: left running, another deployment folder's: ${others.map((p) => `${p.writer} (pid ${p.pid})`).join(", ")}\n`);
	if (left.length > 0) return `writers still run: ${left.map((p) => `${p.writer} (pid ${p.pid})`).join(", ")}. Stop each first (one run by hand stops with Ctrl-C in its terminal; one of another deployment on this host stops as that deployment does) and run this again. ${nothing}`;
	return null;
}

/** Valkey, then the writers in reverse, then the queues a drain paused. True when everything came back. */
async function startAgain(ctx, { valkey, stopped, live, drained }) {
	let ok = true;
	if (valkey) {
		ctx.out(`starting ${valkey.describe}\n`);
		if (!(await valkey.start())) {
			ok = false;
			ctx.err(`error: ${valkey.describe} did not start: start it by hand (\`pi-dispatch up\`, or its unit)\n`);
		} else {
			const deadline = ctx.now() + ctx.readyWaitMs;
			while (!(await live.ready())) {
				if (ctx.now() >= deadline) {
					ctx.err(`error: Valkey started but does not answer after ${Math.round(ctx.readyWaitMs / 1000)} s; the writers are started anyway and wait for it\n`);
					break;
				}
				await ctx.sleep(ctx.pollMs);
			}
		}
	}
	for (const w of [...stopped].reverse()) {
		ctx.out(`starting ${w.label}\n`);
		const code = await w.start();
		if (code !== 0) {
			ok = false;
			ctx.err(`error: ${w.label} did not start again (exit ${code}): start it by hand\n`);
		}
	}
	if (drained) ok = (await resumeHeld(ctx, live, drained.held)) && ok;
	return ok;
}

/** Stops the deployment's Valkey and sees it stopped, with no other container on its volume. Null, or the refusal. */
async function stopValkey(ctx, valkey) {
	ctx.out(`stopping ${valkey.describe}\n`);
	if (!(await valkey.stop())) return `${valkey.describe} did not stop`;
	if (!(await waitStopped(ctx, () => valkey.isRunning()))) return `${valkey.describe} still runs after its stop`;
	const others = await valkey.othersOnVolume();
	if (others === null) return `which containers mount ${valkey.volume} could not be read`;
	if (others.length > 0) return `${valkey.volume} is still mounted by ${others.join(", ")}, so a copy of it would not be consistent`;
	return null;
}

/** `pi-dispatch backup <folder>`. */
export async function runBackup(argv = [], deps = {}) {
	const ctx = contextOf(deps);
	let values;
	let positionals;
	try {
		({ values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: { drain: { type: "boolean", default: false }, "drain-timeout": { type: "string" }, yes: { type: "boolean", default: false }, "with-sessions": { type: "boolean", default: false } } }));
	} catch (error) {
		return usage(ctx, error.message);
	}
	if (positionals.length !== 1) return usage(ctx, "backup takes one folder");
	const timeout = drainTimeoutOf(values);
	if (timeout.error) return usage(ctx, timeout.error);
	const folder = resolve(ctx.cwd, positionals[0]);
	const fs = ctx.fs;
	try {
		if (fs.readdirSync(folder).length > 0) return refuse(ctx, `${folder} is not empty: a backup goes into a new or empty folder, so two backups never mix. Nothing was stopped`);
	} catch (error) {
		if (error?.code !== "ENOENT") return refuse(ctx, `${folder} cannot be used (${error?.code ?? error?.message}). Nothing was stopped`);
	}
	const dep = deploymentOf(ctx);
	if (dep.problem) return refuse(ctx, `${dep.problem}. Nothing was stopped`);
	const withSessions = values["with-sessions"];
	const stores = resolveStores({ env: dep.env, cwd: ctx.cwd, home: ctx.home, fs });
	const inStore = stores.filter((s) => (s.path && (sameOrInside(folder, s.path) || sameOrInside(s.path, folder)) && s.kind === "dir")).map((s) => `${s.id} (${s.path})`);
	if (inStore.length > 0) return refuse(ctx, `${folder} overlaps a store it copies: ${inStore.join(", ")}. Choose a folder outside them. Nothing was stopped`);
	const valkey = await ctx.valkeyHost({ env: dep.env, cwd: ctx.cwd, home: ctx.home });
	if (valkey.unknown) return refuse(ctx, `whether this host runs the deployment's Valkey could not be told (${valkey.unknown}). Nothing was stopped`);
	const scope = valkey.none ? "files-only" : "full";
	ctx.out(scope === "full" ? `scope: full (this host runs the deployment's Valkey: ${valkey.describe}, volume ${valkey.volume})\n` : `scope: files-only (${valkey.none})\n`);
	const live = ctx.live({ env: dep.env, cwd: ctx.cwd, now: ctx.now });
	if (!(await runningJobsGate(ctx, live, values, "back up"))) return 1;
	const drained = values.drain ? await drainFirst(ctx, live, timeout.seconds) : null;
	if (values.drain && !drained) return 1;
	const writers = ctx.writers ?? defaultWriters({ env: dep.env, cwd: ctx.cwd, home: ctx.home, platform: ctx.platform, spawn: ctx.spawn, out: ctx.out, err: ctx.err });
	const stopped = [];
	let valkeyStopped = false;
	let manifest = null;
	let failed = null;
	try {
		failed = await stopWriters(ctx, writers, stopped);
		if (!failed) {
			let facts;
			try {
				facts = await live.facts(ctx.now());
			} catch (error) {
				facts = { error: String(error?.message ?? error) };
				ctx.out(`note: the counters and the wait list could not be read (${facts.error}), so a later \`restore --check\` cannot judge them\n`);
			}
			fs.mkdirSync(join(folder, FILES_DIR), { recursive: true, mode: 0o700 });
			fs.chmodSync(folder, 0o700);
			const entries = [];
			let valkeyEntry = null;
			if (!valkey.none) {
				valkeyStopped = true;
				failed = await stopValkey(ctx, valkey);
				if (!failed) {
					ctx.out(`archiving ${valkey.volume}\n`);
					const to = join(folder, VALKEY_ARCHIVE);
					const done = await valkey.archive(to);
					if (!done.ok) failed = `the volume could not be archived (${done.why})`;
					else {
						const h = hashFile(to, { fs });
						if (!h) failed = "the volume's archive could not be read back";
						else valkeyEntry = { store: "valkey", path: `volume:${valkey.volume}`, rel: VALKEY_ARCHIVE, name: VALKEY_ARCHIVE, size: h.size, sha256: h.sha256, mode: 0o600, mtimeMs: null };
					}
				}
			}
			if (!failed) {
				const { entries: files, links } = collectEntries(stores, { fs, withSessions });
				for (const e of files) {
					const copied = copyHashed(e.path, join(folder, ...e.name.split("/")), { fs, mode: e.mode, mtimeMs: e.mtimeMs });
					entries.push({ ...e, size: copied.size, sha256: copied.sha256 });
				}
				if (valkeyEntry) entries.push(valkeyEntry);
				if (links.length > 0) ctx.out(`note: ${links.length} symbolic link(s) inside the stores were not followed or copied: ${listed(links)}\n`);
				const secretStores = new Set(stores.filter((s) => s.secret).map((s) => s.id));
				const versions = ctx.versions();
				manifest = {
					format: BACKUP_FORMAT,
					at: new Date(ctx.now()).toISOString(),
					scope,
					host: workerName(dep.env),
					deployment: ctx.cwd,
					withSessions,
					versions: { ...versions, triggersFile: triggersVersionOf(stores, fs), valkeyImage: valkey.none ? null : valkey.image },
					stores: stores.filter((s) => withSessions || !s.sessions).map((s) => ({ id: s.id, kind: s.kind, path: s.path ?? null, paths: s.paths ?? undefined, secret: s.secret })),
					valkey: valkey.none ? null : { kind: valkey.kind, volume: valkey.volume, image: valkey.image, name: VALKEY_ARCHIVE },
					facts,
					entries: entries.map((e) => ({ store: e.store, path: e.path, name: e.name, size: e.size, sha256: e.sha256, mode: e.mode, mtimeMs: e.mtimeMs })),
					secret: entries.filter((e) => secretStores.has(e.store)).map((e) => e.name),
				};
				writeAtomically(join(folder, MANIFEST_NAME), `${JSON.stringify(manifest, null, 2)}\n`, fs);
			}
		}
	} catch (error) {
		failed = `the copy failed (${error?.code ?? error?.message ?? error})`;
	} finally {
		const back = await startAgain(ctx, { valkey: valkeyStopped ? valkey : null, stopped, live, drained });
		if (!back && !failed) failed = "the copy is complete, but not everything started again (above)";
	}
	if (failed) {
		const partial = manifest === null && fs.existsSync(folder) ? ` ${folder} holds no manifest.json, so it is no backup: remove it before trying again.` : "";
		return refuse(ctx, `${failed}.${partial}`);
	}
	ctx.out(`backup written to ${folder}: ${manifest.entries.length} entr${manifest.entries.length === 1 ? "y" : "ies"}, scope ${scope}, at ${manifest.at}\n`);
	if (manifest.secret.length > 0) ctx.out(`SECRET, keep these encrypted and never in a repository: ${listed(manifest.secret)}\n`);
	ctx.out("the Valkey archive and the run history are personal data (issue text in queued jobs, ids in records): keep the whole folder private\n");
	return 0;
}

function triggersVersionOf(stores, fs) {
	const path = stores.find((s) => s.id === "triggers")?.path;
	try {
		const raw = JSON.parse(fs.readFileSync(path, "utf8"));
		return Array.isArray(raw) ? 1 : Number.isSafeInteger(raw?.version) ? raw.version : 1;
	} catch {
		return null;
	}
}

function writeAtomically(path, text, fs, mode = 0o600) {
	const tmp = `${path}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
	fs.writeFileSync(tmp, text, { mode, flag: "wx" });
	fs.renameSync(tmp, path);
}

// ---------------------------------------------------------------------------------------------------------------------
// Restore
// ---------------------------------------------------------------------------------------------------------------------

/** An archive name a manifest may carry: under `files/` (or the Valkey archive), relative, no `..`, no empty part. */
function safeName(name) {
	if (typeof name !== "string" || name === "" || name.includes("\\") || name.includes("\0")) return false;
	if (name === VALKEY_ARCHIVE) return true;
	const parts = name.split("/");
	return parts[0] === FILES_DIR && parts.length >= 3 && parts.every((p) => p !== "" && p !== "." && p !== "..");
}

/**
 * Reads `manifest.json` and refuses what this release must not restore, before anything changes: no manifest, one this
 * release cannot read, one a newer release wrote (its format or its release), an archive name outside the folder, and
 * an entry whose file is missing or whose size or sha256 does not match. `{ manifest }` or `{ refused }`.
 */
export function readManifest(folder, { fs = nodeFs, own = ownVersions()["pi-dispatch"] } = {}) {
	let manifest;
	try {
		manifest = JSON.parse(fs.readFileSync(join(folder, MANIFEST_NAME), "utf8"));
	} catch (error) {
		return { refused: `${join(folder, MANIFEST_NAME)} could not be read (${error?.code ?? "not JSON"}): this is no backup \`pi-dispatch backup\` finished` };
	}
	if (!Number.isSafeInteger(manifest?.format) || manifest.format < 1) return { refused: "the manifest names no format this release reads" };
	const wrote = manifest.versions?.["pi-dispatch"];
	if (manifest.format > BACKUP_FORMAT || (typeof wrote === "string" && typeof own === "string" && compareVersions(wrote, own) > 0)) {
		return { refused: `a newer pi-dispatch wrote this backup (${typeof wrote === "string" ? wrote : `format ${manifest.format}`}; this is ${own ?? "an unknown release"}): upgrade this host first, then restore. Nothing was changed` };
	}
	if (!Array.isArray(manifest.entries)) return { refused: "the manifest lists no entries" };
	const bad = manifest.entries.filter((e) => !safeName(e?.name));
	if (bad.length > 0) return { refused: `the manifest names ${bad.length} archive path(s) outside its folder, so it is not restored` };
	const mismatched = [];
	for (const e of manifest.entries) {
		const h = hashFile(join(folder, ...e.name.split("/")), { fs });
		if (!h) mismatched.push(`${e.name} (missing)`);
		else if (h.size !== e.size || h.sha256 !== e.sha256) mismatched.push(`${e.name} (${h.size !== e.size ? `size ${h.size}, the manifest says ${e.size}` : "its sha256 differs"})`);
	}
	if (mismatched.length > 0) return { refused: `${mismatched.length} entr${mismatched.length === 1 ? "y does" : "ies do"} not match the manifest: ${listed(mismatched)}. The backup was changed or cut short since it was written; nothing was changed` };
	return { manifest };
}

/** A triggers file's entries, or null. */
function triggerEntries(text) {
	try {
		const raw = JSON.parse(text);
		const list = Array.isArray(raw) ? raw : raw?.triggers;
		return Array.isArray(list) ? list : null;
	} catch {
		return null;
	}
}

/** One-shots spent in `current` (`on.disarmed`) whose entry at the same place in `backup` is not spent. */
export function oneShotsFiringAgain(currentText, backupText) {
	const now = triggerEntries(currentText);
	const then = triggerEntries(backupText);
	if (!now || !then) return [];
	const found = [];
	now.forEach((t, i) => {
		if (t?.on?.disarmed === undefined || t.on.once !== true) return;
		const old = then[i];
		if (!old || old.on?.once !== true || old.on?.disarmed !== undefined) return;
		if (old.on?.number !== t.on.number || old.run?.flow !== t.run?.flow || old.on?.type !== t.on.type) return;
		found.push(`trigger ${i} (${t.on.type ?? "?"} #${t.on.number ?? "?"}${t.run?.flow ? `, flow ${t.run.flow}` : ""}), spent ${t.on.disarmed?.at ?? "?"} by job ${t.on.disarmed?.jobId ?? "?"}`);
	});
	return found;
}

/**
 * What restoring `manifest` from `folder` brings back, judged on this host now: `{ oneShots, windows, held, newer,
 * notes }`, each a list of lines. Changes nothing.
 *   - one-shots spent now and not in the backup's `triggers.json`: they fire again;
 *   - the deployment dollar windows doctor's `dollars.window-reset` would warn about once the backup's counters are
 *     back (`doctorDollarWindows`, its counter read answered from the manifest's facts), against this host's records;
 *   - the held jobs of the backup's wait list that are not held now: they come back held;
 *   - the run records newer than the backup, which a restore keeps as they are.
 */
export async function restoreFindings({ folder, manifest, env, cwd, home, live, now = () => Date.now(), fs = nodeFs, judgeWindows = null }) {
	const notes = [];
	const stores = resolveStores({ env, cwd, home, fs });
	const pathOf = (id) => stores.find((s) => s.id === id)?.path ?? null;
	const entryOf = (id) => manifest.entries.find((e) => e.store === id);
	const read = (path) => {
		try {
			return fs.readFileSync(path, "utf8");
		} catch {
			return null;
		}
	};
	const triggersEntry = entryOf("triggers");
	const oneShots = triggersEntry ? oneShotsFiringAgain(read(pathOf("triggers")), read(join(folder, ...triggersEntry.name.split("/")))) : [];
	let windows = [];
	const facts = manifest.facts ?? {};
	if (facts.error || !facts.dollarWindows) notes.push(`the backup recorded no counters (${facts.error ?? "none read"}), so the spend windows are not judged`);
	else {
		const settingsEntry = entryOf("settings");
		const judgeEnv = settingsEntry ? { ...env, PI_SETTINGS_FILE: join(folder, ...settingsEntry.name.split("/")) } : env;
		const counters = facts.dollarWindows;
		const judge = judgeWindows ?? (async (args) => (await import("./doctor.mjs")).doctorDollarWindows(args));
		const url = (await import("./connection.mjs")).cliValkeyUrl(env, { cwd, warn: () => {} });
		const checks = await judge({ env: judgeEnv, home, url, localHost: workerName(env), seams: { wallClock: now, readDollarCounters: async ({ keys }) => keys.map((k) => (Object.hasOwn(counters, k) ? counters[k] : null)) } });
		windows = (Array.isArray(checks) ? checks : []).map((c) => c.label);
	}
	let held = [];
	if (Array.isArray(facts.held)) {
		let now = null;
		try {
			now = await live.heldNow();
		} catch (error) {
			notes.push(`the wait list now could not be read (${error.message}), so every held job of the backup is listed`);
		}
		held = facts.held.filter((h) => !now || !now.has(h.id)).map((h) => `${h.id}${h.target ? ` (${h.target}${h.label ? `, ${h.label}` : ""})` : ""}`);
	}
	const newer = [];
	const atMs = Date.parse(manifest.at);
	const logs = pathOf("run-history");
	if (logs && Number.isFinite(atMs)) {
		try {
			for (const name of fs.readdirSync(logs).sort()) {
				if (!name.endsWith(".json")) continue;
				const st = fs.statSync(join(logs, name));
				if (st.isFile() && st.mtimeMs > atMs) newer.push(name.slice(0, -5));
			}
		} catch {}
	}
	return { oneShots, windows, held, newer, notes };
}

function printFindings(ctx, f) {
	ctx.out(f.oneShots.length > 0 ? `one-shots that FIRE AGAIN (spent now, armed in the backup; delete their \`on.disarmed\` mark from the restored file only if a second run is wanted, else put it back after the restore): ${listed(f.oneShots)}\n` : "one-shots that fire again: none\n");
	ctx.out(f.windows.length > 0 ? `spend windows that UNDER-COUNT once the backup's counters are back: ${f.windows.join("; ")}\n` : "spend windows that under-count: none this host's records show\n");
	ctx.out(f.held.length > 0 ? `held jobs that COME BACK (held in the backup, not held now): ${listed(f.held)}\n` : "held jobs that come back: none\n");
	ctx.out(f.newer.length > 0 ? `run records newer than the backup, kept as they are: ${f.newer.length} (${listed(f.newer)})\n` : "run records newer than the backup: none\n");
	for (const n of f.notes) ctx.out(`note: ${n}\n`);
}

/** Where an entry goes on this host: its store's path now, or null when this host has none for it. */
function targetOf(entry, manifest, stores, cwd) {
	const store = stores.find((s) => s.id === entry.store);
	const rel = entry.name.split("/").slice(2).join("/");
	if (!store) return null;
	if (store.kind === "files") {
		const from = String(entry.path ?? "");
		const inFolder = typeof manifest.deployment === "string" && sameOrInside(from, manifest.deployment);
		return inFolder ? join(cwd, relative(manifest.deployment, from)) : from;
	}
	if (!store.path) return null;
	if (store.kind === "file") return store.path;
	return join(store.path, ...rel.split("/"));
}

/** Writes one entry's file into place: a temp file beside it, its mode and time, then a rename. */
function putBack(src, dst, entry, fs) {
	fs.mkdirSync(dirname(dst), { recursive: true, mode: 0o700 });
	const tmp = `${dst}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
	try {
		copyHashed(src, tmp, { fs, mode: Number.isSafeInteger(entry.mode) ? entry.mode : 0o600, mtimeMs: entry.mtimeMs });
		fs.renameSync(tmp, dst);
	} catch (error) {
		try {
			fs.rmSync(tmp, { force: true });
		} catch {}
		throw error;
	}
}

/** `pi-dispatch restore <folder> [--check]`. */
export async function runRestore(argv = [], deps = {}) {
	const ctx = contextOf(deps);
	let values;
	let positionals;
	try {
		({ values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: { check: { type: "boolean", default: false }, drain: { type: "boolean", default: false }, "drain-timeout": { type: "string" }, yes: { type: "boolean", default: false }, "files-only": { type: "boolean", default: false } } }));
	} catch (error) {
		return usage(ctx, error.message);
	}
	if (positionals.length !== 1) return usage(ctx, "restore takes one folder");
	const timeout = drainTimeoutOf(values);
	if (timeout.error) return usage(ctx, timeout.error);
	if (values.check && (values.drain || values.yes || values["files-only"])) return usage(ctx, "--check changes nothing, so it takes no other flag");
	const folder = resolve(ctx.cwd, positionals[0]);
	const fs = ctx.fs;
	const got = readManifest(folder, { fs, own: ctx.versions()["pi-dispatch"] });
	if (got.refused) return refuse(ctx, got.refused);
	const { manifest } = got;
	const dep = deploymentOf(ctx);
	if (dep.problem) return refuse(ctx, `${dep.problem}. Nothing was changed`);
	ctx.out(`backup of ${manifest.at}, scope ${manifest.scope}, written by pi-dispatch ${manifest.versions?.["pi-dispatch"] ?? "?"} on ${manifest.host ?? "?"}: ${manifest.entries.length} entries, every checksum matches\n`);
	const archive = manifest.entries.find((e) => e.store === "valkey");
	let valkey = null;
	if (archive && !values["files-only"]) {
		valkey = await ctx.valkeyHost({ env: dep.env, cwd: ctx.cwd, home: ctx.home });
		if (valkey.unknown) return refuse(ctx, `whether this host runs the deployment's Valkey could not be told (${valkey.unknown}). Nothing was changed`);
		if (valkey.none) return refuse(ctx, `the backup holds a Valkey volume, and ${valkey.none}. Start this deployment's Valkey here first (\`pi-dispatch up\` makes one), or pass --files-only to restore the files alone. Nothing was changed`);
		ctx.out(`the volume goes back into ${valkey.describe} (${valkey.volume})\n`);
	} else if (archive) ctx.out("--files-only: the backup's Valkey volume is left out\n");
	const live = ctx.live({ env: dep.env, cwd: ctx.cwd, now: ctx.now });
	const findings = await restoreFindings({ folder, manifest, env: dep.env, cwd: ctx.cwd, home: ctx.home, live, now: ctx.now, fs, judgeWindows: deps.judgeWindows ?? null });
	printFindings(ctx, findings);
	if (values.check) {
		ctx.out("--check: nothing was changed\n");
		return 0;
	}
	if (!values.yes) {
		if (!ctx.isTTY) return refuse(ctx, "nothing was changed: there is no terminal to confirm the restore. Read the lines above and pass --yes");
		const answer = String((await ctx.ask("Restore this backup over this host's state? [y/N] ")) ?? "").trim();
		if (!/^y(es)?$/i.test(answer)) return refuse(ctx, "nothing was changed");
	}
	if (!(await runningJobsGate(ctx, live, values, "restore"))) return 1;
	const drained = values.drain ? await drainFirst(ctx, live, timeout.seconds) : null;
	if (values.drain && !drained) return 1;
	const writers = ctx.writers ?? defaultWriters({ env: dep.env, cwd: ctx.cwd, home: ctx.home, platform: ctx.platform, spawn: ctx.spawn, out: ctx.out, err: ctx.err });
	const stopped = [];
	let valkeyStopped = false;
	let failed = null;
	let restored = 0;
	let kept = 0;
	const skipped = [];
	try {
		failed = await stopWriters(ctx, writers, stopped, "Nothing was changed");
		if (!failed && valkey && !valkey.none) {
			valkeyStopped = true;
			failed = await stopValkey(ctx, valkey);
			if (!failed) {
				ctx.out(`restoring ${valkey.volume}\n`);
				const done = await valkey.restore(join(folder, VALKEY_ARCHIVE));
				if (!done.ok) failed = `the volume could not be restored (${done.why}); it may be half written: restore again before starting the writers`;
			}
		}
		if (!failed) {
			const atMs = Date.parse(manifest.at);
			const files = manifest.entries.filter((e) => e.store !== "valkey");
			// `.env` first: the other stores' paths are then resolved from the restored file, as the services will read them.
			let env = dep.env;
			for (const pass of ["env", "rest"]) {
				const stores = resolveStores({ env, cwd: ctx.cwd, home: ctx.home, fs });
				for (const e of files.filter((x) => (pass === "env") === (x.store === "env"))) {
					const def = storeDef(e.store);
					if (def?.inPlace && manifest.deployment !== ctx.cwd) {
						skipped.push(`${e.name} (it names the folder the backup was taken from)`);
						continue;
					}
					if (def?.sameHost && manifest.host !== workerName(env)) {
						skipped.push(`${e.name} (it is ${manifest.host ?? "another host"}'s seal key, and this host is ${workerName(env)}: it makes its own at its next start)`);
						continue;
					}
					const to = targetOf(e, manifest, stores, ctx.cwd);
					if (!to) {
						skipped.push(`${e.name} (this host sets no path for ${e.store})`);
						continue;
					}
					if (def?.records && Number.isFinite(atMs)) {
						try {
							if (fs.statSync(to).mtimeMs > atMs) {
								kept += 1;
								continue;
							}
						} catch {}
					}
					putBack(join(folder, ...e.name.split("/")), to, e, fs);
					restored += 1;
				}
				if (pass === "env") {
					const again = deploymentOf(ctx);
					if (again.problem) {
						failed = `${again.problem} (after the restored .env), so the other files were not put back`;
						break;
					}
					env = again.env;
				}
			}
		}
	} catch (error) {
		failed = `the restore failed partway (${error?.code ?? error?.message ?? error}); run it again before starting anything by hand`;
	} finally {
		const back = await startAgain(ctx, { valkey: valkeyStopped ? valkey : null, stopped, live, drained });
		if (!back && !failed) failed = "the restore is complete, but not everything started again (above)";
	}
	if (skipped.length > 0) ctx.out(`left out: ${listed(skipped)}\n`);
	if (failed) return refuse(ctx, failed);
	ctx.out(`restored ${restored} file(s)${kept > 0 ? `, kept ${kept} run record(s) newer than the backup` : ""}${valkeyStopped ? ` and the ${valkey.volume} volume` : ""}; running doctor\n`);
	const doctorCode = await ctx.runDoctor(deploymentOf(ctx).env ?? dep.env);
	return doctorCode === 0 ? 0 : 1;
}

export { BACKUP_USAGE };
// The posix join is used by the tests to name archive paths the way the manifest does.
export const archiveName = (store, rel) => posix.join(FILES_DIR, store, rel);
