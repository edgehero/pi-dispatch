/**
 * What this machine's own runs put into the deployment's dollar windows (issue #1361, `INT-HOST-REQUESTS`): the answer each
 * machine gives before a lost spend counter is raised again. A counter lives in Valkey alone (docs/costs.md, "When a counter
 * resets"), and after a flush the only account of the money is each machine's own run files, which only its worker reads.
 *
 * READ-ONLY, and per window: `settledMicros` is `dollarWindowFloors`' sum over this machine's records, `heldMicros` what the
 * jobs it runs now have in that window and no record says yet: what they hold (a job that settles later takes its reserve off the
 * counter, so it has to be in it) and what they settled already, as a run that waits for a person did. Each in the windows it was
 * really taken in (`runningJobs`' `counted`), so a job that started before a cap was set is in none of that cap's. `short` holds
 * the closed words for what could not be read. A window with a word in `short` is not raised by anybody: a machine never answers a
 * sum it knows to be short. What a sum leaves out by design is counted beside it (`uncounted`): runs of the window with money
 * whose record does not say that this Valkey's counter had them.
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

const DAY_MS = 24 * 60 * 60 * 1000;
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

/** What a running job has in the counters, `[{ micros, in }]`, or null where nobody can say: it moves money now, or a step's answer never came. */
function countedOf(job) {
	const c = job?.counted;
	if (c?.moving !== false || !Array.isArray(c.parts)) return null;
	return c.parts.every((p) => count(p?.micros) && p.in !== null && typeof p.in === "object") ? c.parts : null;
}

/**
 * The operation, `{ plan }`: `makeHostOperations` gives it a request. `running` lists the jobs this worker runs
 * (`runningJobs.list()`), `spends` whether a resident of this machine may spend now, `valkey` is the tag its records carry, `retentionDays` how long its files are kept (0: for ever).
 */
export function makeCountedDollars({ host, logsDir, valkey, retentionDays, running, spends = () => false, now = Date.now, fsp = { readdir, readFile, stat } }) {
	return {
		async plan() {
			const refused = (reason) => ({ state: "refused", reason });
			if (typeof valkey !== "string") return refused("unavailable");
			// The jobs before the files: one that ends in between is in both, never in neither, and its record is then the one that counts.
			const jobs = (running() ?? []).map((job) => ({ id: job?.id, at: job?.at, parts: countedOf(job) }));
			const nowMs = Number(now());
			const at = deploymentWindowsAt(nowMs);
			const buckets = Object.fromEntries(DEPLOYMENT_WINDOWS.map((w) => [w, at[w].bucket]));
			const sinceMs = Math.min(...DEPLOYMENT_WINDOWS.map((w) => at[w].startMs));
			let read;
			try { read = await recordsSince(logsDir, sinceMs, fsp); } catch { return refused("logs-unreadable"); }
			const residents = await residentDays(logsDir, sinceMs, fsp);
			const floors = dollarWindowFloors(read.records, { host, valkey, buckets });
			const recorded = (job) => read.records.some((r) => r.host === host && r.jobId === job.id && Date.parse(r.endedAt) >= job.at);
			const unsaid = jobs.filter((job) => !recorded(job));
			const parts = unsaid.flatMap((job) => job.parts ?? []);
			const holdsKnown = unsaid.every((job) => job.parts !== null);
			const windows = {};
			for (const w of DEPLOYMENT_WINDOWS) {
				const mine = read.records.filter((r) => r.host === host && Date.parse(r.endedAt) >= at[w].startMs && count(r.dollars?.settledMicros) && r.dollars.settledMicros > 0);
				const has = (r) => { const said = reservedInOf(r.dollars.reservedIn); return said !== null && said.valkey === valkey && said[w] !== undefined; };
				const short = [
					// A file is removed once it is older than this, so what is left may begin after the window did.
					...(Number(retentionDays) > 0 && nowMs - Number(retentionDays) * DAY_MS > at[w].startMs ? ["runs-removed"] : []),
					...(read.unread + residents.unread > 0 ? ["runs-unread"] : []),
					...(holdsKnown ? [] : ["holds-unknown"]),
					...(spends() !== false || [...residents.days].some((day) => Date.parse(`${day}T00:00:00.000Z`) >= at[w].startMs) ? ["residents"] : []),
				];
				windows[w] = {
					bucket: at[w].bucket, settledMicros: floors[w], runs: mine.filter((r) => has(r) && reservedInOf(r.dollars.reservedIn)[w] === at[w].bucket).length,
					heldMicros: parts.reduce((n, p) => n + (p.in[w] === at[w].bucket ? p.micros : 0), 0),
					uncounted: mine.filter((r) => !has(r)).length, short,
				};
			}
			// Another machine's runs in this folder (a shared logs folder, or this one under its old name): it has to answer too.
			const others = new Map();
			for (const r of read.records) if (r.host !== host && typeof r.host === "string" && WORKER_NAME.test(r.host)) others.set(r.host, Math.max(others.get(r.host) ?? 0, Date.parse(r.endedAt)));
			const plan = { valkey, windows, hosts: [...others].sort((a, b) => (a[0] < b[0] ? -1 : 1)).slice(0, COUNTED_HOSTS_MAX).map(([name, lastMs]) => ({ name, lastMs })), hostsMore: Math.max(0, others.size - COUNTED_HOSTS_MAX) };
			return { state: "planned", reason: "ready", digest: createHash("sha256").update(JSON.stringify({ op: "counted-dollars", host, plan })).digest("hex"), plan };
		},
	};
}
