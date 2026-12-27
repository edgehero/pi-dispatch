/**
 * Whether a run ever ended on this deployment (issue #1651, `INT-RUNS-EVER`): `runs:ever`, one key with no expiry.
 *
 * Every other trace of a run goes: its files after `PI_LOG_RETENTION_DAYS`, the shared index with them, a week's record after a year. So a
 * deployment that did nothing for a month read as one that was never used, and its Home showed the first steps again. This key says
 * only that a run ended. Its value is an instant, for a person who looks; no reader uses it.
 *
 * WHO. Every worker, one without a declared name too (it keeps no run mirror), after a run's own record is on disk: `SET NX` for
 * each run, so a Valkey that was wiped gets it back with the next one. And at a worker's start, for a deployment older than this
 * key: where its run files, the shared index or its horizon, or a kept week say that a run was here (`seed`).
 *
 * A command that failed (a Valkey that started after the worker, for one) is asked again each minute until it answers, since the files
 * a start saw may be gone by the next one. Nothing here throws or holds up a job.
 */
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { RUNS_HORIZON, RUNS_INDEX } from "./run-mirror.mjs";
import { parseWeek } from "./week-record.mjs";
import { weekKey } from "./week-store.mjs";

export const RUNS_EVER = "runs:ever";
/** How long one command of these waits, as the run mirror's. */
export const RUNS_EVER_OP_MS = 2_000;
/** How often a command that failed is asked again. */
export const RUNS_EVER_RETRY_MS = 60_000;
/** How many files a start reads for a run's record before it leaves the question to Valkey: other files there are few. */
const FILES_LOOKED_AT = 50;

function bounded(promise, ms) {
	let timer;
	const late = new Promise((_, reject) => {
		timer = setTimeout(() => reject(new Error("runs ever timeout")), ms);
		timer.unref?.();
	});
	return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

/** Whether `logsDir` holds a run's record. Asked before the start's sweep of old files, which may take the last one. Never throws. */
export function holdsRunRecord(logsDir, { fs = nodeFs } = {}) {
	try {
		for (const name of fs.readdirSync(logsDir).filter((n) => n.endsWith(".json")).slice(0, FILES_LOOKED_AT)) {
			try {
				const record = JSON.parse(fs.readFileSync(join(logsDir, name), "utf8"));
				if (typeof record?.jobId === "string" && typeof record.outcome === "string") return true;
			} catch {}
		}
	} catch {}
	return false;
}

/** Whether a run ever ended here, from the key: true or false. Rejects where Valkey did not answer, which is neither. */
export async function readRunsEver(redis, { timeoutMs = RUNS_EVER_OP_MS, key = RUNS_EVER } = {}) {
	const value = await bounded(redis.get(key), timeoutMs);
	return typeof value === "string" && value !== "";
}

/**
 * The writer: `note(record)` after a run's record, `seed({ onDisk, projects })` once at a worker's start. Both resolve to whether the
 * key is known to stand. `start()` asks again what failed, every `retryMs`, and returns `{ close }`, which stops that.
 */
export function makeRunsEver({ redis, now = () => Date.now(), log = () => {}, timeoutMs = RUNS_EVER_OP_MS, retryMs = RUNS_EVER_RETRY_MS, key = RUNS_EVER } = {}) {
	let warned = false;
	// What a failed command left to do: a run to note, or a start's look. A run is the surer sign, so no look replaces it.
	let left = null;
	async function attempt(work, { look = false } = {}) {
		if (!redis) return false;
		try {
			const stands = await work();
			warned = false;
			if (stands || left === work) left = null;
			return stands;
		} catch (error) {
			// Once per outage, as the run mirror's.
			if (!warned) log("runs_ever_unwritten", { reason: error?.message });
			warned = true;
			if (!look || left === null) left = work;
			return false;
		}
	}
	const mark = async (at) => {
		await bounded(redis.set(key, new Date(Number.isFinite(at) ? at : now()).toISOString(), "NX"), timeoutMs);
		return true;
	};
	async function ranBefore({ onDisk, projects }) {
		if (onDisk) return true;
		if ((await bounded(redis.exists(RUNS_INDEX, RUNS_HORIZON), timeoutMs)) > 0) return true;
		for (const id of projects) {
			const weeks = await bounded(redis.hvals(weekKey(id)), timeoutMs);
			if (weeks.some((text) => (parseWeek(text)?.runs ?? 0) > 0)) return true;
		}
		return false;
	}
	return {
		note: (record) => attempt(() => mark(Date.parse(record?.endedAt ?? record?.startedAt ?? ""))),
		seed: ({ onDisk = false, projects = [] } = {}) => attempt(async () => (await readRunsEver(redis, { timeoutMs, key })) || ((await ranBefore({ onDisk, projects })) && mark(null)), { look: true }),
		start() {
			const timer = setInterval(() => { if (left !== null) void attempt(left, { look: true }); }, retryMs);
			timer.unref?.();
			return { close: async () => clearInterval(timer) };
		},
	};
}
