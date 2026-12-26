/**
 * A copy of this host's resident audit rows in Valkey (issue #1382, `INT-RESIDENT-AUDIT-COPY`), so one audit log can show
 * what the always-on automations of every machine did. Until this a row stood in one file on one machine, and a console
 * anywhere else could only say so.
 *
 * THE FILE STAYS THE RECORD (`<logs>/residents/audit/YYYY-MM.jsonl`, resident-records.mjs). A start still waits on its row in
 * the file and never on this copy: the copier reads the file behind its writers, so it also carries the rows another process
 * wrote (the CLI's), those written while no worker ran, and all of them again once Valkey was emptied. A pass that fails is
 * logged once and tried again; it stops nothing.
 *
 *   `resident:audit:<machine>`   a sorted set: a member is `<YYYY-MM>:<the line's place in that file, 12 digits> <the row>`, its
 *                                score the row's time. The place is part of the member, so copying a line twice changes
 *                                nothing, two rows of one millisecond keep the file's order, and two workers that share one
 *                                logs folder write one copy. `<machine>` is the row's own `host`.
 *   `resident:audit-hosts`       a hash, one field per machine whose worker copies: when it last did and how many days it
 *                                keeps. That is how a page tells a machine that has nothing to say from one that is silent and
 *                                from a worker of an earlier release, which writes no field at all. A name whose rows another worker
 *                                copies, such as the one that machine had before, has a field that names that worker.
 *
 * BOUNDED. `RESIDENT_AUDIT_COPY_DAYS` days, or the logs' own retention where that is shorter, and the newest
 * `RESIDENT_AUDIT_COPY_ROWS_MAX` rows per machine. A row is held to `append`'s own rules on the way in and on the way out
 * (`auditRowOf`): ids, names, times and digests, never a text.
 */

import { randomBytes } from "node:crypto";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { RESIDENT_AUDIT_READ_BYTES_MAX, auditRowOf, residentAuditDir } from "./resident-records.mjs";
import { WORKER_NAME_RE } from "./worker-name.mjs";

export const RESIDENT_AUDIT_COPY_PREFIX = "resident:audit:";
export const RESIDENT_AUDIT_HOSTS_KEY = "resident:audit-hosts";
/** A message's own lifetime (`RESIDENT_MESSAGE_TTL_MS`), so a message and the rows about it leave together. */
export const RESIDENT_AUDIT_COPY_DAYS = 35;
export const RESIDENT_AUDIT_COPY_ROWS_MAX = 5_000;
/** How often the file is looked at, and how often a pass with nothing new still says that this machine copies. */
export const RESIDENT_AUDIT_COPY_TICK_MS = 5_000;
export const RESIDENT_AUDIT_COPY_BEAT_MS = 60_000;
/** Past this without a word a machine is silent: a few missed beats, not one. */
export const RESIDENT_AUDIT_COPY_STALE_MS = 5 * RESIDENT_AUDIT_COPY_BEAT_MS;
/** The most machines one read asks about. */
export const RESIDENT_AUDIT_COPY_HOSTS_MAX = 200;

const DAY_MS = 86_400_000;
const BATCH_ROWS = 200;
const OP_TIMEOUT_MS = 5_000;
const MEMBER = /^(\d{4}-\d{2}):(\d{12}) (\{.*\})$/;
const NONCE = /^[0-9a-f]{16}$/;

export const residentAuditCopyKey = (machine) => `${RESIDENT_AUDIT_COPY_PREFIX}${machine}`;

/** How many days this host's copy keeps: the copy's own bound, or the logs' retention where that is shorter (0 keeps the logs for ever). */
export const residentAuditCopyDays = (retentionDays) => (Number.isSafeInteger(retentionDays) && retentionDays > 0 ? Math.min(retentionDays, RESIDENT_AUDIT_COPY_DAYS) : RESIDENT_AUDIT_COPY_DAYS);

function bounded(promise, ms) {
	let timer;
	return Promise.race([
		Promise.resolve(promise),
		new Promise((_, reject) => {
			timer = setTimeout(() => reject(Object.assign(new Error("audit copy timeout"), { code: "ETIMEDOUT" })), ms);
		}),
	]).finally(() => clearTimeout(timer));
}

/** The UTC months, oldest first, that hold a row no older than `fromMs`. */
function monthsFrom(fromMs, nowMs) {
	const months = [];
	const at = new Date(fromMs);
	for (let y = at.getUTCFullYear(), m = at.getUTCMonth(); Date.UTC(y, m, 1) <= nowMs; m += 1) months.push(new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7));
	return months;
}

/**
 * The copier of one worker: `{ pass, start, close }`. `pass()` copies every whole line it has not copied yet and answers
 * `{ copied }`, or `{ error }`; it never throws, and one runs at a time. `start()` passes now and every `tickMs`; `close()`
 * ends the timer after one last pass, so the rows of a worker's own stop go with it.
 *
 * It holds its place per file in memory alone. A start therefore reads the files of its window once from their beginning,
 * which changes nothing that is there already. The hosts' field carries a mark of this process: a pass that writes it takes what
 * stood there in the same step, and one that finds another value, or none, knows that Valkey lost something since and copies from the
 * beginning again at once. A month's file that cannot be read stops no other month's rows; the pass then says no field, so
 * a page names this machine as silent rather than whole.
 */
export function makeResidentAuditCopy({ redis, logsDir, host, retentionDays = 0, fs = nodeFs, now = () => Date.now(), log = () => {}, tickMs = RESIDENT_AUDIT_COPY_TICK_MS, opTimeoutMs = OP_TIMEOUT_MS, nonce = () => randomBytes(8).toString("hex") }) {
	if (typeof host !== "string" || !WORKER_NAME_RE.test(host)) throw new TypeError("makeResidentAuditCopy: host must be a worker name");
	const dir = residentAuditDir(logsDir);
	const days = residentAuditCopyDays(retentionDays);
	const windowMs = days * DAY_MS;
	const mark = nonce();
	const places = new Map(); // month -> the offset of the first byte not yet copied
	const others = new Map(); // another name found in these files -> the time of its newest row
	let said = null; // the field as this process last wrote it
	let saidAt = 0;
	let beatAt = null; // when the fields of machines long gone were last looked for
	let failing = null;
	let running = null;
	let timer = null;
	const op = (promise) => bounded(promise, opTimeoutMs);

	/** The whole lines of `month`'s file from `offset`, as `{ rows: [{ member, score, host }], next }`, null for nothing new, `{ shrank }` for a file shorter than its place. */
	const readFrom = (month, offset) => {
		let fd;
		try {
			fd = fs.openSync(join(dir, `${month}.jsonl`), fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0));
		} catch (error) {
			if (error?.code === "ENOENT") return null;
			throw error;
		}
		try {
			const st = fs.fstatSync(fd);
			if (!st.isFile()) throw Object.assign(new Error("not a file"), { code: "ENOTFILE" });
			if (st.size < offset) return { shrank: true };
			const length = Math.min(st.size - offset, RESIDENT_AUDIT_READ_BYTES_MAX);
			if (length === 0) return null;
			const buffer = Buffer.alloc(length);
			const got = fs.readSync(fd, buffer, 0, length, offset);
			const end = buffer.lastIndexOf(0x0a, got - 1);
			// No line ends here: one is still being written, or this is no audit line at all, which is passed over.
			if (end === -1) return got === RESIDENT_AUDIT_READ_BYTES_MAX ? { rows: [], next: offset + got } : null;
			const rows = [];
			for (let from = 0; from <= end; ) {
				const to = buffer.indexOf(0x0a, from);
				const row = auditRowOf(buffer.toString("utf8", from, to));
				if (row !== null) rows.push({ member: `${month}:${String(offset + from).padStart(12, "0")} ${JSON.stringify(row)}`, score: Date.parse(row.at), host: row.host });
				from = to + 1;
			}
			return { rows, next: offset + end + 1 };
		} finally {
			fs.closeSync(fd);
		}
	};

	// A folder several machines share holds the rows of all, and each may keep its own number of days: another machine's rows are
	// held to the copy's own bound here, and to that machine's days by its own worker.
	const windowOf = (machine) => (machine === host ? windowMs : RESIDENT_AUDIT_COPY_DAYS * DAY_MS);
	const write = async (rows, nowMs) => {
		const byHost = new Map();
		for (const row of rows) if (row.score >= nowMs - windowMs) byHost.set(row.host, [...(byHost.get(row.host) ?? []), row.score, row.member]);
		for (const [machine, args] of byHost) {
			if (machine !== host) others.set(machine, args.reduce((newest, v) => (typeof v === "number" && v > newest ? v : newest), others.get(machine) ?? 0));
			const key = residentAuditCopyKey(machine);
			for (let i = 0; i < args.length; i += 2 * BATCH_ROWS) {
				const answers = await op(redis.multi().zadd(key, ...args.slice(i, i + 2 * BATCH_ROWS)).zremrangebyscore(key, "-inf", `(${nowMs - windowOf(machine)}`).zremrangebyrank(key, 0, -(RESIDENT_AUDIT_COPY_ROWS_MAX + 1)).pexpire(key, windowOf(machine)).exec());
				const refused = answers === null ? new Error("refused") : answers.find(([error]) => error)?.[0];
				if (refused) throw refused;
			}
		}
	};

	/**
	 * Rows of another name in this worker's own files: the name it had, or a machine that shares the folder. Where that name says nothing
	 * for itself, its field says who copies its rows, or no page would list them. Looked at on every beat and not only with new rows: a
	 * rename says that the old name is gone seconds after the worker of the new one read its rows. `at` is its newest row's time, so the
	 * name leaves the pages with that row.
	 */
	const standFor = async (nowMs) => {
		for (const [machine, newest] of others) {
			if (newest < nowMs - windowMs) {
				others.delete(machine);
				continue;
			}
			const held = await op(redis.hget(RESIDENT_AUDIT_HOSTS_KEY, machine));
			const field = held === null ? null : hostFieldOf(held);
			if (held !== null && field?.gone !== true) continue;
			await op(redis.hset(RESIDENT_AUDIT_HOSTS_KEY, machine, JSON.stringify({ v: 1, at: newest, days: Math.max(days, field?.days ?? 0), mark, gone: true, copiedBy: host })));
		}
	};

	const copyRows = async (nowMs) => {
		let copied = 0;
		let unread = null;
		const months = monthsFrom(nowMs - windowMs, nowMs);
		for (const month of places.keys()) if (!months.includes(month)) places.delete(month);
		for (let i = 0; i < months.length; i += 1) {
			const month = months[i];
			for (;;) {
				let read;
				try {
					read = readFrom(month, places.get(month) ?? 0);
				} catch (error) {
					unread ??= error;
					break;
				}
				if (read === null) break;
				// An audit file only ever grows, so this one was replaced or cut by hand, and its lines stand in other places now. The
				// file is the record: this machine's copy is made again from what it holds.
				if (read.shrank) {
					log("resident_audit_copy_file_shrank", { month });
					await op(redis.del(residentAuditCopyKey(host)));
					places.clear();
					i = -1;
					break;
				}
				await write(read.rows, nowMs);
				places.set(month, read.next);
				copied += read.rows.length;
			}
		}
		return { copied, unread };
	};

	/** Says that this machine copies, and answers whether what stood there was what it said last: `false` where Valkey lost it. */
	const say = async (nowMs) => {
		const field = JSON.stringify({ v: 1, at: nowMs, days, mark });
		// This machine's own rows leave with their window even where nothing new pushes them out.
		const answers = await op(redis.multi().zremrangebyscore(residentAuditCopyKey(host), "-inf", `(${nowMs - windowMs}`).hget(RESIDENT_AUDIT_HOSTS_KEY, host).hset(RESIDENT_AUDIT_HOSTS_KEY, { [host]: field }).exec());
		const refused = answers === null ? new Error("refused") : answers.find(([error]) => error)?.[0];
		if (refused) throw refused;
		const kept = said === null || answers[1]?.[1] === said;
		if (!kept) places.clear();
		said = field;
		saidAt = nowMs;
		return kept;
	};

	const onePass = async () => {
		const nowMs = now();
		let { copied, unread } = await copyRows(nowMs);
		if (unread === null && (copied > 0 || said === null || nowMs - saidAt >= RESIDENT_AUDIT_COPY_BEAT_MS || nowMs < saidAt) && !(await say(nowMs))) {
			({ copied, unread } = await copyRows(nowMs));
		}
		if (unread !== null) throw unread;
		if (beatAt === null || nowMs - beatAt >= RESIDENT_AUDIT_COPY_BEAT_MS || nowMs < beatAt) {
			beatAt = nowMs;
			await standFor(nowMs);
			await dropGone(nowMs);
		}
		return { copied };
	};

	/** The fields of machines that have not copied for longer than any copy lives: their rows are gone too. One this release cannot read stays. */
	const dropGone = async (nowMs) => {
		const fields = await op(redis.hgetall(RESIDENT_AUDIT_HOSTS_KEY));
		const gone = Object.entries(fields ?? {}).filter(([, value]) => (hostFieldOf(value)?.at ?? nowMs) < nowMs - RESIDENT_AUDIT_COPY_DAYS * DAY_MS).map(([machine]) => machine);
		if (gone.length > 0) await op(redis.hdel(RESIDENT_AUDIT_HOSTS_KEY, ...gone));
	};

	const pass = () => {
		running ??= onePass()
			.then((done) => {
				if (failing !== null) log("resident_audit_copy_recovered", {});
				failing = null;
				return done;
			})
			.catch((error) => {
				const code = typeof error?.code === "string" ? error.code : "error";
				if (failing !== code) log("resident_audit_copy_failed", { code });
				failing = code;
				return { error: code };
			})
			.finally(() => {
				running = null;
			});
		return running;
	};

	return {
		pass,
		start() {
			void pass();
			timer ??= setInterval(() => void pass(), tickMs);
			timer.unref?.();
			return this;
		},
		async close() {
			clearInterval(timer);
			timer = null;
			// A worker's stop waits on this no longer than on one answer of Valkey's: the next start copies what is left.
			await op(Promise.resolve(running).then(pass)).catch(() => {});
		},
	};
}

/** One machine's field read back: `{ at, days, gone?, copiedBy? }`, or null for anything else. */
function hostFieldOf(text) {
	let raw;
	try {
		raw = JSON.parse(text);
	} catch {
		return null;
	}
	if (raw === null || typeof raw !== "object" || raw.v !== 1 || !Number.isSafeInteger(raw.at) || raw.at < 1 || !Number.isSafeInteger(raw.days) || raw.days < 1 || raw.days > RESIDENT_AUDIT_COPY_DAYS || typeof raw.mark !== "string" || !NONCE.test(raw.mark)) return null;
	return { at: raw.at, days: raw.days, ...(raw.gone === true ? { gone: true, ...(typeof raw.copiedBy === "string" && WORKER_NAME_RE.test(raw.copiedBy) ? { copiedBy: raw.copiedBy } : {}) } : {}) };
}

/**
 * A machine that was retired, or has another name now (machine-names.mjs `clearNameKeys`): its rows stay for their days, under the name it
 * had, and its field says that it is gone rather than silent. Where another worker reads the same files, that one's copier says so over
 * it (`standFor`). A machine that takes the name again says its own field over it.
 * Throws as Valkey does.
 */
export async function markAuditCopyGone(redis, machine) {
	const field = hostFieldOf(await redis.hget(RESIDENT_AUDIT_HOSTS_KEY, machine));
	if (field !== null) await redis.hset(RESIDENT_AUDIT_HOSTS_KEY, machine, JSON.stringify({ v: 1, at: field.at, days: field.days, mark: randomBytes(8).toString("hex"), gone: true }));
}

/** Which machines copy: `{ machines: [{ machine, at, days, silent, gone?, copiedBy? }] }` by name, or `{ unreadable: code }`. Never throws. */
export async function readResidentAuditHosts(redis, { now = () => Date.now(), timeoutMs = OP_TIMEOUT_MS } = {}) {
	try {
		const fields = await bounded(redis.hgetall(RESIDENT_AUDIT_HOSTS_KEY), timeoutMs);
		const machines = Object.entries(fields ?? {})
			.map(([machine, value]) => ({ machine, field: hostFieldOf(value) }))
			.filter(({ machine, field }) => field !== null && WORKER_NAME_RE.test(machine))
			.map(({ machine, field }) => ({ machine, ...field, silent: field.gone !== true && now() - field.at > RESIDENT_AUDIT_COPY_STALE_MS }))
			.sort((a, b) => (a.machine < b.machine ? -1 : 1));
		return { machines: machines.slice(0, RESIDENT_AUDIT_COPY_HOSTS_MAX), ...(machines.length > RESIDENT_AUDIT_COPY_HOSTS_MAX ? { more: machines.length - RESIDENT_AUDIT_COPY_HOSTS_MAX } : {}) };
	} catch (error) {
		return { unreadable: typeof error?.code === "string" ? error.code : "error" };
	}
}

/**
 * One machine's copied rows, newest first: `{ rows: [{ place, row }], from }`, or `{ rows: null, unreadable }`. `place` is
 * the member's own `<YYYY-MM>:<offset>`. `match` picks rows before `limit` counts them; `before` starts below a row already
 * shown, `{ at, place }`. `from` is the time of the oldest row held when the copy is full, so a page can say what lies
 * behind it was let go; null otherwise. A value that is not a row of this machine is left out. Never throws.
 */
export async function readResidentAuditCopy(redis, machine, { limit = 50, before = null, match = () => true, timeoutMs = OP_TIMEOUT_MS } = {}) {
	if (typeof machine !== "string" || !WORKER_NAME_RE.test(machine)) throw new TypeError("not a worker name");
	const key = residentAuditCopyKey(machine);
	const rows = [];
	let more = false;
	try {
		const [held, oldest] = await bounded(Promise.all([redis.zcard(key), redis.zrange(key, 0, 0, "WITHSCORES")]), timeoutMs);
		const max = before === null ? "+inf" : String(before.at);
		for (let skip = 0; !more && skip < RESIDENT_AUDIT_COPY_ROWS_MAX; skip += BATCH_ROWS) {
			const members = await bounded(redis.zrevrangebyscore(key, max, "-inf", "LIMIT", skip, BATCH_ROWS), timeoutMs);
			for (const member of members) {
				const m = MEMBER.exec(member);
				const row = m === null ? null : auditRowOf(m[3]);
				if (row === null || row.host !== machine) continue;
				const place = `${m[1]}:${m[2]}`;
				if (before !== null && Date.parse(row.at) === before.at && place >= before.place) continue;
				if (!match(row)) continue;
				if (rows.length === limit) {
					more = true;
					break;
				}
				rows.push({ place, row });
			}
			if (members.length < BATCH_ROWS) break;
		}
		return { rows, more, from: held >= RESIDENT_AUDIT_COPY_ROWS_MAX && oldest.length === 2 ? Number(oldest[1]) : null };
	} catch (error) {
		return { rows: null, unreadable: typeof error?.code === "string" ? error.code : "error" };
	}
}
