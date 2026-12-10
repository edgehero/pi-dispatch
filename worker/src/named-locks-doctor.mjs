// Issue #1394: what `pi-dispatch doctor` says about named locks (REQ-NAMED-LOCKS), from plain facts: the locks the triggers
// file names and the triggers naming each, what Valkey holds for each (`INT-NAMED-LOCK-KEYS`: the claim, its time left, the
// line's length), and which hosts publish a live row. doctor.mjs reads those and pushes what this returns. Pure apart from
// the read it is handed.

import { holderOf, lockClaimKey, lockQueueKey } from "./named-locks.mjs";

/**
 * Each lock's state as Valkey holds it, `{ [name]: { holder, pttl, waiting } }` (`holder` the claim's raw value or null,
 * `pttl` its milliseconds left or null, `waiting` the line's length), through `client`, each command bounded by `bound`.
 */
export async function readNamedLocks(client, names, { bound = (p) => p } = {}) {
	const out = {};
	for (const name of names) {
		const [holder, pttl, waiting] = await Promise.all([bound(client.get(lockClaimKey(name))), bound(client.pttl(lockClaimKey(name))), bound(client.zcard(lockQueueKey(name)))]);
		out[name] = { holder: typeof holder === "string" ? holder : null, pttl: Number.isSafeInteger(Number(pttl)) && Number(pttl) >= 0 ? Number(pttl) : null, waiting: Number.isSafeInteger(Number(waiting)) ? Number(waiting) : 0 };
	}
	return out;
}

const minutes = (ms) => Math.max(1, Math.round(ms / 60_000));
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * The lines for every lock the file names (`locks`: `[{ name, label }]`, one per trigger naming it), or none when it names
 * none, so a deployment without a lock prints what it always did:
 *   - one line per lock: free, or held by a job on a host with its claim's time left, how many wait, and the triggers;
 *   - a WARNING for a claim whose host publishes no live row (where any host publishes one: a single host publishes
 *     none, and is not judged), which lapses with its time left or clears when that host's worker starts again; and for
 *     a claim whose value no worker writes;
 *   - a WARNING when Valkey could not be read: a job that names a lock waits until it can be.
 * `read(names)` answers `readNamedLocks`'s shape, or throws, or null. `liveHosts` are the names of the hosts with a live
 * row; `selfName` this host's own name, whose own claims are its own worker's.
 */
export async function namedLockChecks({ locks, read, liveHosts = [], selfName = null }) {
	const names = [...new Set((locks ?? []).map((l) => l.name))].sort();
	if (names.length === 0) return [];
	let got = null;
	try {
		got = await read(names);
	} catch {
		got = null;
	}
	if (got === null || typeof got !== "object") {
		return [{ ok: false, warn: true, label: `the named locks (${names.join(", ")}) could not be read from Valkey: a job that names one waits until Valkey answers`, fix: "make Valkey reachable from the workers (the Valkey lines above say why it is not)" }];
	}
	const judgesHosts = liveHosts.length > 0;
	const checks = [];
	for (const name of names) {
		const named = locks.filter((l) => l.name === name).map((l) => l.label);
		const row = got[name] ?? { holder: null, pttl: null, waiting: 0 };
		const waiting = row.waiting > 0 ? `, ${plural(row.waiting, "job")} waiting` : "";
		const by = `; named by ${named.join(", ")}`;
		if (row.holder === null) {
			checks.push({ ok: true, label: `lock ${name}: free${waiting}${by}` });
			continue;
		}
		const holder = holderOf(row.holder);
		if (holder === null) {
			checks.push({ ok: false, warn: true, label: `lock ${name}: its claim holds a value no worker writes, so no job can take it${row.pttl !== null ? ` for ${plural(minutes(row.pttl), "minute")}` : ""}${waiting}${by}`, fix: `delete the key ${lockClaimKey(name)} once you know no job of this lock runs` });
			continue;
		}
		const left = row.pttl !== null ? `, ${plural(minutes(row.pttl), "minute")} left on its claim` : "";
		if (judgesHosts && holder.host !== selfName && !liveHosts.includes(holder.host)) {
			checks.push({ ok: false, warn: true, label: `lock ${name}: held by ${holder.jobId} on ${holder.host}, which publishes no live row${left}${waiting}${by}`, fix: `start the worker on ${holder.host}: once its reaper has run it gives the lock back; else the claim lapses on its own. Deleting it by hand lets a job start beside a container that may still run` });
			continue;
		}
		checks.push({ ok: true, label: `lock ${name}: held by ${holder.jobId} on ${holder.host}${left} (renewed while it runs)${waiting}${by}` });
	}
	return checks;
}
