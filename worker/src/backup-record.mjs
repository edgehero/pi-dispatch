/**
 * The record of a backup or restore a person asked for from the console, and the key the console reads it from (issue
 * #1322 and #1293 PR 11, `INT-HOST-REQUESTS` "backup and restore", `DES-BACKUP-RESTORE`). A LEAF: the command
 * (`backup.mjs`, with `--report`), the worker (`host-backup.mjs`) and the console (`@edgehero/pi-dispatch/backup-record`)
 * all read it, so it imports nothing that spawns or reads a file.
 *
 * THE RUN RECORD, `BACKUP_RUN_FILE` in the deployment folder, 0600, each write whole and renamed into place:
 *
 *   { v: 1, id, op, backup, by, askedAt, manager, unit, state, reason, pid, startedAt, endedAt, stoppedSec, facts, paused }
 *
 * The worker writes it at the apply (`state: "starting"`, the request's id, who asked, the manager and the unit that
 * keeps the run), before it starts the detached run; the command, given `--report`, rewrites it as it begins (`running`,
 * its own pid) and as it ends (`completed`, `refused` or `failed`, a closed reason, how long the services were stopped,
 * and its counts). Nothing in it is a message, a path or a job id: the command's own words go to its log. `paused` (the PR
 * 11 lab) names the queues a `--drain` paused and has not resumed yet, so that where the command dies with no handler run
 * (a SIGKILL, a crash) the worker resumes them (`host-backup.mjs`).
 *
 * Where a run is NOW is judged, never stored twice (`runNow`): a `starting` record whose command never said it began
 * within `BACKUP_LIMITS.startGraceMs` is `unknown`/`not-started`, a `running` one whose process is gone, or that has run
 * past its deadline (`deadlineMs`, the command's own `--deadline-ms`) and the time its SIGTERM handler is given to start
 * everything again (`handlerGraceMs`), is `unknown`/`interrupted`. A pid the system has reused since keeps a run
 * "running" until then: the residual, named, since a record never carries more than a pid to tell a process by.
 *
 * THE KEY, `host:backups:<host>` (`backupsKey`, the `host:*` family `docs/backup.md` already names), published by each
 * host's worker every minute and at its start, living 15 minutes: `{ v: 1, host, at, dir, dirUnsafe, backups, more, unsafe,
 * last }`, `dir` whether the host's `.env` names `PI_BACKUP_DIR` (never its value: a path), `dirUnsafe` that it names one
 * that is not this account's own (nothing listed from it then), `backups` the newest 20 of the host's
 * own list (`host-backup.mjs` `listBackups`), `more` how many past them, `unsafe` how many folders were left out because
 * another account could change them, and `last` the newest run asked here, as `runNow` judges it. Delete the key and
 * nothing behaves differently: the next minute publishes it again from the files.
 */
import { BACKUP_ENDING_REASONS, BACKUP_ID_RE, BACKUP_LIMITS, BACKUP_RUN_STATES, backupLastOk } from "./setup-contract.mjs";
import { WORKER_NAME_RE } from "./worker-name.mjs";

/** The manifest's own format (a restore refuses a higher one: a newer release wrote it), and its name in a backup. */
export const BACKUP_FORMAT = 1;
export const MANIFEST_NAME = "manifest.json";
/** `--drain`'s default wait in seconds, `service restart --drain`'s. */
export const DRAIN_TIMEOUT_S = 600;
export const BACKUP_RUN_FILE = ".pi-dispatch-backup-run.json";
/** The launchd job's plist and its log, beside the record (macOS only; a systemd run logs to its unit's journal). */
export const BACKUP_RUN_PLIST = ".pi-dispatch-backup-run.plist";
export const BACKUP_RUN_LOG = ".pi-dispatch-backup-run.log";
export const BACKUP_RUN_MAX_BYTES = 16 * 1024;
export const backupsKey = (host) => `host:backups:${host}`;
export const BACKUPS_MAX_BYTES = 64 * 1024;

const object = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const count = (v, max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(v) && v >= 0 && v <= max;
const orNull = (ok) => (v) => v === null || ok(v);
const only = (v, allowed) => object(v) && Object.keys(v).every((k) => allowed.includes(k));
const TOKEN_NAME_RE = /^[a-z0-9][a-z0-9._-]{0,31}$/;
const UNIT_RE = /^[A-Za-z0-9][A-Za-z0-9._@-]{0,127}$/;
const VERSION_RE = /^\d{1,9}\.\d{1,9}\.\d{1,9}(?:-[0-9A-Za-z.-]{1,40})?$/;
const FACT_KEYS = Object.freeze(["entries", "bytes", "scope", "secret", "restored", "kept", "skipped", "folderRemoved", "valkeyStarted", "queuesResumed", "servicesStarted"]);
/** What a run's own ending did (`ctx.ending.did`): two yes-or-no facts among the counts. */
const FACT_FLAGS = Object.freeze(["folderRemoved", "valkeyStarted"]);
/** A queue a drain pauses: the shared one, or a host's own (`hostQueueName`). */
export const PAUSED_QUEUE_RE = /^pi-jobs(?:@[A-Za-z0-9][A-Za-z0-9._-]{0,63})?$/;

/** A run's counts, as the command writes them: each a count, `scope` a closed word; null where none reads. */
function factsOf(v) {
	if (v === null || v === undefined) return {};
	if (!only(v, FACT_KEYS)) return null;
	const out = {};
	for (const k of FACT_KEYS) {
		if (v[k] === undefined) continue;
		if (k === "scope" ? !["full", "files-only"].includes(v[k]) : FACT_FLAGS.includes(k) ? typeof v[k] !== "boolean" : !count(v[k])) return null;
		out[k] = v[k];
	}
	return out;
}

/** A run record read back through its closed shape, or null. */
export function parseRunRecord(raw) {
	let v = raw;
	if (typeof raw === "string") {
		if (raw.length > BACKUP_RUN_MAX_BYTES) return null;
		try { v = JSON.parse(raw); } catch { return null; }
	}
	if (!only(v, ["v", "id", "op", "backup", "by", "askedAt", "manager", "unit", "state", "reason", "pid", "startedAt", "endedAt", "stoppedSec", "facts", "paused"]) || v.v !== 1) return null;
	const paused = v.paused ?? [];
	if (!Array.isArray(paused) || paused.length > 2 || new Set(paused).size !== paused.length || !paused.every((q) => typeof q === "string" && PAUSED_QUEUE_RE.test(q))) return null;
	if (!orNull((x) => typeof x === "string" && /^[a-f0-9]{32}$/.test(x))(v.id ?? null)) return null;
	if (!["backup", "restore"].includes(v.op) || !orNull((x) => typeof x === "string" && BACKUP_ID_RE.test(x))(v.backup ?? null)) return null;
	if (!orNull((x) => typeof x === "string" && TOKEN_NAME_RE.test(x))(v.by ?? null) || !count(v.askedAt)) return null;
	if (!orNull((x) => x === "systemd" || x === "launchd")(v.manager ?? null) || !orNull((x) => typeof x === "string" && UNIT_RE.test(x))(v.unit ?? null)) return null;
	if (!BACKUP_RUN_STATES.includes(v.state) || !orNull((x) => BACKUP_ENDING_REASONS.includes(x))(v.reason ?? null)) return null;
	if (!orNull((x) => Number.isSafeInteger(x) && x > 0)(v.pid ?? null) || !orNull(count)(v.startedAt ?? null) || !orNull(count)(v.endedAt ?? null) || !orNull((x) => count(x, 7 * 86_400))(v.stoppedSec ?? null)) return null;
	const facts = factsOf(v.facts);
	if (facts === null) return null;
	return { v: 1, id: v.id ?? null, op: v.op, backup: v.backup ?? null, by: v.by ?? null, askedAt: v.askedAt, manager: v.manager ?? null, unit: v.unit ?? null, state: v.state, reason: v.reason ?? null, pid: v.pid ?? null, startedAt: v.startedAt ?? null, endedAt: v.endedAt ?? null, stoppedSec: v.stoppedSec ?? null, facts, paused: [...paused] };
}

/** A record's text as written: its closed fields, in order, and a newline. */
export function runRecordText(record) {
	const parsed = parseRunRecord(record);
	if (!parsed) throw new Error("not a backup run record");
	return `${JSON.stringify(parsed, null, 2)}\n`;
}

/** Whether a process of this pid runs: a signal 0 that is not refused for its absence. */
export function pidAlive(pid, kill = process.kill.bind(process)) {
	if (!Number.isSafeInteger(pid) || pid <= 0) return false;
	try {
		kill(pid, 0);
		return true;
	} catch (error) {
		return error?.code === "EPERM";
	}
}

/** Whether a running record is past its deadline and the grace its SIGTERM handler has to start everything again. */
export const pastDeadline = (record, at) => at - (record.startedAt ?? record.askedAt) > BACKUP_LIMITS.deadlineMs + BACKUP_LIMITS.handlerGraceMs;

/**
 * Where a run is now: the record's own state where it ended, else judged (`starting` past its grace is `not-started`, a
 * `running` one whose process is gone or past its bound is `interrupted`). `{ state, reason }`.
 */
export function runNow(record, { now = Date.now(), alive = pidAlive } = {}) {
	if (!record) return null;
	const at = Number(now);
	if (record.state === "starting") return at - record.askedAt > BACKUP_LIMITS.startGraceMs ? { state: "unknown", reason: "not-started" } : { state: "starting", reason: null };
	if (record.state === "running") {
		if (!alive(record.pid) || pastDeadline(record, at)) return { state: "unknown", reason: "interrupted" };
		return { state: "running", reason: null };
	}
	return { state: record.state, reason: record.reason };
}

/** Whether a run asked here is going on now (`runNow` says starting or running). */
export function runGoing(record, opts) {
	const now = runNow(record, opts);
	return now !== null && (now.state === "starting" || now.state === "running");
}

/** The last run as a plan and the key say it (`backupLastOk`): what, which backup, how it is or ended, when, its counts. */
export function lastOfRecord(record, opts) {
	if (!record) return null;
	const now = runNow(record, opts);
	return { op: record.op, backup: record.backup, state: now.state, reason: now.reason, at: record.askedAt, endedAt: record.endedAt, stoppedSec: record.stoppedSec, entries: Number.isSafeInteger(record.facts?.entries) ? record.facts.entries : null };
}

/** One backup of a host's list as the key carries it: its id, when, its scope, the release that wrote it, the host, its size. */
function backupRowOk(b) {
	return only(b, ["id", "at", "scope", "release", "from", "entries", "bytes", "withSessions", "newer"]) && typeof b.id === "string" && BACKUP_ID_RE.test(b.id) && count(b.at) && ["full", "files-only"].includes(b.scope)
		&& (b.release === null || (typeof b.release === "string" && b.release.length <= 64 && VERSION_RE.test(b.release))) && (b.from === null || (typeof b.from === "string" && WORKER_NAME_RE.test(b.from)))
		&& count(b.entries) && count(b.bytes) && typeof b.withSessions === "boolean" && typeof b.newer === "boolean";
}

/** A host's published backups read back through their closed shape, or null. */
export function parseBackupsRecord(text) {
	let v = text;
	if (typeof text === "string") {
		if (text.length > BACKUPS_MAX_BYTES) return null;
		try { v = JSON.parse(text); } catch { return null; }
	}
	if (!only(v, ["v", "host", "at", "dir", "dirUnsafe", "backups", "more", "unsafe", "last"]) || v.v !== 1 || typeof v.host !== "string" || !WORKER_NAME_RE.test(v.host) || !count(v.at) || typeof v.dir !== "boolean" || (v.dirUnsafe !== undefined && typeof v.dirUnsafe !== "boolean")) return null;
	if (!Array.isArray(v.backups) || v.backups.length > BACKUP_LIMITS.listed || !v.backups.every(backupRowOk) || new Set(v.backups.map((b) => b.id)).size !== v.backups.length) return null;
	if (!count(v.more) || !count(v.unsafe) || !backupLastOk(v.last ?? null)) return null;
	return { v: 1, host: v.host, at: v.at, dir: v.dir, dirUnsafe: v.dirUnsafe === true, backups: v.backups.map((b) => ({ ...b })), more: v.more, unsafe: v.unsafe, last: v.last ? { ...v.last } : null };
}

const bounded = (promise, ms = 3_000) => new Promise((resolve, reject) => {
	const timer = setTimeout(() => reject(new Error("Valkey did not answer")), ms);
	timer.unref?.();
	Promise.resolve(promise).then((v) => { clearTimeout(timer); resolve(v); }, (e) => { clearTimeout(timer); reject(e); });
});

/** Write a host's record (the worker's own key alone), its TTL the publish bound. */
export async function publishBackups(redis, record, { ttlMs = BACKUP_LIMITS.publishTtlMs } = {}) {
	const parsed = parseBackupsRecord(record);
	if (!parsed) throw new Error("not a backups record");
	await bounded(redis.set(backupsKey(parsed.host), JSON.stringify(parsed), "PX", ttlMs));
}

/** `{ <host>: record }` for the hosts asked about, or null where Valkey did not answer. A host with none is absent. */
export async function readBackups(redis, hosts) {
	const names = [...new Set(Array.isArray(hosts) ? hosts : [])].filter((h) => typeof h === "string" && WORKER_NAME_RE.test(h)).slice(0, 64);
	if (names.length === 0) return {};
	try {
		const values = await bounded(redis.mget(...names.map(backupsKey)));
		const out = {};
		names.forEach((host, i) => {
			const record = typeof values?.[i] === "string" ? parseBackupsRecord(values[i]) : null;
			if (record && record.host === host) out[host] = record;
		});
		return out;
	} catch {
		return null;
	}
}

export { VERSION_RE as BACKUP_RELEASE_RE };
