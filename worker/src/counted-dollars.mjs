/**
 * What this machine's own runs put into the deployment's dollar windows (issue #1361, `INT-HOST-REQUESTS`): the answer each
 * machine gives before a lost spend counter is raised again. A counter lives in Valkey alone (docs/costs.md, "When a counter
 * resets"), and after a flush the only account of the money is each machine's own run files, which only its worker reads.
 *
 * READ-ONLY, and per window: `settledMicros` is `dollarWindowFloors`' sum over this machine's records, `heldMicros` what every try
 * of a job has in that window and no record says: what a running one holds (it takes its reserve off the counter when it settles,
 * so it has to be in it), what it settled already, as a run that waits for a person did, and what a try left there whose worker
 * died or whose record its retry wrote over. Each in the windows it was really taken in, so a job that started before a cap was set
 * is in none of that cap's. The tries are the running entries (`runningJobs`' `counted`) and the files they are written to as they
 * go (`taken-dollars.mjs`), which is what a restart leaves. `short` holds the closed words for what could not be read. A window
 * with a word in `short` is not raised by anybody: a machine never answers a sum it knows to be short. What a sum leaves out by
 * design is counted beside it (`uncounted`): runs of the window with money of which nothing says that this Valkey's counter had them.
 *
 * `tries-unsaid`: a run in this window's counter with no such file ran under a version from before them, so what a try before it, or
 * one that died beside it, left in the counter is known to nobody. It passes with the window.
 *
 * A step that was cut off, a try's file that does not read and one that could not be written (`unsaid`) are the word of the windows
 * that had begun when it was written, and of no later one: a step moves money in the windows open then, or in older ones.
 *
 * `residents`: a resident holds money in the same counters and writes no run record, and its segments' own say how much and not in
 * which windows. What it still holds comes off the counter when it settles, so a machine with a resident that may hold some gives
 * no sum. What residents settled before is left out, and the console says that it is.
 */
import { createHash } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { DEPLOYMENT_WINDOWS, deploymentWindowsAt, dollarWindowFloors, reservedInOf } from "./dollar-budget.mjs";
import { parseResidentSegmentRecord, residentRecordsDir } from "./resident-records.mjs";
import { recordReadable } from "./run-history.mjs";
import { COUNTED_HOSTS_MAX } from "./setup-contract.mjs";
import { SIZING_RECORD_MAX_BYTES } from "./size-records.mjs";
import { countedShape, takenSince } from "./taken-dollars.mjs";

const DAY_MS = 24 * 60 * 60 * 1000;
/** How long after its file a step may still pick its windows: the file is written first. */
const STEP_MS = 10 * 60 * 1000;
const WORKER_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const count = (v) => Number.isSafeInteger(v) && v >= 0;

/** This machine's records that ended since `sinceMs`, and how many files that may be one were not read. Throws where the folder does not list. */
async function recordsSince(logsDir, sinceMs, fsp) {
	const records = [];
	let unread = 0;
	for (const name of await fsp.readdir(logsDir)) {
		if (typeof name !== "string" || !name.endsWith(".json")) continue;
		try {
			const path = join(logsDir, name);
			const st = await fsp.stat(path);
			// Written when its run ended, so one last written before the window (less a day of clock skew) is none of it.
			if (!st.isFile() || st.mtimeMs < sinceMs - DAY_MS) continue;
			if (st.size > SIZING_RECORD_MAX_BYTES) { unread++; continue; }
			const record = JSON.parse(await fsp.readFile(path, "utf8"));
			if (record === null || typeof record !== "object" || Array.isArray(record) || typeof record.jobId !== "string") continue;
			const end = Date.parse(record.endedAt ?? "");
			if (Number.isFinite(end) && end < sinceMs) continue;
			if (Number.isFinite(end) && recordReadable(record)) records.push(record);
			else unread++;
		} catch (error) {
			// Removed between the listing and the read is retention's doing; anything else may be a run.
			if (error?.code !== "ENOENT") unread++;
		}
	}
	return { records, unread };
}

/** The UTC days of what this machine's residents still hold by their own records, since `sinceMs`, and how many of their records did not read. A folder that is not there has none. */
async function residentDays(logsDir, sinceMs, fsp) {
	const dir = residentRecordsDir(logsDir);
	const days = new Set();
	let unread = 0;
	let names;
	try { names = await fsp.readdir(dir); } catch (error) { return { days, unread: error?.code === "ENOENT" ? 0 : 1 }; }
	for (const name of names) {
		if (typeof name !== "string" || !name.endsWith(".json")) continue;
		try {
			const path = join(dir, name);
			if ((await fsp.stat(path)).mtimeMs < sinceMs - DAY_MS) continue;
			const record = parseResidentSegmentRecord(await fsp.readFile(path, "utf8"));
			if (record === null) unread++;
			else if (record.hold !== null && record.hold.state === "held" && record.hold.reservedMicros > 0) days.add(record.hold.day);
		} catch (error) {
			if (error?.code !== "ENOENT") unread++;
		}
	}
	return { days, unread };
}

/** Whether `host` runs a resident with money of its own, off the triggers file's `residents`: it may hold some before its segment's record says so. */
export const residentSpends = (entries, host) => Object.values(entries ?? {}).some((e) => e?.worker === host && Number(e.dayHoldMicros) > 0);

/** What a try has in the counters, `[{ micros, in }]`, or null where nobody can say: it moves money now, or a step's answer never came. */
function countedOf(tried) {
	const c = countedShape(tried?.counted);
	return c === null || c.moving ? null : c.parts;
}

/** The bucket a record says its settled money is in for `w`, off this Valkey's counter; null where it says none. */
function bucketOf(record, valkey, w) {
	const said = reservedInOf(record?.dollars?.reservedIn);
	return said !== null && said.valkey === valkey ? said[w] ?? null : null;
}

/**
 * The operation, `{ plan }`: `makeHostOperations` gives it a request. `running` lists the jobs this worker runs
 * (`runningJobs.list()`), `spends` whether a resident of this machine may spend now, `unsaid` when a try's file could not be written, `valkey` is the tag its records carry, `retentionDays` how long its files are kept (0: for ever).
 */
export function makeCountedDollars({ host, logsDir, valkey, retentionDays, running, spends = () => false, unsaid = () => [], now = Date.now, fsp = { readdir, readFile, stat } }) {
	return {
		async plan() {
			const refused = (reason) => ({ state: "refused", reason });
			if (typeof valkey !== "string") return refused("unavailable");
			// The jobs before the files: one that ends in between is in both, never in neither, and its record is then the one that counts.
			const live = (running() ?? []).map((job) => ({ id: job?.id, at: job?.at, parts: countedOf(job) }));
			const nowMs = Number(now());
			const at = deploymentWindowsAt(nowMs);
			const buckets = Object.fromEntries(DEPLOYMENT_WINDOWS.map((w) => [w, at[w].bucket]));
			const sinceMs = Math.min(...DEPLOYMENT_WINDOWS.map((w) => at[w].startMs));
			let read;
			try { read = await recordsSince(logsDir, sinceMs, fsp); } catch { return refused("logs-unreadable"); }
			const residents = await residentDays(logsDir, sinceMs, fsp);
			const floors = dollarWindowFloors(read.records, { host, valkey, buckets });
			// The files after the records: a run that ended in between is in both. A running entry is newer than its file.
			const taken = await takenSince(logsDir, sinceMs - DAY_MS, fsp);
			const keyOf = (id, atMs) => JSON.stringify([id, atMs]);
			const tries = new Map(taken.tries.filter((t) => t.host === host).map((t) => [keyOf(t.id, t.at), { id: t.id, at: t.at, parts: countedOf(t), writtenMs: t.writtenMs }]));
			// The file is read later than the running entry and says the same: the entry counts where its file could not be written.
			for (const job of live) if (!tries.has(keyOf(job.id, job.at))) tries.set(keyOf(job.id, job.at), job);
			// A try's own record names its start; the record of a retry is another try's.
			const own = new Map(read.records.filter((r) => r.host === host && r.dollars).map((r) => [keyOf(r.jobId, Date.parse(r.startedAt ?? "")), r]));
			const extra = (t, w) => {
				const record = own.get(keyOf(t.id, t.at));
				const said = record !== undefined && bucketOf(record, valkey, w) === at[w].bucket && count(record.dollars.settledMicros) ? record.dollars.settledMicros : 0;
				return Math.max(0, t.parts.reduce((n, p) => n + (p.in.valkey === valkey && p.in[w] === at[w].bucket ? p.micros : 0), 0) - said);
			};
			const known = [...tries.values()].filter((t) => t.parts !== null);
			// One whose last step was not answered is known by its record, in this sum or as one that says no window (`uncounted`).
			const steppingNow = new Set(live.filter((job) => job.parts === null).map((job) => keyOf(job.id, job.at)));
			const cutOff = [...tries].filter(([key, t]) => t.parts === null && !own.has(key)).map(([key, t]) => (steppingNow.has(key) ? Infinity : t.writtenMs ?? Infinity));
			const notSaid = [...taken.unread, ...unsaid()];
			const windows = {};
			for (const w of DEPLOYMENT_WINDOWS) {
				const mine = read.records.filter((r) => r.host === host && Date.parse(r.endedAt) >= at[w].startMs && count(r.dollars?.settledMicros) && r.dollars.settledMicros > 0);
				const triedAs = (r) => tries.get(keyOf(r.jobId, Date.parse(r.startedAt ?? "")));
				const has = (r) => bucketOf(r, valkey, w) !== null || (triedAs(r)?.parts ?? []).some((p) => p.in.valkey === valkey && p.in[w] !== undefined);
				const open = (ms) => at[w].startMs <= ms + STEP_MS;
				const short = [
					// A file is removed once it is older than this, so what is left may begin after the window did.
					...(Number(retentionDays) > 0 && nowMs - Number(retentionDays) * DAY_MS > at[w].startMs ? ["runs-removed"] : []),
					...(read.unread + residents.unread > 0 || notSaid.some(open) ? ["runs-unread"] : []),
					...(cutOff.some(open) ? ["holds-unknown"] : []),
					...(read.records.some((r) => r.host === host && bucketOf(r, valkey, w) === at[w].bucket && triedAs(r) === undefined) ? ["tries-unsaid"] : []),
					...(spends() !== false || [...residents.days].some((day) => Date.parse(`${day}T00:00:00.000Z`) >= at[w].startMs) ? ["residents"] : []),
				];
				windows[w] = {
					bucket: at[w].bucket, settledMicros: floors[w], runs: mine.filter((r) => bucketOf(r, valkey, w) === at[w].bucket).length,
					heldMicros: known.reduce((n, t) => n + extra(t, w), 0),
					uncounted: mine.filter((r) => !has(r)).length, short,
				};
			}
			// Another machine's runs in this folder (a shared logs folder, or this one under its old name): it has to answer too.
			const others = new Map();
			const seen = (name, ms) => { if (name !== host && typeof name === "string" && WORKER_NAME.test(name)) others.set(name, Math.max(others.get(name) ?? 0, ms)); };
			for (const r of read.records) seen(r.host, Date.parse(r.endedAt));
			for (const t of taken.tries) if (t.counted.moving || t.counted.parts.length > 0) seen(t.host, Math.max(t.at, t.writtenMs));
			const plan = { valkey, windows, hosts: [...others].sort((a, b) => (a[0] < b[0] ? -1 : 1)).slice(0, COUNTED_HOSTS_MAX).map(([name, lastMs]) => ({ name, lastMs })), hostsMore: Math.max(0, others.size - COUNTED_HOSTS_MAX) };
			return { state: "planned", reason: "ready", digest: createHash("sha256").update(JSON.stringify({ op: "counted-dollars", host, plan })).digest("hex"), plan };
		},
	};
}
