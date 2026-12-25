/**
 * The run records a capacity report reads (issue #599, DES-CAPACITY-FROM-RECORDS), and what they cover. Two sources,
 * merged by the one rule the panel already reads the fleet's runs by (run-mirror.mjs `mergeRuns`):
 *
 *   - THE RUN MIRROR, where workers declared names (`runs:index`, `runs:rec:*`, `runs:horizon` and `runs:since`,
 *     run-mirror.mjs): every named host's records. Read in a fixed number of bounded round trips: ONE script
 *     (`READ_SCRIPT`: the size, the oldest score, the horizon, the mirror's start and the members over the window, one
 *     snapshot, so a flush between them cannot mix two states), then MGET in chunks of `CAPACITY_MGET_CHUNK`. A body
 *     over 256 KiB is skipped and counted, as a local file is. READ-ONLY: unlike `readMirroredRuns`, this reader prunes nothing, so a
 *     report can never change what another surface shows.
 *   - THE LOCAL FILES in the logs directory, size-records.mjs' pattern: an mtime prefilter (a file last written before
 *     the window, less a day of skew, is not opened) and the 256 KiB cap per file (`SIZING_RECORD_MAX_BYTES`), a larger
 *     file skipped and counted.
 *
 * WHAT EACH COVERS, never more than it can show, so a report never reads lost history as idle time. The two sources
 * cover different hosts, so each states its own start and `computeCapacity` judges every host by the sources that hold
 * all of its runs:
 *   - the local files hold this host's runs (and every host's, on a shared logs directory) back to
 *     `PI_LOG_RETENTION_DAYS` (0 keeps them). An absent or unreadable directory covers nothing (`local: null`): a host
 *     whose files are gone has no history here, not an idle one;
 *   - the mirror holds the named hosts' runs back to the LATEST of: the mirror's own start (`runs:since`, trusted only
 *     while the run that vouches for it is in the index; without a trusted one, the index's oldest run, since an index
 *     written before that key, recreated by a worker that does not know it, or whose key was lost, vouches for nothing
 *     older), the deepest window any writer keeps
 *     (`mirrorWindowMs(0)`), the fleet horizon (`runs:horizon`, raised by every writer whose trim removed runs, by its
 *     OWN retention or its own count cap, so a peer with a short retention cuts everyone's history and says so), the oldest
 *     run when the index is at the cap (`indexMax`, the deployment's `PI_RUN_MIRROR_MAX_RUNS`; see `readMirrorWindow`)
 *     and that run ended after the window began, and the newest run whose body has
 *     expired while its index member stayed (its writer has not trimmed since). Any of these past the window's start
 *     makes it `truncated`. The start is the one bound that survives losing the mirror's keys: a flushed or replaced
 *     Valkey, or an index that expired, loses the horizon with the runs, and the next write recreates an index whose
 *     other bounds all reach back past the loss, so without it a peer read every lost run as idle.
 *
 * An absent index is `off` (no named worker, or none since the index expired), and an unreachable or slow Valkey is
 * read as no mirror, both with the reason stated: the local files are still read, and the report says it is local
 * only. Every Valkey call is bounded (`bounded`, host-registry.mjs' reason: this client QUEUES a command while offline
 * rather than rejecting it, so an unbounded await is a hang, not an error).
 *
 * A record from a NEWER pi-dispatch (issue #761, run-history.mjs `recordReadable`) is not read by either source: a
 * capacity report adds up slot time and sizes, fields whose meaning that release may have changed. It is skipped and
 * COUNTED (`newerSkipped`, and a reason naming the count), so the report says it is partial rather than reading a
 * busy host as idle. Each source skips its own before the merge, so an older attempt's readable copy of the same job
 * (a retry that landed on a newer host) still counts its own slot. The merged count is of distinct job ids, the key
 * `mergeRuns` keeps one record per: a host rolled back from a newer release holds its own newer records both on disk
 * and in the mirror, and each is one record the report did not read, not two.
 *
 * Never throws.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { readFile, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { READ_SCRIPT, RUNS_HORIZON, RUNS_HORIZON_MEMBER, RUNS_INDEX, RUNS_INDEX_MAX, RUNS_SINCE, mergeRuns, mirrorWindowMs, runRecordKey } from "./run-mirror.mjs";
import { recordReadable } from "./run-history.mjs";
import { SIZING_RECORD_MAX_BYTES } from "./size-records.mjs";

/**
 * How many record bodies one MGET asks for: a full mirror at the default cap of 5,000 runs is ten round trips, never one
 * 5,000-key command, and at the 20,000 ceiling (`RUN_MIRROR_MAX_RUNS_MAX`) forty.
 */
export const CAPACITY_MGET_CHUNK = 500;
/** How long one Valkey call may take before the mirror is read as unreachable. */
export const CAPACITY_OP_TIMEOUT_MS = 2_000;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * A source's newer-release fields: `newerSkipped` (how many) and `newerIds` (their job ids, which the merged count
 * de-duplicates), both absent when there are none, so a whole-result comparison of a read without one is unchanged.
 */
function newerOf(ids) {
	return ids.length > 0 ? { newerSkipped: ids.length, newerIds: ids } : {};
}

/** Reject rather than wait forever (host-registry.mjs `bounded`). */
function bounded(promise, ms) {
	return new Promise((resolve, reject) => {
		const t = setTimeout(() => reject(new Error("timeout")), ms);
		Promise.resolve(promise).then(
			(v) => (clearTimeout(t), resolve(v)),
			(e) => (clearTimeout(t), reject(e)),
		);
	});
}

/**
 * The mirror's records that ended after `sinceMs`: `{ records, state, fromMs, truncated, skipped }`, `state` "ok", "off"
 * or "unreachable (<reason>)", `fromMs` where its history starts (see the header), plus `newerSkipped`, how many
 * records from a newer pi-dispatch were left out, and `newerIds`, their job ids, only when there were any. A newer
 * record with no job id is not counted: `mergeRuns` keeps no record without one, so it is none the report would read.
 * Never throws.
 *
 * `indexMax` is the deployment's run index cap (`PI_RUN_MIRROR_MAX_RUNS`, issue #761; the built-in 5,000 when not
 * given). An index at or over it may have been cut by count, so its history starts no earlier than its oldest run. The
 * cap the reader is told, not the built-in one: an index of a raised cap that holds 6,000 runs was never trimmed, and
 * reading it against 5,000 marked a whole history as cut. A count trim since issue #599 also raises the horizon, which
 * says the same; this clause is for a writer from before that, which trimmed at the built-in 5,000 and recorded no
 * horizon. A reader told a cap above that writer's misses its cut (a fleet that still runs such a worker caps the
 * index at 5,000 anyway); one told a lower cap than the fleet's reads its history as starting at the oldest run, which
 * errs toward missing history, never toward idle time.
 */
export async function readMirrorWindow(redis, { sinceMs, nowMs, timeoutMs = CAPACITY_OP_TIMEOUT_MS, chunk = CAPACITY_MGET_CHUNK, indexMax = RUNS_INDEX_MAX } = {}) {
	const none = (state) => ({ records: [], state, fromMs: null, truncated: false, skipped: 0 });
	if (!redis) return none("off");
	try {
		const snap = await bounded(redis.eval(READ_SCRIPT, 3, RUNS_INDEX, RUNS_HORIZON, RUNS_SINCE, RUNS_HORIZON_MEMBER, sinceMs), timeoutMs);
		if (!Array.isArray(snap)) throw new Error("the index did not answer a list");
		const size = Number(snap[0]);
		if (!Number.isSafeInteger(size) || size <= 0) return none("off");
		const num = (v) => (typeof v === "string" && /^\d{1,16}$/.test(v) ? Number(v) : typeof v === "number" && Number.isSafeInteger(v) ? v : NaN);
		const oldestMs = num(snap[1]);
		const horizonMs = num(snap[2]);
		// The start counts only while the run that vouches for it is in the index (`RUNS_SINCE`).
		const startMs = snap[4] === 1 ? num(snap[3]) : NaN;
		const ids = snap[5];
		if (!Array.isArray(ids) || ids.length % 2 !== 0) throw new Error("the index did not answer a list");
		const members = [];
		for (let i = 0; i < ids.length; i += 2) members.push({ id: ids[i], score: Number(ids[i + 1]) });
		const records = [];
		let skipped = 0;
		const newerIds = [];
		let expiredMs = NaN;
		for (let i = 0; i < members.length; i += chunk) {
			const part = members.slice(i, i + chunk);
			const bodies = await bounded(redis.mget(...part.map((m) => runRecordKey(m.id))), timeoutMs);
			part.forEach((m, k) => {
				const raw = Array.isArray(bodies) ? bodies[k] : null;
				if (typeof raw !== "string" || raw === "") {
					// Expired while its member stayed: a run this index once held and no longer shows, so the history of the
					// mirror cannot start before it (the members are newest first, so the first one found is the newest).
					if (!Number.isFinite(expiredMs) && Number.isFinite(m.score)) expiredMs = m.score;
					return;
				}
				if (Buffer.byteLength(raw, "utf8") > SIZING_RECORD_MAX_BYTES) {
					skipped++;
					return;
				}
				try {
					const record = JSON.parse(raw);
					if (record === null || typeof record !== "object" || Array.isArray(record)) return;
					if (recordReadable(record)) records.push(record);
					else if (typeof record.jobId === "string" && record.jobId !== "") newerIds.push(record.jobId);
				} catch {
					// unparseable is not showable
				}
			});
		}
		let fromMs = Math.max(sinceMs, nowMs - mirrorWindowMs(0));
		// The mirror's own start; without a trusted one, the oldest run the index holds (`RUNS_SINCE`): never the window's
		// start.
		if (Number.isFinite(startMs)) fromMs = Math.max(fromMs, startMs);
		else if (Number.isFinite(oldestMs)) fromMs = Math.max(fromMs, oldestMs);
		if (Number.isFinite(horizonMs)) fromMs = Math.max(fromMs, horizonMs);
		if (size >= indexMax && Number.isFinite(oldestMs)) fromMs = Math.max(fromMs, oldestMs);
		if (Number.isFinite(expiredMs)) fromMs = Math.max(fromMs, expiredMs);
		fromMs = Math.min(fromMs, nowMs);
		return { records, state: "ok", fromMs, truncated: fromMs > sinceMs, skipped, ...newerOf(newerIds) };
	} catch (err) {
		return none(`unreachable (${err?.message ?? "error"})`);
	}
}

/**
 * This host's records that ended after `sinceMs`: `{ records, skipped, unreachable, absent }`, plus `newerSkipped`, how
 * many records of the window from a newer pi-dispatch were left out, and `newerIds`, their job ids, only when there
 * were any. `fs` is `{ readdirSync,
 * statSync, readFileSync }`.
 *
 * `deadlineAt` (issue #761, doctor's dollar window check): an instant on `clock` past which no further file is opened,
 * the result then carrying `cutShort: true`. The loop is synchronous, so a bound raced against it from outside could
 * not stop it; this one is checked before each file. A read cut short returns fewer records, which for every caller
 * that passes it only lowers what it adds up. Absent, every file is read, as before.
 */
export function readLocalWindow(logsDir, { sinceMs, fs = { readdirSync, readFileSync, statSync }, deadlineAt = null, clock = Date.now } = {}) {
	let names;
	try {
		names = fs.readdirSync(logsDir);
	} catch (err) {
		const absent = err?.code === "ENOENT";
		return { records: [], skipped: 0, unreachable: absent ? null : `logs dir unreadable (${err?.code ?? "read-error"})`, absent };
	}
	const found = localWindow(sinceMs);
	let cutShort = false;
	for (const name of names) {
		if (typeof name !== "string" || !name.endsWith(".json")) continue;
		if (Number.isFinite(deadlineAt) && clock() > deadlineAt) {
			cutShort = true;
			break;
		}
		try {
			const path = join(logsDir, name);
			if (found.opens(fs.statSync(path))) found.take(fs.readFileSync(path));
		} catch {
			// unparseable, or reaped between the listing and the read
		}
	}
	return { ...found.result(), ...(cutShort ? { cutShort: true } : {}) };
}

/** The rules one local record file is read by, for both readers below: which file is opened, and what of it counts. */
function localWindow(sinceMs) {
	const records = [];
	const newerIds = [];
	let skipped = 0;
	return {
		opens(st) {
			// A record file is written when its run ends, so one last written before the window (less a day of skew) holds
			// no run that reaches into it.
			if (!st.isFile() || st.mtimeMs < sinceMs - DAY_MS) return false;
			if (st.size > SIZING_RECORD_MAX_BYTES) skipped++;
			return st.size <= SIZING_RECORD_MAX_BYTES;
		},
		take(buf) {
			if (buf.length > SIZING_RECORD_MAX_BYTES) {
				skipped++; // it grew between the stat and the read
				return;
			}
			const record = JSON.parse(buf.toString("utf8"));
			if (record === null || typeof record !== "object" || Array.isArray(record) || typeof record.jobId !== "string") return;
			// `endedAt` is in the stable core, so a newer record is judged against the window before it is skipped: only one
			// the report would have read is counted.
			const end = Date.parse(record.endedAt ?? "");
			if (!Number.isFinite(end) || end <= sinceMs) return;
			if (recordReadable(record)) records.push(record);
			else newerIds.push(record.jobId);
		},
		result: () => ({ records, skipped, unreachable: null, absent: false, ...newerOf(newerIds) }),
	};
}

/**
 * `readLocalWindow` without holding the event loop (issue #1318: a worker reads 30 days of runs while it prepares a
 * portfolio job, beside every other job of the host): the same files by the same rules, every stat and read awaited.
 * `fsp` is `{ readdir, stat, readFile }`.
 */
export async function readLocalWindowAsync(logsDir, { sinceMs, fsp = { readdir, stat, readFile } } = {}) {
	let names;
	try {
		names = await fsp.readdir(logsDir);
	} catch (err) {
		const absent = err?.code === "ENOENT";
		return { records: [], skipped: 0, unreachable: absent ? null : `logs dir unreadable (${err?.code ?? "read-error"})`, absent };
	}
	const found = localWindow(sinceMs);
	for (const name of names) {
		if (typeof name !== "string" || !name.endsWith(".json")) continue;
		try {
			const path = join(logsDir, name);
			if (found.opens(await fsp.stat(path))) found.take(await fsp.readFile(path));
		} catch {
			// unparseable, or reaped between the listing and the read
		}
	}
	return found.result();
}

/**
 * The records of the window `[sinceMs, nowMs]` from both sources, merged, and what each covers: `{ records, mirrorState,
 * localAbsent, coverage }`,
 * `coverage` being `{ source, reason, localHost, localHosts, local: { fromMs } | null, mirror: { fromMs, truncated,
 * hosts } | null, skipped }` as `computeCapacity` reads it, plus `newerSkipped` when records from a newer pi-dispatch
 * were left out (the reason then names how many). `redis` may be null (no Valkey to ask); `noMirrorReason` then
 * says why, in place of "no run mirror". `localHost` is this host's name. `indexMax` is the deployment's run index cap
 * (`readMirrorWindow`; capacity-cli.mjs `deploymentFacts` reads it). `yielding` reads the files without holding the event
 * loop (`readLocalWindowAsync`), for a caller inside a running worker. Never throws.
 */
export async function readCapacityRecords({ redis = null, logsDir, sinceMs, nowMs, fs, retentionDays = 0, localHost = null, noMirrorReason = null, timeoutMs = CAPACITY_OP_TIMEOUT_MS, chunk = CAPACITY_MGET_CHUNK, indexMax = RUNS_INDEX_MAX, yielding = false } = {}) {
	const mirror = await readMirrorWindow(redis, { sinceMs, nowMs, timeoutMs, chunk, indexMax });
	const local = yielding ? await readLocalWindowAsync(logsDir, { sinceMs, ...(fs ? { fsp: fs } : {}) }) : readLocalWindow(logsDir, { sinceMs, ...(fs ? { fs } : {}) });
	const mirrored = mirror.state === "ok";
	const days = Number(retentionDays);
	const localFromMs = Math.min(nowMs, Number.isFinite(days) && days > 0 ? Math.max(sinceMs, nowMs - days * DAY_MS) : sinceMs);
	const localRead = local.unreachable === null && !local.absent;
	const reasons = [];
	if (!mirrored) {
		if (!redis && noMirrorReason) reasons.push(noMirrorReason);
		else if (mirror.state === "off") reasons.push("no run mirror: only this host's files were read");
		else reasons.push(`run mirror ${mirror.state}: only this host's files were read`);
	}
	if (local.absent) reasons.push("no logs directory here, so this host's own runs are not read");
	if (local.unreachable) reasons.push(local.unreachable);
	const skipped = local.skipped + mirror.skipped;
	if (skipped > 0) reasons.push(`${skipped} record${skipped === 1 ? "" : "s"} over ${SIZING_RECORD_MAX_BYTES / 1024} KiB skipped`);
	// Distinct job ids, as the records are merged (the header): the same newer record on disk and in the mirror is one.
	const newerSkipped = new Set([...(local.newerIds ?? []), ...(mirror.newerIds ?? [])]).size;
	if (newerSkipped > 0) reasons.push(`${newerSkipped} record${newerSkipped === 1 ? "" : "s"} from a newer pi-dispatch not read`);
	const hostsOf = (records) => [...new Set(records.map((r) => r.host).filter((h) => typeof h === "string" && h !== ""))].sort();
	return {
		// One per job id, the later end winning (a retry can land on another host); `Infinity` keeps every run, since the
		// window, not a page, bounds this read.
		records: mergeRuns(local.records, mirror.records, { limit: Infinity }),
		// "ok", "off" or "unreachable (<reason>)": a caller that named this Valkey fails on the last.
		mirrorState: mirror.state,
		// A logs directory that does not exist (ENOENT, and only that), with the window its files would have covered:
		// `coverage.local` stays null for it, as the capacity report reads it, and a caller for whom an absent folder is
		// a read that showed no run (the Zero touch report, issue #962) takes it from here. Null when the folder is there.
		localAbsent: local.absent ? { fromMs: localFromMs } : null,
		coverage: {
			source: mirrored ? (localRead ? "mirror+local" : "mirror") : "local",
			reason: reasons.length > 0 ? reasons.join("; ") : null,
			localHost,
			localHosts: hostsOf(local.records),
			local: localRead ? { fromMs: localFromMs } : null,
			mirror: mirrored ? { fromMs: mirror.fromMs, truncated: mirror.truncated, hosts: hostsOf(mirror.records) } : null,
			skipped,
			...(newerSkipped > 0 ? { newerSkipped } : {}),
		},
	};
}

/**
 * From when on `read` (a `readCapacityRecords` answer) holds EVERY machine's runs: `{ fromMs, partial, others }`, for a
 * surface that adds money or runs up over a window and must say when it may be too low (issues #1312, #1361). A window that
 * starts before `fromMs`, or a `partial` read, is not whole.
 *
 *   - Another machine's runs are in the mirror alone, so where there is one (`others`: a live row, a mirrored record or a
 *     local record of another host) the mirror's own start counts, and with no mirror nothing is whole.
 *   - This machine's runs are in its own files, so a young or absent mirror takes nothing from a deployment of one.
 *   - A mirror that did not answer leaves nothing whole: it may have named a machine nothing else does.
 *   - `partial`: a record was there and was not read (too large, or a newer release's).
 *
 * `live` is the registry rows' names, or null where the registry was not read whole: then another machine is assumed.
 */
export function recordsWholeFrom(read, { localHost = null, live = null, nowMs }) {
	const { coverage, mirrorState } = read;
	// A folder that is not there is a machine that never ran a job, unless the mirror holds a run: then its files are gone.
	const local = coverage.local ?? (coverage.mirror === null ? read.localAbsent : null) ?? null;
	const names = new Set([...(live ?? []), ...coverage.localHosts, ...(coverage.mirror?.hosts ?? [])]);
	names.delete(localHost);
	const others = live === null || names.size > 0;
	const partial = coverage.skipped > 0 || (coverage.newerSkipped ?? 0) > 0;
	if (mirrorState.startsWith("unreachable") || (local === null && coverage.mirror === null)) return { fromMs: nowMs, partial: true, others };
	if (!others) return { fromMs: local?.fromMs ?? coverage.mirror.fromMs, partial, others };
	if (coverage.mirror === null) return { fromMs: nowMs, partial: true, others };
	// This machine's own files may be reaped sooner than the mirror's copies of its runs, or not be here at all.
	return { fromMs: Math.max(coverage.mirror.fromMs, local?.fromMs ?? 0), partial, others };
}
