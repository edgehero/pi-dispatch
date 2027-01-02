/**
 * A resident's records on its host (issue #1136, `INT-RUN-HISTORY-FILE-CONTRACT`, "Resident segments"): one record per
 * segment, one container lifetime, and the resident audit file. A resident writes no job record and no
 * `logs/<jobId>.log`.
 *
 *   `<logs>/residents/<name>.s<n>.json`  the segment's record, written when the segment opens and rewritten once when it
 *                                        ends, by tmp file and rename, 0600 in a 0700 folder. `n` counts the resident's
 *                                        segments on this host from 1 and never repeats: the next number above the
 *                                        highest record in the folder, taken by an exclusive link so two writers can
 *                                        never both take it, and the reaper keeps each resident's newest record so the
 *                                        count survives the retention.
 *   `<logs>/residents/<name>.s<n>.log`   the segment's stdout, beside its record (the container runner writes it,
 *                                        size-capped; `residentLogPath` is where).
 *   `<logs>/residents/audit/YYYY-MM.jsonl`  one line per start, stop, pause, resume, `egress-reattached`, renewal and
 *                                        withdrawal (UTC month), and since issue #1266 per message its worker sent,
 *                                        answered, delivered or refused and item it read, appended with the `a` flag at
 *                                        0600 as the allocation audit is (`makeAllocationAudit`).
 *
 * Fields are ids, digests, times, counts and closed words only: a record and an audit row never hold a path, a value or
 * text a resident or a person wrote. Both are reaped on `PI_LOG_RETENTION_DAYS` (`makeResidentRecordsReaper`, `makeResidentAuditReaper`).
 */

import * as nodeFs from "node:fs";
import { join } from "node:path";
import { residentNameProblem } from "./container-names.mjs";
import { WORKER_NAME_RE } from "./worker-name.mjs";

/** The run history's subfolder for residents, and the audit's inside it. */
export const RESIDENTS_LOGS_SUBDIR = "residents";
export const RESIDENT_AUDIT_SUBDIR = "audit";

/**
 * Why the supervisor ended a segment: the record's `reason`. `crashed` is the boot sweep's or the next lease holder's,
 * for a segment whose holder wrote no end (a lost lease's among them: a holder that lost its lease writes no record).
 * `credential-expired` (issue #1136) is a writer's whose forge token could not be renewed before it ran out.
 * `restart` is a crash's, a missed beat's kin: the container ended on its own and is started again after its backoff.
 * `restart-asked` (issue #1191) is a person's restart, through the CLI, the console or a tool: stopped and started again
 * at once, counted toward no crash loop.
 */
export const RESIDENT_SEGMENT_REASONS = Object.freeze(["segment-end", "hold-spent", "restart", "restart-asked", "missed-heartbeat", "crash-loop", "exit-2", "paused", "kill-switch", "entry-changed", "entry-removed", "worker-stop", "crashed", "credential-expired"]);
/** What the exit line said of itself: signed with the container's key and read (`verified`), or not. */
export const RESIDENT_EXIT_AUTH = Object.freeze(["verified", "unverified"]);
/** A hold's settlement basis: each call with a verified line, else the whole reservation. */
export const RESIDENT_HOLD_BASES = Object.freeze(["per-call", "reservation"]);
/** A hold's ledger state (`DES-RUN-BUDGET-LEDGER`). */
export const RESIDENT_HOLD_STATES = Object.freeze(["held", "settled", "released", "settled-crashed"]);
/**
 * The audit file's events. `egress-lost` (issue #1152): a running resident's 30-second check found its grant not holding
 * (`reason` the check's word, `kind` `blocked` or `failed` where the proxy stayed on its network), written when that fact
 * begins or changes; `egress-reattached` when a later check wrote the grant again. `restart` (issue #1191): the CLI's
 * ask of a restart, `by` its person; the stop it causes is the supervisor's own `stop` row, reason `restart-asked`.
 * `new-limit` (issue #1906): a day a crash took has its limit again, `by` the person who asked; its `stop` row likewise.
 * Issue #1266: a message its worker carried, `message-sent` (its outbox sent one to another resident),
 * `message-replied` (it answered one), `message-delivered` (one reached its `/inbox`) and `message-refused` (an outbox
 * entry or a message refused, `reason` the store's word), each with `peer` (the other resident's name, or a person's
 * console session name, `kind` saying which: `resident` or `person`), `message` (the id) and `digest` (the text's
 * sha256), never the text. Issue #1263: `item-read` and `item-read-refused`, an item's text its worker read for it,
 * with `item` (its reference). A reader from before an event drops its row.
 */
export const RESIDENT_AUDIT_EVENTS = Object.freeze(["start", "stop", "pause", "resume", "restart", "new-limit", "egress-reattached", "egress-lost", "renewal", "withdrawal", "message-sent", "message-replied", "message-delivered", "message-refused", "item-read", "item-read-refused"]);
/** The most credential names one record lists (a provider's variables, or the forge profile's name). */
const CREDENTIALS_MAX = 16;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DIGEST_IMAGE = /^[^\s"\\\x00-\x1f\x7f]{1,512}@sha256:[0-9a-f]{64}$/;
const CREDENTIAL_NAME = /^[A-Za-z0-9._-]{1,64}$/;
const WORD = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** A message's peer (issue #1266): a resident's name or a console session's (`TOKEN_NAME_RE`'s charset, which holds both). */
const PEER = /^[a-z0-9][a-z0-9._-]{0,31}$/;
const MESSAGE_ID = /^[0-9a-f]{32}$/;
const DIGEST = /^[0-9a-f]{64}$/;
/** An item as a page or a roadmap names it (issue #1263): `<forge>:<owner>/<name>` then `#<n>`, or `!<n>` for a pull request. */
const ITEM = /^[a-z]{2,16}:[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)+[#!][1-9][0-9]{0,9}$/;
const RECORD_RE = /^([a-z][a-z0-9-]{0,22}[a-z0-9])\.s([1-9][0-9]{0,15})\.(json|log)$/;
const MONTH_FILE = /^\d{4}-\d{2}\.jsonl$/;
const DAY_MS = 86_400_000;

const counted = (v) => Number.isSafeInteger(v) && v >= 0;
const micros = (v) => v === null || counted(v);
const iso = (ms) => new Date(ms).toISOString();

/** `<logs>/residents`. */
export function residentRecordsDir(logsDir) {
	return join(logsDir, RESIDENTS_LOGS_SUBDIR);
}

/** `<logs>/residents/audit`. */
export function residentAuditDir(logsDir) {
	return join(logsDir, RESIDENTS_LOGS_SUBDIR, RESIDENT_AUDIT_SUBDIR);
}

function checked(name, segment) {
	if (residentNameProblem(name) !== null) throw new TypeError("not a resident name");
	if (!Number.isSafeInteger(segment) || segment < 1) throw new TypeError("a segment is a whole number from 1");
}

/** `<logs>/residents/<name>.s<n>.json`. */
export function residentRecordPath(logsDir, name, segment) {
	checked(name, segment);
	return join(residentRecordsDir(logsDir), `${name}.s${segment}.json`);
}

/**
 * `<logs>/residents/<name>.s<n>.log`: where segment `n`'s stdout goes, beside its record. The container runner writes
 * it (size-capped, never into memory, never into the `PI_CAPTURE_JOB_LOGS` file) and `pi-dispatch resident logs` reads
 * the current one (`currentResidentSegment`).
 */
export function residentLogPath(logsDir, name, segment) {
	checked(name, segment);
	return join(residentRecordsDir(logsDir), `${name}.s${segment}.log`);
}

/** The segment numbers of `name`'s records on this host, ascending. A folder not there yet holds none; any other read failure throws. */
export function listResidentSegments(logsDir, name, { fs = nodeFs } = {}) {
	if (residentNameProblem(name) !== null) throw new TypeError("not a resident name");
	let entries;
	try {
		entries = fs.readdirSync(residentRecordsDir(logsDir));
	} catch (error) {
		if (error?.code === "ENOENT") return [];
		throw error;
	}
	const out = [];
	for (const entry of entries) {
		const m = RECORD_RE.exec(entry);
		if (m && m[1] === name && m[3] === "json") out.push(Number(m[2]));
	}
	return out.sort((a, b) => a - b);
}

/** The newest segment number of `name` on this host, or null when it has none. */
export function currentResidentSegment(logsDir, name, { fs = nodeFs } = {}) {
	return listResidentSegments(logsDir, name, { fs }).at(-1) ?? null;
}

/** The segment log's cap in bytes: past it the log keeps its newest part, so a day of output never fills a disk. */
export const RESIDENT_LOG_CAP_BYTES = 16 * 1024 * 1024;
/** How much of a segment log's end is read for its last lines: `pi-dispatch resident logs` and the console's page alike. */
export const RESIDENT_LOG_TAIL_BYTES = 256 * 1024;
/** How many of those lines are shown: `pi-dispatch resident logs`' default and the console's resident page. */
export const RESIDENT_LOG_LINES_SHOWN = 100;

/**
 * Issue #1359: `name`'s segment logs on this host, newest first, each `{ segment, size }`, its size in bytes as it is
 * now. Only a regular file counts: a link where a log belongs is never followed, and is left out. A folder not there
 * yet holds none; any other read failure throws.
 */
export function listResidentLogs(logsDir, name, { fs = nodeFs } = {}) {
	if (residentNameProblem(name) !== null) throw new TypeError("not a resident name");
	let entries;
	try {
		entries = fs.readdirSync(residentRecordsDir(logsDir));
	} catch (error) {
		if (error?.code === "ENOENT") return [];
		throw error;
	}
	const out = [];
	for (const entry of entries) {
		const m = RECORD_RE.exec(entry);
		if (!m || m[1] !== name || m[3] !== "log") continue;
		let st;
		try {
			st = fs.lstatSync(join(residentRecordsDir(logsDir), entry));
		} catch (error) {
			// One the reaper took between the listing and its read is not there.
			if (error?.code === "ENOENT") continue;
			throw error;
		}
		if (st.isFile()) out.push({ segment: Number(m[2]), size: st.size });
	}
	return out.sort((a, b) => b.segment - a.segment);
}

/**
 * The last `lines` lines of segment `segment`'s log, from at most its last `RESIDENT_LOG_TAIL_BYTES`, opened without
 * following a link: `{ lines, size, cut }` (`cut` where the read started past its first byte, its first partial line
 * dropped: no line at all where the window holds no newline), or null where the log is not there. Anything that is not a regular file throws `ENOTFILE`. The one reader of a
 * segment log's end, for `pi-dispatch resident logs` and the console's resident page (issue #1359).
 */
export function readResidentLogTail(logsDir, name, segment, { lines = 100, fs = nodeFs } = {}) {
	const path = residentLogPath(logsDir, name, segment);
	let fd;
	try {
		// O_NONBLOCK: a FIFO where a log belongs would hold a blocking open for ever; it opens at once, and is refused below.
		fd = fs.openSync(path, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0));
	} catch (error) {
		if (error?.code === "ENOENT") return null;
		throw error;
	}
	try {
		const st = fs.fstatSync(fd);
		if (!st.isFile()) throw Object.assign(new Error("not a regular file"), { code: "ENOTFILE" });
		const size = st.size;
		const length = Math.min(size, RESIDENT_LOG_TAIL_BYTES);
		const buffer = Buffer.alloc(length);
		fs.readSync(fd, buffer, 0, length, size - length);
		let text = buffer.toString("utf8");
		// A read that started inside a line drops that partial first line; a window with no newline in it is all one partial
		// line, dropped too, so no line of the window's whole size is ever handed on (issue #1359).
		if (length < size) {
			const at = text.indexOf("\n");
			text = at < 0 ? "" : text.slice(at + 1);
		}
		const all = text.split("\n");
		if (all.at(-1) === "") all.pop();
		return { lines: all.slice(-lines), size, cut: length < size };
	} finally {
		fs.closeSync(fd);
	}
}

/** The hold a record carries, checked, or null. */
function holdOf(hold) {
	if (hold === null || hold === undefined) return null;
	if (typeof hold !== "object" || !DAY.test(hold.day ?? "") || !Number.isSafeInteger(hold.seq) || hold.seq < 1 || !counted(hold.reservedMicros) || !micros(hold.settledMicros ?? null) || !(hold.basis === null || hold.basis === undefined || RESIDENT_HOLD_BASES.includes(hold.basis)) || !RESIDENT_HOLD_STATES.includes(hold.state)) {
		throw new TypeError("a segment's hold is { day, seq, reservedMicros, settledMicros, basis, state }");
	}
	return { day: hold.day, seq: hold.seq, reservedMicros: hold.reservedMicros, settledMicros: hold.settledMicros ?? null, basis: hold.basis ?? null, state: hold.state };
}

/**
 * A segment record from its fields, every one checked (a TypeError names the field; a caller passing one is a defect,
 * never a resident's input). Absent end fields are null: a record of an open segment.
 */
export function residentSegmentRecord({ name, segment, host, venue, image, startedAt, stoppedAt = null, reason = null, restarts = 0, exitAuth = null, hold = null, credentials = [] }) {
	checked(name, segment);
	if (typeof host !== "string" || !WORKER_NAME_RE.test(host)) throw new TypeError("host must be a worker name");
	if (venue !== "local" && venue !== "podman") throw new TypeError("venue must be local or podman");
	if (typeof image !== "string" || !DIGEST_IMAGE.test(image)) throw new TypeError("image must be pinned by digest");
	if (typeof startedAt !== "string" || !ISO.test(startedAt)) throw new TypeError("startedAt must be an ISO UTC time");
	if (stoppedAt !== null && (typeof stoppedAt !== "string" || !ISO.test(stoppedAt))) throw new TypeError("stoppedAt must be an ISO UTC time or null");
	if (reason !== null && !RESIDENT_SEGMENT_REASONS.includes(reason)) throw new TypeError("reason must be one of RESIDENT_SEGMENT_REASONS or null");
	if ((stoppedAt === null) !== (reason === null)) throw new TypeError("stoppedAt and reason come together");
	if (!counted(restarts)) throw new TypeError("restarts must be a count");
	if (exitAuth !== null && !RESIDENT_EXIT_AUTH.includes(exitAuth)) throw new TypeError("exitAuth must be verified, unverified or null");
	if (!Array.isArray(credentials) || credentials.length > CREDENTIALS_MAX || credentials.some((c) => typeof c !== "string" || !CREDENTIAL_NAME.test(c))) throw new TypeError("credentials must be names only");
	return { v: 1, name, segment, host, venue, image, startedAt, stoppedAt, reason, restarts, exitAuth, hold: holdOf(hold), credentials: [...credentials] };
}

/** A record read back, held to the same rules, or null for anything that is not one. */
export function parseResidentSegmentRecord(text) {
	try {
		const raw = typeof text === "string" ? JSON.parse(text) : text;
		if (raw?.v !== 1) return null;
		return residentSegmentRecord(raw);
	} catch {
		return null;
	}
}

let tmpSeq = 0;

/**
 * This host's segment records. `logsDir` the run history, `host` this worker's name, `fs` and `now` seams.
 *
 *   open(fields)  takes the next segment number of `fields.name` (one above the highest record here) and writes its
 *                 record, open (no end), exclusively: a number another writer took first is skipped, never shared.
 *                 Returns `{ segment, path, record }`. Throws on a failure of the disk; nothing is left half written.
 *   close(name, segment, end)  rewrites that record once with its end (`stoppedAt` defaults to now, `reason`,
 *                 `exitAuth`, `hold`, `restarts`), by rename. Returns the record, or null when this host has no such record
 *                 (a crashed segment on another host is recorded in Valkey only, `resident:segments:<name>`).
 *   read(name, segment)  the record, or null.
 *   discard(name, segment)  removes a record this host opened that is still open: a start given up before its container
 *                 ran (its lease lapsed, the worker began to stop, its audit row could not be written), which leaves no
 *                 record, as it started nothing. The number is free again, and no container ever carried it. Answers
 *                 whether one was removed; a closed record, or another host's, is never removed.
 */
export function makeResidentRecords({ logsDir, host, fs = nodeFs, now = () => Date.now() }) {
	const dir = residentRecordsDir(logsDir);
	const ensure = () => {
		fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
	};
	const tmpFor = (path) => `${path}.${process.pid}.${tmpSeq++}.tmp`;
	const writeTmp = (path, record) => {
		const tmp = tmpFor(path);
		fs.writeFileSync(tmp, `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });
		return tmp;
	};
	const read = (name, segment) => {
		let text;
		try {
			text = fs.readFileSync(residentRecordPath(logsDir, name, segment), "utf8");
		} catch (error) {
			if (error?.code === "ENOENT") return null;
			throw error;
		}
		return parseResidentSegmentRecord(text);
	};
	return {
		dir,
		read,
		open(fields) {
			ensure();
			let segment = (currentResidentSegment(logsDir, fields.name, { fs }) ?? 0) + 1;
			for (let tries = 0; tries < 16; tries++, segment++) {
				const record = residentSegmentRecord({ ...fields, host, segment, startedAt: fields.startedAt ?? iso(now()), stoppedAt: null, reason: null, exitAuth: null });
				const path = residentRecordPath(logsDir, fields.name, segment);
				const tmp = writeTmp(path, record);
				try {
					// A hard link appears whole or not at all, and refuses a name that exists: the number is this writer's alone.
					fs.linkSync(tmp, path);
					return { segment, path, record };
				} catch (error) {
					if (error?.code !== "EEXIST") throw error;
				} finally {
					try {
						fs.unlinkSync(tmp);
					} catch {
						// already gone
					}
				}
			}
			throw Object.assign(new Error("no free segment number after 16 tries"), { code: "EEXIST" });
		},
		discard(name, segment) {
			const opened = read(name, segment);
			if (opened === null || opened.stoppedAt !== null || opened.host !== host) return false;
			try {
				fs.unlinkSync(residentRecordPath(logsDir, name, segment));
			} catch (error) {
				if (error?.code === "ENOENT") return false;
				throw error;
			}
			return true;
		},
		close(name, segment, { stoppedAt = iso(now()), reason, exitAuth = null, hold, restarts } = {}) {
			const opened = read(name, segment);
			if (opened === null) return null;
			const record = residentSegmentRecord({ ...opened, stoppedAt, reason, exitAuth, hold: hold === undefined ? opened.hold : hold, restarts: restarts ?? opened.restarts });
			const path = residentRecordPath(logsDir, name, segment);
			const tmp = writeTmp(path, record);
			try {
				fs.renameSync(tmp, path);
			} catch (error) {
				try {
					fs.unlinkSync(tmp);
				} catch {
					// already gone
				}
				throw error;
			}
			return record;
		},
	};
}

/**
 * The resident audit file's writer (`<logs>/residents/audit/YYYY-MM.jsonl`, the UTC month of the row), `makeAllocationAudit`'s
 * shape: the `a` flag, which is O_APPEND, so one row is one write and rows from two processes on one host never
 * interleave inside a line; created 0700 and 0600. `append` THROWS on a failure: the supervisor refuses a start whose
 * row cannot be written, and never a stop.
 *
 * A row is `{ at, host, event, name }` plus, where they apply, `by` (who: a worker name, `cli@<host>`, a console actor's
 * name), `kind` (a pause's kind; on a message's row, issue #1266, whether `peer` is a `resident` or a `person`),
 * `segment`, `reason` (a closed word), `generation` (the lease's), and since issue #1266 `peer` (a resident's name or a
 * console session's), `message` (a message's 32-hex id), `digest` (its text's sha256) and `item` (an item's reference).
 * Any other field, or a value outside its rule, is a TypeError: the file holds ids and closed words only, never a
 * message's text or an item's.
 */
export function makeResidentAudit({ logsDir, host, fs = nodeFs, now = () => Date.now() }) {
	if (typeof host !== "string" || !WORKER_NAME_RE.test(host)) throw new TypeError("makeResidentAudit: host must be a worker name");
	const dir = residentAuditDir(logsDir);
	return {
		dir,
		append({ event, name, ...fields }) {
			const unknown = Object.keys(fields).filter((key) => !AUDIT_OPTIONAL_FIELDS.includes(key));
			if (unknown.length > 0) throw new TypeError(`an audit row holds no ${unknown.join(", ")}`);
			if (!RESIDENT_AUDIT_EVENTS.includes(event)) throw new TypeError("event must be one of RESIDENT_AUDIT_EVENTS");
			if (residentNameProblem(name) !== null) throw new TypeError("not a resident name");
			const problem = auditFieldsProblem(fields);
			if (problem !== null) throw new TypeError(problem);
			const at = iso(now());
			const row = { at, host, event, name, ...auditFieldsOf(fields) };
			fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
			fs.appendFileSync(join(dir, `${at.slice(0, 7)}.jsonl`), `${JSON.stringify(row)}\n`, { flag: "a", mode: 0o600 });
			return row;
		},
	};
}

/** The fields a row may carry beside `at`, `host`, `event` and `name`, in the order a row writes them. */
const AUDIT_OPTIONAL_FIELDS = Object.freeze(["by", "kind", "segment", "reason", "generation", "peer", "message", "digest", "item"]);

/**
 * Why a row's optional fields break `makeResidentAudit`'s rules, as a sentence, or null: the ONE rule the writer throws by
 * and the reader drops a line by, so a row written is a row read back.
 */
function auditFieldsProblem({ by, kind, segment, reason, generation, peer, message, digest, item }) {
	if (by !== undefined && (typeof by !== "string" || by === "" || by.length > 128 || /[\u0000-\u001f\u007f-\u009f]/.test(by))) return "by must be a short name";
	for (const [field, value] of [["kind", kind], ["reason", reason]]) if (value !== undefined && (typeof value !== "string" || value.length > 64 || !WORD.test(value))) return `${field} must be a closed word`;
	for (const [field, value] of [["segment", segment], ["generation", generation]]) if (value !== undefined && (!Number.isSafeInteger(value) || value < 1)) return `${field} must be a whole number from 1`;
	if (peer !== undefined && (typeof peer !== "string" || !PEER.test(peer))) return "peer must be a resident's name or a console session's";
	if (message !== undefined && (typeof message !== "string" || !MESSAGE_ID.test(message))) return "message must be a message id, 32 lower-case hex";
	if (digest !== undefined && (typeof digest !== "string" || !DIGEST.test(digest))) return "digest must be a sha256, 64 lower-case hex";
	if (item !== undefined && (typeof item !== "string" || !ITEM.test(item))) return "item must be an item's reference, <forge>:<owner>/<name>#<n>";
	return null;
}

/** The optional fields a row carries, each only where set, in `AUDIT_OPTIONAL_FIELDS`' order. */
function auditFieldsOf(fields) {
	return Object.fromEntries(AUDIT_OPTIONAL_FIELDS.filter((key) => fields[key] !== undefined).map((key) => [key, fields[key]]));
}

/** How many audit rows `readResidentAuditRows` answers at most, and how much of each month's file's end it reads. */
export const RESIDENT_AUDIT_READ_ROWS_MAX = 200;
export const RESIDENT_AUDIT_READ_BYTES_MAX = 256 * 1024;

/** An audit row read back, held to `append`'s rules, or null for anything that is not one: a line of the file, and a row of its copy in Valkey (resident-audit-copy.mjs). */
export function auditRowOf(text) {
	let raw;
	try {
		raw = JSON.parse(text);
	} catch {
		return null;
	}
	if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
	const { at, host, event, name, ...fields } = raw;
	if (Object.keys(fields).some((key) => !AUDIT_OPTIONAL_FIELDS.includes(key)) || typeof at !== "string" || !ISO.test(at) || typeof host !== "string" || !WORKER_NAME_RE.test(host) || !RESIDENT_AUDIT_EVENTS.includes(event) || residentNameProblem(name) !== null) return null;
	if (auditFieldsProblem(fields) !== null) return null;
	return { at, host, event, name, ...auditFieldsOf(fields) };
}

/**
 * `name`'s rows in this host's resident audit file, newest first (issue #1136, the console's resident page): the UTC month
 * of `now` and the month before it, at most `limit` rows (1 to `RESIDENT_AUDIT_READ_ROWS_MAX`) from at most
 * `RESIDENT_AUDIT_READ_BYTES_MAX` of each file's end, each held to the rules `append` writes by (a line that is not one is
 * left out, and a read that starts inside a line drops that part). A month file that is a link is not opened
 * (`O_NOFOLLOW`). `{ rows }`, or `{ rows: null, unreadable: code }` when a file is there and could not be read; a month
 * with no file holds no rows, and with no audit folder on this host at all the answer says so (`absent: true`), so a
 * reader tells a file not found from a month with no row.
 */
export function readResidentAuditRows(logsDir, name, { limit = 50, fs = nodeFs, now = () => Date.now() } = {}) {
	if (residentNameProblem(name) !== null) throw new TypeError("not a resident name");
	const cap = Number.isSafeInteger(limit) ? Math.min(Math.max(limit, 1), RESIDENT_AUDIT_READ_ROWS_MAX) : 50;
	const dir = residentAuditDir(logsDir);
	const month = new Date(now());
	const months = [month.toISOString().slice(0, 7), new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() - 1, 1)).toISOString().slice(0, 7)];
	const rows = [];
	let found = 0;
	for (const m of months) {
		let fd;
		try {
			// Issue #1359: O_NONBLOCK, as a resident's page reads this on every load: a FIFO named as a month's file opens at
			// once and is refused by the fstat below, where a blocking open would hold the page for ever.
			fd = fs.openSync(join(dir, `${m}.jsonl`), fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0));
		} catch (error) {
			if (error?.code === "ENOENT") continue;
			return { rows: null, unreadable: typeof error?.code === "string" ? error.code : "error" };
		}
		found += 1;
		let text;
		try {
			const st = fs.fstatSync(fd);
			if (!st.isFile()) return { rows: null, unreadable: "ENOTFILE" };
			const length = Math.min(st.size, RESIDENT_AUDIT_READ_BYTES_MAX);
			const buffer = Buffer.alloc(length);
			fs.readSync(fd, buffer, 0, length, st.size - length);
			text = buffer.toString("utf8");
			if (length < st.size) text = text.slice(text.indexOf("\n") + 1);
		} catch (error) {
			return { rows: null, unreadable: typeof error?.code === "string" ? error.code : "error" };
		} finally {
			fs.closeSync(fd);
		}
		const mine = text.split("\n").map(auditRowOf).filter((row) => row !== null && row.name === name);
		rows.push(...mine.reverse());
		if (rows.length >= cap) break;
	}
	if (found === 0) {
		// Neither month has a file: an audit folder that is not on this host at all is "not found", never "no row".
		try {
			fs.statSync(dir);
		} catch (error) {
			if (error?.code === "ENOENT") return { rows: [], absent: true };
			return { rows: null, unreadable: typeof error?.code === "string" ? error.code : "error" };
		}
	}
	return { rows: rows.slice(0, cap) };
}

/**
 * The reaper of the segment records and logs (`residents/<name>.s<n>.json` and `.log`), on `PI_LOG_RETENTION_DAYS` like
 * the run history: a file whose last write (mtime) is older than the retention goes, except each resident's NEWEST
 * record and its log, which stay, so the next segment's number is still one above it. 0 keeps everything. Only names of
 * the record shape are touched, never the audit folder or anything an operator put there. Never throws.
 */
export function makeResidentRecordsReaper({ logsDir, retentionDays, fs = nodeFs, log = () => {}, now = () => Date.now() }) {
	const dir = residentRecordsDir(logsDir);
	return async function reapResidentRecords({ stopped = () => false } = {}) {
		if (retentionDays === 0) return;
		let names;
		try {
			names = fs.readdirSync(dir);
		} catch (error) {
			if (error?.code === "ENOENT") return;
			log("resident_records_reaper_skipped", { reason: typeof error?.code === "string" ? error.code : "error" });
			return;
		}
		const newest = new Map();
		for (const name of names) {
			const m = RECORD_RE.exec(name);
			if (m && m[3] === "json") newest.set(m[1], Math.max(newest.get(m[1]) ?? 0, Number(m[2])));
		}
		const cutoff = now() - retentionDays * DAY_MS;
		for (const name of names) {
			await new Promise((resolve) => setImmediate(resolve));
			if (stopped()) return;
			const m = RECORD_RE.exec(name);
			if (!m || newest.get(m[1]) === Number(m[2])) continue;
			try {
				const st = fs.lstatSync(join(dir, name));
				if (st.isFile() && st.mtimeMs < cutoff) {
					fs.unlinkSync(join(dir, name));
					log("reaped_resident_record", { file: name });
				}
			} catch (error) {
				log("resident_records_reaper_skipped", { file: name, reason: typeof error?.code === "string" ? error.code : "error" });
			}
		}
	};
}

/**
 * The reaper of the resident audit files (`residents/audit/YYYY-MM.jsonl`), `makeAllocationLogReaper`'s rule: a file
 * whose last write is older than the retention goes; 0 keeps everything; only names of the month shape are touched.
 * Never throws.
 */
export function makeResidentAuditReaper({ logsDir, retentionDays, fs = nodeFs, log = () => {}, now = () => Date.now() }) {
	const dir = residentAuditDir(logsDir);
	return async function reapResidentAudit({ stopped = () => false } = {}) {
		if (retentionDays === 0) return;
		let names;
		try {
			names = fs.readdirSync(dir);
		} catch (error) {
			if (error?.code === "ENOENT") return;
			log("resident_audit_reaper_skipped", { reason: typeof error?.code === "string" ? error.code : "error" });
			return;
		}
		const cutoff = now() - retentionDays * DAY_MS;
		for (const name of names) {
			await new Promise((resolve) => setImmediate(resolve));
			if (stopped()) return;
			if (!MONTH_FILE.test(name)) continue;
			try {
				const st = fs.lstatSync(join(dir, name));
				if (st.isFile() && st.mtimeMs < cutoff) {
					fs.unlinkSync(join(dir, name));
					log("reaped_resident_audit", { file: name });
				}
			} catch (error) {
				log("resident_audit_reaper_skipped", { file: name, reason: typeof error?.code === "string" ? error.code : "error" });
			}
		}
	};
}
