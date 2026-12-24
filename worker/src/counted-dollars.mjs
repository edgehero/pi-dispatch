/**
 * What this machine's own runs put into the deployment's dollar windows (issue #1361, `INT-HOST-REQUESTS`): the answer each
 * machine gives before a lost spend counter is raised again. A counter lives in Valkey alone (docs/costs.md, "When a counter
 * resets"), and after a flush the only account of the money is each machine's own run files, which only its worker reads.
 *
 * READ-ONLY, and per window: `settledMicros` is `dollarWindowFloors`' sum over this machine's records, `heldMicros` what the
 * jobs it runs now reserved in that window (a job that settles later takes its reserve off the counter, so it has to be in
 * it), and `short` the closed words for what could not be read. A window with a word in `short` is not raised by anybody: a
 * machine never answers a sum it knows to be short. What a sum leaves out by design is counted beside it (`uncounted`): runs of
 * the window with money whose record does not say that this Valkey's counter had them.
 */
import { createHash } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { DEPLOYMENT_WINDOWS, deploymentWindowsAt, dollarWindowFloors, reservedInOf } from "./dollar-budget.mjs";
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

/**
 * The operation, `{ plan }`: `makeHostOperations` gives it a request. `running` lists the jobs this worker runs
 * (`runningJobs.list()`), `valkey` is the tag its records carry, `retentionDays` how long its files are kept (0: for ever).
 */
export function makeCountedDollars({ host, logsDir, valkey, retentionDays, running, now = Date.now, fsp = { readdir, readFile, stat } }) {
	return {
		async plan() {
			const refused = (reason) => ({ state: "refused", reason });
			if (typeof valkey !== "string") return refused("unavailable");
			// The jobs before the files: one that ends in between is in both, so its money is counted once too much, never not at all.
			const holds = (running() ?? []).map((job) => ({ micros: job?.holdMicros, at: job?.holdAt }));
			const nowMs = Number(now());
			const at = deploymentWindowsAt(nowMs);
			const buckets = Object.fromEntries(DEPLOYMENT_WINDOWS.map((w) => [w, at[w].bucket]));
			let read;
			try { read = await recordsSince(logsDir, Math.min(...DEPLOYMENT_WINDOWS.map((w) => at[w].startMs)), fsp); } catch { return refused("logs-unreadable"); }
			const floors = dollarWindowFloors(read.records, { host, valkey, buckets });
			const holdsKnown = holds.every((h) => count(h.micros) && count(h.at));
			const windows = {};
			for (const w of DEPLOYMENT_WINDOWS) {
				const mine = read.records.filter((r) => r.host === host && Date.parse(r.endedAt) >= at[w].startMs && count(r.dollars?.settledMicros) && r.dollars.settledMicros > 0);
				const has = (r) => { const said = reservedInOf(r.dollars.reservedIn); return said !== null && said.valkey === valkey && said[w] !== undefined; };
				const short = [
					// A file is removed once it is older than this, so what is left may begin after the window did.
					...(Number(retentionDays) > 0 && nowMs - Number(retentionDays) * DAY_MS > at[w].startMs ? ["runs-removed"] : []),
					...(read.unread > 0 ? ["runs-unread"] : []),
					...(holdsKnown ? [] : ["holds-unknown"]),
				];
				windows[w] = {
					bucket: at[w].bucket, settledMicros: floors[w], runs: mine.filter((r) => has(r) && reservedInOf(r.dollars.reservedIn)[w] === at[w].bucket).length,
					heldMicros: holds.reduce((n, h) => n + (count(h.micros) && count(h.at) && deploymentWindowsAt(h.at)[w].bucket === at[w].bucket ? h.micros : 0), 0),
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
