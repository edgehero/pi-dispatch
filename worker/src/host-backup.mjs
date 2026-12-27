/**
 * `backup` and `restore`, the host requests behind the console's Back up now and Restore (issue #1322 and #1293 PR 11,
 * `INT-HOST-REQUESTS`, `DES-BACKUP-RESTORE`). The command is the deployment's own `pi-dispatch backup` or `restore`
 * (`backup.mjs`), and it stops the very worker that is asked: so the worker never runs it as its own child. It starts it
 * as a DETACHED run that its service manager keeps:
 *
 *   systemd  `systemd-run --user --collect` makes a transient unit of its own (`pi-dispatch-backup-<12 hex>`), outside
 *            the worker's unit and its cgroup, so the worker's stop does not reach it; `--collect` unloads it once it
 *            ends, failed or not. Its output is the unit's journal. `RuntimeMaxSec` (`BACKUP_LIMITS.runMaxMs`, 6 hours)
 *            is the last resort a little above the run's own deadline, `TimeoutStopSec` the grace its SIGTERM handler
 *            gets.
 *   launchd  a job of its own in the account's GUI domain (`com.pi-dispatch.backup.<12 hex>`), from a plist written 0600
 *            in the deployment folder (`BACKUP_RUN_PLIST`, never in LaunchAgents, so nothing loads it again at a login),
 *            `RunAtLoad` and no `KeepAlive`, so it runs once and is never started again; its output goes to
 *            `BACKUP_RUN_LOG` beside it. launchd bounds no run (its `ExitTimeOut` is only the SIGTERM handler's grace),
 *            so the worker boots it out and removes the plist once the run has ended or is past its deadline.
 *   neither  Windows (nssm keeps services, not one-shot runs) or a Linux host without `systemd-run`, and any worker no
 *            service manager runs (`not-managed`: its stop would find a writer it cannot stop): refused, closed
 *            (`no-detached-run`, `not-managed`), and the command stays folded under the button.
 *
 * The argument vector is fixed and built from the plan alone, no shell: this node, the worker's own `cli.mjs`, the verb,
 * the folder (`PI_BACKUP_DIR` joined with a new dated id, or the id of a backup in this host's own list, never a path a
 * request carried), `--drain` or `--yes`, `--with-sessions` where asked, a restore's `--expect-manifest` with the sha256
 * of the manifest the person confirmed, `--deadline-ms` (5 hours 45 minutes: the command's own bound, at which it starts
 * everything again and records `interrupted`), and `--report`. The run's environment is the manager's, with this
 * process's PATH alone set on it, so the command reads the deployment's `.env` as a person's would.
 *
 * THE FOLDER IS THIS ACCOUNT'S OWN (the security review of PR 11): `PI_BACKUP_DIR` and every folder above it must pass the
 * deployment folder's own rules (`backupDirTrusted`, `setupDeploymentIdentity`), never a link, or the plan and the apply
 * of both operations are refused `backup-dir-unsafe` and nothing in it is listed: a backup holds this deployment's
 * secrets, and a restore reads its `.env` back from there.
 *
 * PLAN, a pure observation: the command's own `--check --json` as this worker's bounded child (50 seconds, its output
 * cut at 256 KiB), so a restore's checksums are read off this process's event loop; its line held to the plan's closed
 * shape (`backupPlanOk`), with the jobs this worker runs now. The digest binds the folder of backups, the mode, the
 * sessions, what stops, the scope, the secret stores, the manager and this process's boot (a backup stops the worker, so
 * a preview from before a restart is stale), and for a restore the backup's id, its manifest's sha256 and what the check
 * found coming back; where the person chose to interrupt the jobs, which jobs those are.
 *
 * APPLY, bound to that digest, under the deployment's setup lock: the plan again, then the record (`backup-record.mjs`,
 * `starting`, the request's id, who asked, the manager and the unit) written whole, then the lock RELEASED and the run
 * started, which takes the lock itself as it begins. It answers `applied` with `start-backup` or `start-restore` at once;
 * how the run ends is in the record, which this worker publishes (`host:backups:<host>`) when it starts again and every
 * minute after. REJECTED: handing the held lock to the run (a lock file names its holder's pid, and the run has another),
 * so between the release and the run's own take another setup step could take it, and the run then refuses
 * `setup-busy`, which its record says: never two at once, at worst one refused.
 *
 * NEVER AT ONCE: while a run is starting or running (`running()`), every other host operation but doctor is refused
 * `backup-running` (`host-operations.mjs`), a second backup or restore included; a backup is refused `upgrading` while an
 * upgrade installs and `running` while an import, a pi update or a canary runs. The run's setup lock keeps an upgrade, a
 * pi update and the env and overlay writes out besides.
 */
import { spawn as nodeSpawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import * as nodeFs from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { BACKUP_FORMAT, BACKUP_RUN_FILE, BACKUP_RUN_LOG, BACKUP_RUN_MAX_BYTES, BACKUP_RUN_PLIST, BACKUP_RELEASE_RE, DRAIN_TIMEOUT_S, MANIFEST_NAME, lastOfRecord, parseRunRecord, pidAlive, runGoing, runRecordText } from "./backup-record.mjs";
import { publishedJobId } from "./live-jobs.mjs";
import { deploymentServiceEnv } from "./service-env.mjs";
import { BACKUP_ID_RE, BACKUP_LIMITS, BACKUP_SECRET_STORES, BACKUP_WRITERS, HOST_LIMITS, backupPlanOk } from "./setup-contract.mjs";
import { removeSetupLockIfHolds, setupDeploymentIdentity, setupLockHolder } from "./setup-lock.mjs";
import { compareVersions } from "./updates.mjs";
import { WORKER_NAME_RE } from "./worker-name.mjs";

const hash = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
/** A run's ending when its manager did not take it: a record's reason (`BACKUP_ENDING_REASONS`), never a request's answer. */
const NOT_STARTED = "not-started";
/** A run's ending where its process went away before it said how it ended: a record's reason too, never an answer. */
const INTERRUPTED = "interrupted";
const refused = (reason, extra = {}) => ({ state: "refused", reason, ...extra });
const object = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/**
 * Whether the folder for backups is this account's own (the security review of PR 11): a backup writes this deployment's
 * secrets into it and a restore reads its `.env` back from it, so another account that could change it, or anything
 * above it, could plant a backup or read one. It must be a real folder (never a link), this account's and closed to its
 * group and others, with every folder above it this account's or root's and closed (a sticky one excepted), as the
 * deployment folder must be (`setupDeploymentIdentity`); and no component of the path as written may be a link that
 * another account owns. Where it is not made yet, the nearest folder above it that is there must pass instead, since the
 * first backup makes it there (0700).
 */
export function backupDirTrusted(dir, { fs = nodeFs, uid = process.geteuid?.() } = {}) {
	if (typeof dir !== "string" || !isAbsolute(dir)) return false;
	// A link on the way that this account or root does not own could be turned to another folder after the preview.
	for (let p = dir; ; p = dirname(p)) {
		try {
			const st = fs.lstatSync(p);
			if (st.isSymbolicLink() && (p === dir || (Number.isInteger(uid) && st.uid !== uid && st.uid !== 0))) return false;
		} catch (error) {
			if (error?.code !== "ENOENT") return false;
		}
		if (p === dirname(p)) break;
	}
	let here = dir;
	for (;;) {
		try {
			const st = fs.lstatSync(here);
			if (!st.isDirectory()) return false;
			break;
		} catch (error) {
			if (error?.code !== "ENOENT" || here === dirname(here)) return false;
			here = dirname(here);
		}
	}
	return setupDeploymentIdentity(here, { fs, uid }) !== null;
}

/**
 * The folder this host keeps its backups in: `PI_BACKUP_DIR` of the deployment's `.env`, read NOW as its services read
 * that file (a change takes effect at the next request, no restart), resolved against the deployment folder.
 * `{ dir }` (null where unset), or `{ problem }`: `env-unsafe` where the file cannot be read as the services read it,
 * `backup-dir-unsafe` where the folder it names is not this account's own (`backupDirTrusted`).
 */
export function backupDirOf({ deployDir, fs = nodeFs, uid = process.geteuid?.(), platform = process.platform, read = deploymentServiceEnv, trusted = backupDirTrusted }) {
	let got;
	try {
		got = read({ env: {}, dir: deployDir, keys: ["PI_BACKUP_DIR"], platform, fs, uid });
	} catch {
		return { problem: "unreadable" };
	}
	if (got?.absent) return { dir: null };
	if (got?.unreadable || got?.untrusted || (got?.unread ?? []).length > 0 || (got?.hazardSkipped ?? []).length > 0) return { problem: "env-unsafe" };
	const raw = got?.env?.PI_BACKUP_DIR;
	if (typeof raw !== "string" || raw.trim() === "") return { dir: null };
	const dir = isAbsolute(raw.trim()) ? raw.trim() : resolve(deployDir, raw.trim());
	return trusted(dir, { fs, uid }) ? { dir } : { problem: "backup-dir-unsafe" };
}

/** A new backup's id from its time: `2026-12-10T134507Z`, then `-2`, `-3` where one of that second is there already. */
export function newBackupId(nowMs, taken = () => false) {
	const iso = new Date(nowMs).toISOString();
	const base = `${iso.slice(0, 10)}T${iso.slice(11, 13)}${iso.slice(14, 16)}${iso.slice(17, 19)}Z`;
	for (let i = 1; i < 100; i += 1) {
		const id = i === 1 ? base : `${base}-${i}`;
		if (!taken(id)) return id;
	}
	return `${base}-${randomBytes(4).toString("hex")}`;
}

/**
 * This host's backups: each folder under `dir` whose name is an id (`BACKUP_ID_RE`) and that holds a manifest, newest
 * first, `{ backups: [{ id, at, scope, release, from, entries, bytes, withSessions, newer }], unsafe }`. A folder or a
 * manifest that another account could change (not this account's, or writable by its group or others, or a link) is
 * left out and counted in `unsafe`: a restore never reads a folder someone else could have written. A folder with no
 * manifest (a backup cut short) is no backup. `cache` keeps each manifest's facts by its size and time, so a minute's
 * publish reads only what changed.
 */
export function listBackups({ dir, fs = nodeFs, uid = process.geteuid?.(), own = null, cache = null }) {
	const out = { backups: [], unsafe: 0 };
	if (typeof dir !== "string" || dir === "") return out;
	let names;
	try {
		names = fs.readdirSync(dir);
	} catch {
		return out;
	}
	const ours = (st) => (!Number.isInteger(uid) || st.uid === uid) && (st.mode & 0o022) === 0;
	for (const name of names) {
		if (!BACKUP_ID_RE.test(name)) continue;
		const folder = join(dir, name);
		let st;
		let mst;
		try {
			st = fs.lstatSync(folder);
			if (!st.isDirectory()) continue;
			mst = fs.lstatSync(join(folder, MANIFEST_NAME));
		} catch {
			continue;
		}
		if (!ours(st) || !mst.isFile() || !ours(mst)) {
			out.unsafe += 1;
			continue;
		}
		if (mst.size > BACKUP_LIMITS.manifestBytes) continue;
		const key = `${name}:${mst.size}:${mst.mtimeMs}:${own}`;
		let row = cache?.get(name)?.key === key ? cache.get(name).row : undefined;
		if (row === undefined) {
			row = manifestRow(name, () => fs.readFileSync(join(folder, MANIFEST_NAME), "utf8"), own);
			cache?.set(name, { key, row });
		}
		if (row) out.backups.push(row);
	}
	out.backups.sort((a, b) => b.at - a.at || a.id.localeCompare(b.id));
	return out;
}

/** One backup's facts from its manifest, or null where it is none this release reads. */
function manifestRow(id, read, own) {
	let m;
	try {
		m = JSON.parse(read());
	} catch {
		return null;
	}
	const at = Date.parse(m?.at);
	if (!object(m) || !Number.isSafeInteger(m.format) || m.format < 1 || !Array.isArray(m.entries) || !Number.isFinite(at) || at < 0) return null;
	const release = typeof m.versions?.["pi-dispatch"] === "string" && BACKUP_RELEASE_RE.test(m.versions["pi-dispatch"]) ? m.versions["pi-dispatch"] : null;
	const newer = m.format > BACKUP_FORMAT || (release !== null && typeof own === "string" && BACKUP_RELEASE_RE.test(own) && compareVersions(release, own) > 0);
	const bytes = m.entries.reduce((sum, e) => sum + (Number.isSafeInteger(e?.size) && e.size >= 0 ? e.size : 0), 0);
	return { id, at, scope: m.scope === "full" ? "full" : "files-only", release, from: typeof m.host === "string" && WORKER_NAME_RE.test(m.host) ? m.host : null, entries: m.entries.length, bytes: Number.isSafeInteger(bytes) ? bytes : 0, withSessions: m.withSessions === true, newer };
}

/**
 * The run's record in the deployment folder, or null: a regular file (never a link), this account's, closed to its
 * group and others, at most 16 KiB, read through its closed shape.
 */
export function readRunRecordFile({ deployDir, fs = nodeFs, uid = process.geteuid?.() }) {
	const path = join(deployDir, BACKUP_RUN_FILE);
	try {
		const st = fs.lstatSync(path);
		if (!st.isFile() || st.size > BACKUP_RUN_MAX_BYTES || (Number.isInteger(uid) && st.uid !== uid) || (st.mode & 0o077) !== 0) return null;
		return parseRunRecord(fs.readFileSync(path, "utf8"));
	} catch {
		return null;
	}
}

/** Write the record whole: a private temp file beside it, renamed into place. */
export function writeRunRecordFile({ deployDir, record, fs = nodeFs, random = () => randomBytes(6).toString("hex") }) {
	const path = join(deployDir, BACKUP_RUN_FILE);
	const tmp = `${path}.${process.pid}.${random()}.tmp`;
	fs.writeFileSync(tmp, runRecordText(record), { mode: 0o600, flag: "wx" });
	try {
		fs.renameSync(tmp, path);
	} catch (error) {
		try { fs.unlinkSync(tmp); } catch { /* gone */ }
		throw error;
	}
}

/** What the run is given of this process's environment: what a command needs to find its tools and its manager. */
const CHILD_ENV_KEYS = Object.freeze(["PATH", "HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "TMPDIR", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS"]);
export function childEnvOf(env) {
	const out = {};
	for (const key of CHILD_ENV_KEYS) if (typeof env?.[key] === "string" && env[key] !== "") out[key] = env[key];
	return out;
}

/** The first executable file of this name on PATH, or null (never a shell's lookup). */
export function onPath(name, path, fs = nodeFs) {
	for (const dir of String(path ?? "").split(":")) {
		if (!dir || !isAbsolute(dir)) continue;
		try {
			const full = join(dir, name);
			fs.accessSync(full, nodeFs.constants.X_OK);
			if (fs.statSync(full).isFile()) return full;
		} catch { /* next */ }
	}
	return null;
}

/**
 * The manager that would keep a detached run here: `systemd` on Linux where `systemd-run` is on this worker's PATH,
 * `launchd` on macOS, else null. Only for a worker a service manager runs: one started by hand is no service the
 * command's stop could stop, and the command would refuse it as a writer that still runs.
 */
// env-internal PATH: the worker's own search path, where `systemd-run` is looked for and which the run is given.
export function detachedManagerOf({ platform = process.platform, managed = false, path = process.env.PATH, fs = nodeFs } = {}) {
	if (!managed) return null;
	if (platform === "linux") return onPath("systemd-run", path, fs) ? "systemd" : null;
	if (platform === "darwin") return "launchd";
	return null;
}

/**
 * The command's argument vector for a run, after this node and the worker's `cli.mjs`: built from the plan alone. Every
 * run carries its deadline (`--deadline-ms`: at it the command starts everything again and records `interrupted`), and a
 * restore the sha256 of the manifest the person confirmed (`--expect-manifest`: the command reads `manifest.json` again
 * right before its first write and refuses another, `manifest-changed`).
 */
export function runArgs({ op, folder, mode, sessions = false, manifest = null, deadlineMs = BACKUP_LIMITS.deadlineMs }) {
	const deadline = ["--deadline-ms", String(deadlineMs)];
	if (op === "backup") return ["backup", folder, mode === "drain" ? "--drain" : "--yes", ...(sessions ? ["--with-sessions"] : []), ...deadline, "--report"];
	return ["restore", folder, "--yes", ...(mode === "drain" ? ["--drain"] : []), "--expect-manifest", manifest, ...deadline, "--report"];
}

/** The check's argument vector: the same folder, `--check --json`, changing nothing. */
export function checkArgs({ op, folder, sessions = false }) {
	return op === "backup" ? ["backup", folder, "--check", ...(sessions ? ["--with-sessions"] : []), "--json"] : ["restore", folder, "--check", "--json"];
}

/**
 * `systemd-run`'s arguments for a run: a transient user unit of its own, collected once it ends. Its bound is the
 * command's own deadline; `RuntimeMaxSec`, a little above it, is the last resort, and `TimeoutStopSec` gives its SIGTERM
 * handler the time to start everything again before a SIGKILL.
 */
export function systemdRunArgs({ unit, cwd, path, argv, runMaxMs = BACKUP_LIMITS.runMaxMs, stopGraceMs = BACKUP_LIMITS.stopGraceMs }) {
	return ["--user", "--collect", "--quiet", `--unit=${unit}`, "--description=pi-dispatch backup or restore asked from the console", `--working-directory=${cwd}`, ...(path ? [`--setenv=PATH=${path}`] : []), `--property=RuntimeMaxSec=${Math.round(runMaxMs / 1000)}`, `--property=TimeoutStopSec=${Math.round(stopGraceMs / 1000)}`, "--", ...argv];
}

const xml = (text) => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * A launchd job that runs the command once (`RunAtLoad`, no `KeepAlive`), its output to the log beside its record. launchd
 * has no bound on a job's run (`ExitTimeOut` is only how long a SIGTERM waits for a SIGKILL, here the handler's grace):
 * the command's own deadline is the bound, and the worker boots out a run past it.
 */
export function launchdPlist({ label, argv, cwd, env = {}, log, stopGraceMs = BACKUP_LIMITS.stopGraceMs }) {
	const strings = (list) => list.map((a) => `\t\t<string>${xml(a)}</string>`).join("\n");
	const vars = Object.entries(env).map(([k, v]) => `\t\t<key>${xml(k)}</key>\n\t\t<string>${xml(v)}</string>`).join("\n");
	return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<!-- issue #1322: a backup or restore asked from the console, run once by launchd outside the worker's own job. -->
<plist version="1.0">
<dict>
	<key>Label</key>
	<string>${xml(label)}</string>
	<key>ProgramArguments</key>
	<array>
${strings(argv)}
	</array>
	<key>WorkingDirectory</key>
	<string>${xml(cwd)}</string>
	<key>EnvironmentVariables</key>
	<dict>
${vars}
	</dict>
	<key>RunAtLoad</key>
	<true/>
	<key>KeepAlive</key>
	<false/>
	<key>ProcessType</key>
	<string>Background</string>
	<key>Umask</key>
	<integer>63</integer>
	<key>ExitTimeOut</key>
	<integer>${Math.max(30, Math.round(stopGraceMs / 1000))}</integer>
	<key>StandardOutPath</key>
	<string>${xml(log)}</string>
	<key>StandardErrorPath</key>
	<string>${xml(log)}</string>
</dict>
</plist>
`;
}

/** A command's exit, its stdout (bounded) and whether it ran past its bound; no shell, stdin closed. Never throws. */
export function runBounded({ cmd, args, cwd, env, spawn = nodeSpawn, timeoutMs, maxBytes = 64 * 1024 }) {
	return new Promise((done) => {
		let child;
		try {
			child = spawn(cmd, args, { cwd, env, shell: false, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
		} catch {
			done({ code: null, stdout: "", timedOut: false });
			return;
		}
		const chunks = [];
		let bytes = 0;
		let timedOut = false;
		let killer = null;
		child.stdout?.on("data", (chunk) => {
			bytes += chunk.length;
			if (bytes <= maxBytes) chunks.push(chunk);
			else try { child.kill("SIGKILL"); } catch { /* gone */ }
		});
		const timer = setTimeout(() => {
			timedOut = true;
			try { child.kill("SIGTERM"); } catch { /* gone */ }
			killer = setTimeout(() => { try { child.kill("SIGKILL"); } catch { /* gone */ } }, 2000);
		}, timeoutMs);
		const end = (code) => {
			clearTimeout(timer);
			if (killer) clearTimeout(killer);
			done({ code: bytes > maxBytes ? null : code, stdout: Buffer.concat(chunks).toString("utf8"), timedOut });
		};
		child.on("error", () => end(null));
		child.on("close", (code) => end(code));
	});
}

/** The check's one line: the last line of its output that reads as an object, or null. */
export function checkLineOf(stdout) {
	const lines = String(stdout ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
	for (let i = lines.length - 1; i >= 0; i -= 1) {
		try {
			const v = JSON.parse(lines[i]);
			if (object(v)) return v;
		} catch { /* not this one */ }
	}
	return null;
}

/**
 * Start the run where its manager keeps it: `true` where the manager took it. Systemd: `systemd-run` answered 0, the
 * unit started. Launchd: the plist written whole at 0600 (a stale one of the same label booted out first), and
 * `launchctl bootstrap` answered 0.
 */
// env-internal PATH, HOME: the run's own search path and home, handed to its manager (never a deployment key).
export async function launchDetached({ manager, unit, argv, cwd, env, uid = process.geteuid?.(), fs = nodeFs, run = runBounded, path = env?.PATH }) {
	if (manager === "systemd") {
		const bin = onPath("systemd-run", path, fs);
		if (!bin) return false;
		const res = await run({ cmd: bin, args: systemdRunArgs({ unit, cwd, path, argv }), cwd, env, timeoutMs: BACKUP_LIMITS.launchMs });
		return res.code === 0;
	}
	if (manager === "launchd") {
		const plist = join(cwd, BACKUP_RUN_PLIST);
		// env-internal HOME: the account's home, which launchd does not set for a job of its own.
		const text = launchdPlist({ label: unit, argv, cwd, env: { PATH: path ?? "/usr/bin:/bin:/usr/sbin:/sbin", ...(env?.HOME ? { HOME: env.HOME } : {}) }, log: join(cwd, BACKUP_RUN_LOG) });
		await run({ cmd: "/bin/launchctl", args: ["bootout", `gui/${uid}/${unit}`], cwd, env, timeoutMs: BACKUP_LIMITS.launchMs });
		const tmp = `${plist}.${randomBytes(6).toString("hex")}.tmp`;
		try {
			fs.writeFileSync(tmp, text, { mode: 0o600, flag: "wx" });
			fs.renameSync(tmp, plist);
		} catch {
			try { fs.unlinkSync(tmp); } catch { /* gone */ }
			return false;
		}
		const res = await run({ cmd: "/bin/launchctl", args: ["bootstrap", `gui/${uid}`, plist], cwd, env, timeoutMs: BACKUP_LIMITS.launchMs });
		return res.code === 0;
	}
	return false;
}

/** A launchd run that has ended: its job booted out and its plist removed (nothing to do for systemd's `--collect`). */
export async function cleanupDetached({ record, cwd, env, uid = process.geteuid?.(), fs = nodeFs, run = runBounded }) {
	if (record?.manager !== "launchd" || typeof record.unit !== "string") return;
	const plist = join(cwd, BACKUP_RUN_PLIST);
	if (!fs.existsSync(plist)) return;
	await run({ cmd: "/bin/launchctl", args: ["bootout", `gui/${uid}/${record.unit}`], cwd, env, timeoutMs: BACKUP_LIMITS.launchMs });
	try { fs.unlinkSync(plist); } catch { /* gone */ }
}

/** The check's refusals as the host request's closed reasons (`SETUP_REASONS`). */
const CHECK_REASONS = Object.freeze({ "env-unsafe": "env-unsafe", "valkey-unknown": "valkey-unknown", "valkey-absent": "valkey-absent", "backup-newer": "backup-newer", "backup-unreadable": "backup-unreadable", "backup-unsafe": "backup-unreadable", "checksum-mismatch": "checksum-mismatch", "writer-system-unit": "writer-system-unit", "writer-unknown": "writer-unknown", "folder-in-store": "folder-in-store", "setup-busy": "setup-busy",
	// PR 10's own safety refusals a check meets: the folder not this account's own is this module's own refusal.
	"folder-unsafe": "backup-dir-unsafe", "entry-unsafe": "entry-unsafe", "key-path-refused": "key-path-refused", "tokens-unreadable": "tokens-unreadable", "manifest-changed": "manifest-changed" });
export const checkReasonOf = (reason) => CHECK_REASONS[reason] ?? "unavailable";

export function makeHostBackup({
	host,
	deployDir,
	platform = process.platform,
	managed = false,
	uid = process.geteuid?.(),
	fs = nodeFs,
	// This process's environment: what a check and a run are given of it (`childEnvOf`), PATH first.
	env = process.env,
	execPath = process.execPath,
	cliPath,
	// `() => [{ id, at }]`: the jobs this worker runs now.
	runningJobs = () => [],
	bootId = randomBytes(16).toString("hex"),
	// The release this worker is, for a backup a newer one wrote.
	own = null,
	importRunning = () => false,
	upgrading = () => false,
	// The deployment's setup lock: `() => { release() } | { refusal }`.
	lock = () => ({ release() {} }),
	// Seams, each its real default: the manager, the folder, the list, the check, the start, a pid's life, the publish.
	// env-internal PATH: this process's search path, where `systemd-run` is looked for.
	manager = () => detachedManagerOf({ platform, managed, path: env?.PATH, fs }),
	backupDir = () => backupDirOf({ deployDir, fs, uid, platform }),
	// `(dir) => { backups, unsafe }`; null for this host's own (`listBackups`, its manifests cached between minutes).
	list = null,
	check = (args) => runBounded({ cmd: execPath, args: [cliPath, ...args], cwd: deployDir, env: childEnvOf(env), timeoutMs: BACKUP_LIMITS.checkMs, maxBytes: BACKUP_LIMITS.checkOutputBytes }),
	launch = ({ manager: m, unit, argv }) => launchDetached({ manager: m, unit, argv, cwd: deployDir, env: childEnvOf(env), uid, fs }),
	cleanup = (record) => cleanupDetached({ record, cwd: deployDir, env: childEnvOf(env), uid, fs }),
	alive = pidAlive,
	// The PR 11 lab: who holds the deployment's setup lock (`{ pid, text }` or null), and its guarded removal (`text`).
	lockHolder = () => setupLockHolder(deployDir, { fs, uid }),
	removeLock = (text) => removeSetupLockIfHolds(deployDir, text, { fs, uid }),
	// `async (names) => void`: resume these queues; null where this worker cannot. `queues` the names it may resume, the
	// ones a drain of this host pauses (the shared queue and this host's own).
	resumeQueues = null,
	queues = [],
	publish = null,
	now = Date.now,
	log = () => {},
} = {}) {
	const listCache = new Map();
	const listOf = typeof list === "function" ? list : (dir) => listBackups({ dir, fs, uid, own, cache: listCache });
	const record = () => readRunRecordFile({ deployDir, fs, uid });
	const running = () => runGoing(record(), { now: Number(now()), alive });
	const last = () => lastOfRecord(record(), { now: Number(now()), alive });

	/** The jobs this worker runs now, as a restart's plan lists them: published ids, oldest first, 20 at most. */
	function jobsNow(mode) {
		const at = Number(now());
		// One that waits in a paused sandbox (issue #1567) is interrupted, and never waited for.
		const all = (runningJobs() ?? []).filter((j) => j !== null && typeof j === "object" && (mode === "interrupt" || j.paused !== true));
		const rows = all.map((j, i) => ({ id: publishedJobId(j.id) ?? `unnamed-${i + 1}`, raw: typeof j.id === "string" ? j.id : null, ageSec: Number.isSafeInteger(j.at) ? Math.max(0, Math.floor((at - j.at) / 1000)) : 0 })).sort((a, b) => b.ageSec - a.ageSec || a.id.localeCompare(b.id));
		return { rows, jobs: rows.slice(0, HOST_LIMITS.jobsListed).map(({ id, ageSec }) => ({ id, ageSec })), more: Math.max(0, rows.length - HOST_LIMITS.jobsListed) };
	}

	/** Everything a plan and an apply judge, in order: `{ planned }` with the plan, its digest and the folder, or a refusal. */
	async function planOf(op, input) {
		if (running()) return refused("backup-running");
		if (upgrading()) return refused("upgrading");
		if (importRunning()) return refused("running");
		if (platform === "win32") return refused("no-detached-run");
		if (!managed) return refused("not-managed");
		const keeper = manager();
		if (keeper !== "systemd" && keeper !== "launchd") return refused("no-detached-run");
		const where = backupDir();
		if (where.problem) return refused(where.problem === "backup-dir-unsafe" ? "backup-dir-unsafe" : "env-unsafe");
		if (!where.dir) return refused("no-backup-dir");
		const listing = listOf(where.dir);
		// A restore names a backup this host lists now; the id is a folder name, joined to the folder this host names.
		if (op === "restore" && !listing.backups.some((b) => b.id === input.backup)) return refused("backup-unknown");
		const id = op === "backup" ? newBackupId(Number(now()), (name) => fs.existsSync(join(where.dir, name))) : input.backup;
		const folder = join(where.dir, id);
		const ran = await check(checkArgs({ op, folder, sessions: input.sessions === true }));
		if (ran?.timedOut) return refused("process-timeout");
		const line = checkLineOf(ran?.stdout);
		if (!line || line.v !== 1) return refused("process-failed");
		if (line.ok !== true) return refused(checkReasonOf(line.reason));
		if (line.op !== op) return refused("process-failed");
		const jobs = jobsNow(input.jobs);
		const common = { writers: Array.isArray(line.writers) ? line.writers.filter((w) => BACKUP_WRITERS.includes(w)) : [], jobs: jobs.jobs, jobsMore: jobs.more, mode: input.jobs, drainMin: Math.round(DRAIN_TIMEOUT_S / 60), manager: keeper, last: last() };
		let plan;
		let bound;
		if (op === "backup") {
			plan = { mode: input.jobs, sessions: input.sessions, scope: line.scope, valkey: line.valkey ?? null, writers: common.writers, entries: line.entries, bytes: line.bytes, secret: Array.isArray(line.secret) ? line.secret.filter((s) => BACKUP_SECRET_STORES.includes(s)) : [], jobs: common.jobs, jobsMore: common.jobsMore, drainMin: common.drainMin, manager: keeper, last: common.last, backups: listing.backups.length };
			bound = { scope: plan.scope, valkey: plan.valkey, writers: plan.writers, secret: plan.secret, sessions: plan.sessions };
		} else {
			// The manifest the person confirms: the run is bound to it (`--expect-manifest`), so a check that names none is no plan.
			if (typeof line.manifestSha256 !== "string" || !/^[a-f0-9]{64}$/.test(line.manifestSha256)) return refused("process-failed");
			// The console's sign-in tokens that stay revoked: a check that names no list is no plan (`backupPlanOk` below).
			const revoked = line.revoked;
			plan = { backup: input.backup, at: line.at, release: line.release ?? null, from: line.from ?? null, sameHost: line.sameHost === true, scope: line.scope, entries: line.entries, bytes: line.bytes, secret: line.secret, withSessions: line.withSessions === true, volume: line.volume === true, valkey: line.valkey ?? null, oneShots: line.oneShots, oneShotsMore: line.oneShotsMore, ...(line.staysOff !== undefined && { staysOff: line.staysOff, staysOffMore: line.staysOffMore }), ...(line.offUnmatched !== undefined && { offUnmatched: line.offUnmatched, offUnmatchedMore: line.offUnmatchedMore }), ...(line.followUps !== undefined && { followUps: line.followUps, followUpsMore: line.followUpsMore }), ...(line.planCredits !== undefined && { planCredits: line.planCredits }), windows: line.windows, held: line.held, heldMore: line.heldMore, newer: line.newer, notes: line.notes, revoked, revokedMore: line.revokedMore ?? 0, ...common };
			bound = { backup: input.backup, manifest: line.manifestSha256, at: plan.at, release: plan.release, scope: plan.scope, volume: plan.volume, valkey: plan.valkey, writers: plan.writers, oneShots: plan.oneShots, oneShotsMore: plan.oneShotsMore, ...(plan.staysOff !== undefined && { staysOff: plan.staysOff, staysOffMore: plan.staysOffMore }), ...(plan.offUnmatched !== undefined && { offUnmatched: plan.offUnmatched, offUnmatchedMore: plan.offUnmatchedMore }), ...(plan.followUps !== undefined && { followUps: plan.followUps, followUpsMore: plan.followUpsMore }), ...(plan.planCredits !== undefined && { planCredits: plan.planCredits }), windows: plan.windows, held: plan.held, heldMore: plan.heldMore, revoked: plan.revoked, revokedMore: plan.revokedMore };
		}
		// The check's facts held to the plan's closed shape: a line that does not fit is no plan.
		if (!backupPlanOk(op, plan)) return refused("process-failed");
		const digest = hash({ op, host, bootId, dir: where.dir, mode: input.jobs, manager: keeper, ...bound, ...(input.jobs === "interrupt" ? { jobs: jobs.rows.map((j) => j.raw ?? j.id).sort(), count: jobs.rows.length } : {}) });
		return { planned: { plan, digest, folder, id, keeper, manifest: op === "restore" ? line.manifestSha256 : null } };
	}

	/**
	 * The PR 11 lab: a run whose process died with no handler run (a SIGKILL, a crash, a stop past its grace) leaves the
	 * deployment's setup lock, its drain's paused queues and a `running` record behind, and the host refuses every setup
	 * step until someone cleans up. The worker cleans up exactly that and nothing else: only where the record's pid is dead
	 * and the record reads running or interrupted, it removes a setup lock that same pid holds (never another's, which stays
	 * for a person: `setup-lock-stale`), resumes the queues the record says it paused (those a drain of this host pauses
	 * alone), and records the run `unknown`/`interrupted`. Each step is repeated the next minute where it did not take.
	 */
	async function recoverDeadRun(rec) {
		if (!rec || !Number.isSafeInteger(rec.pid) || alive(rec.pid)) return rec;
		if (rec.state !== "running" && rec.reason !== INTERRUPTED) return rec;
		let holder = null;
		try { holder = lockHolder(); } catch { holder = null; }
		if (holder && holder.pid === rec.pid) {
			let removed = false;
			try { removed = removeLock(holder.text) === true; } catch { removed = false; }
			if (removed) log("host_backup_lock_removed", { op: rec.op, backup: rec.backup });
		}
		let paused = rec.paused;
		const ours = rec.paused.filter((q) => queues.includes(q));
		if (ours.length > 0 && typeof resumeQueues === "function") {
			try {
				await resumeQueues(ours);
				log("host_backup_queues_resumed", { op: rec.op, backup: rec.backup, queues: ours.length });
				paused = [];
			} catch { /* the next minute tries again */ }
		}
		if (rec.state !== "running" && paused.length === rec.paused.length) return rec;
		const next = { ...rec, ...(rec.state === "running" ? { state: "unknown", reason: INTERRUPTED, endedAt: Number(now()) } : {}), paused };
		try {
			writeRunRecordFile({ deployDir, fs, record: next });
			log("host_backup", { op: rec.op, backup: rec.backup, state: next.state, ending: next.reason });
			return next;
		} catch {
			return rec;
		}
	}

	async function publishNow() {
		if (typeof publish !== "function") return false;
		const where = backupDir();
		// A folder that is not this account's own is named as such and never listed: nothing in it is offered to restore.
		const listing = where.dir ? listOf(where.dir) : { backups: [], unsafe: 0 };
		const rec = await recoverDeadRun(record());
		// A run that ended, or one past its deadline and its handler's grace (`runNow`: interrupted), is cleaned up: a launchd
		// run is booted out (which ends a process that outlived its deadline) and its plist removed; this runs at the worker's
		// start too, so a worker the run started again reports a run past its deadline as interrupted.
		if (rec && !runGoing(rec, { now: Number(now()), alive })) {
			try { await cleanup(rec); } catch { /* left for the next minute */ }
		}
		const body = { v: 1, host, at: Number(now()), dir: Boolean(where.dir) || where.problem === "backup-dir-unsafe", dirUnsafe: where.problem === "backup-dir-unsafe", backups: listing.backups.slice(0, BACKUP_LIMITS.listed), more: Math.max(0, listing.backups.length - BACKUP_LIMITS.listed), unsafe: listing.unsafe, last: lastOfRecord(rec, { now: Number(now()), alive }) };
		try {
			await publish(body);
			return true;
		} catch {
			return false;
		}
	}

	let timer = null;
	return {
		/** Whether a backup or restore asked of this host is starting or running now (its record, its process). */
		running,
		last,
		async plan(op, input) {
			const got = await planOf(op, input);
			if (got.state === "refused") return got;
			return { state: "planned", reason: "ready", digest: got.planned.digest, plan: got.planned.plan };
		},
		/** `meta` is the request's own `{ id, by }`: the record names the request and who asked, never more. */
		async apply(op, input, expected, meta = {}) {
			// A run going holds the setup lock itself, so it is said for what it is before the lock is asked for.
			if (running()) return refused("backup-running");
			const held = lock();
			if (held?.refusal) return refused(held.refusal);
			let planned;
			let unit;
			try {
				const got = await planOf(op, input);
				if (got.state === "refused") return { state: got.state, reason: got.reason };
				if (got.planned.digest !== expected) return refused("plan-stale");
				planned = got.planned;
				const tag = typeof meta.id === "string" && /^[a-f0-9]{32}$/.test(meta.id) ? meta.id.slice(0, 12) : randomBytes(6).toString("hex");
				unit = planned.keeper === "systemd" ? `pi-dispatch-backup-${tag}` : `com.pi-dispatch.backup.${tag}`;
				try {
					writeRunRecordFile({ deployDir, fs, record: { v: 1, id: typeof meta.id === "string" && /^[a-f0-9]{32}$/.test(meta.id) ? meta.id : null, op, backup: planned.id, by: typeof meta.by === "string" && /^[a-z0-9][a-z0-9._-]{0,31}$/.test(meta.by) ? meta.by : null, askedAt: Number(now()), manager: planned.keeper, unit, state: "starting", reason: null, pid: null, startedAt: null, endedAt: null, stoppedSec: null, facts: {} } });
				} catch {
					return refused("unavailable");
				}
			} finally {
				// Released before the run starts: the run takes the lock itself as it begins (see the header).
				held?.release?.();
			}
			const argv = [execPath, cliPath, ...runArgs({ op, folder: planned.folder, mode: input.jobs, sessions: input.sessions === true, manifest: planned.manifest })];
			let started = false;
			try { started = (await launch({ manager: planned.keeper, unit, argv })) === true; } catch { started = false; }
			if (!started) {
				// The record says the run never began, so nothing waits on it and no operation is held behind it.
				try {
					const rec = record();
					if (rec) writeRunRecordFile({ deployDir, fs, record: { ...rec, state: "refused", reason: NOT_STARTED, endedAt: Number(now()) } });
				} catch { /* the grace says not-started anyway */ }
				log("host_backup", { op, backup: planned.id, state: "refused", ending: NOT_STARTED });
				return refused("process-failed");
			}
			log("host_backup", { op, backup: planned.id, state: "starting", manager: planned.keeper });
			void publishNow();
			return { state: "applied", reason: "ready", effects: [op === "backup" ? "start-backup" : "start-restore"] };
		},
		publishNow,
		/** Publish now and every minute after, until `close`. */
		start() {
			void publishNow();
			timer = setInterval(() => void publishNow(), BACKUP_LIMITS.publishEveryMs);
			timer.unref?.();
		},
		close() {
			if (timer) clearInterval(timer);
			timer = null;
		},
	};
}
