/**
 * What each try of a job has taken from the deployment's dollar windows, on this machine's own disk while it takes it (issue
 * #1361, `DES-DOLLAR-RESERVE-AND-SETTLE`): one small file per try in `<PI_LOGS_DIR>/dollars/`, `{ v: 1, host, id, at, counted }`,
 * `at` its admission instant (the record's `startedAt`) and `counted` what the running entry says of it (`{ moving, parts }`).
 *
 * WHY A RUN'S RECORD IS NOT ENOUGH. A lost spend counter is raised to what every machine's runs put in it, and three tries put
 * money there that no record says: one whose worker died (its reservation stays in the counter for good), one that waited for a
 * person when that happened, and one that failed and was tried again, since a job's record is that of its last try. Each made the
 * sum too low with nothing saying so. The file is written BEFORE each step that moves money, saying so, and again after it with
 * what is then in the counter, so whatever a death leaves behind is either the amount or the word that it is not known.
 *
 * It is not a second account: `counted-dollars.mjs` alone reads it, beside the records. A file is never taken away when its run
 * ends, because the record of that run may still be written over; it goes once no month's counter it could be in lives any more.
 * It holds an id, times, amounts and window names. The write is a temporary file renamed over the name, in a folder of mode 0700
 * with files of 0600. A write that fails is logged and the job goes on, and nobody is told a sum without it: the worker keeps when
 * it failed (`unsaid`), a temporary file it left counts as one not read, and a file is taken away only where the write that failed
 * was the one that announces a step, since what the file said before is not true any more; where it was the one after, it says that
 * the amount is not known, which is so.
 */
import { createHash } from "node:crypto";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { MONTH_TTL_SECONDS } from "./budget.mjs";

export const TAKEN_DOLLARS_DIR = "dollars";
const NAME_RE = /^[0-9a-f]{32}\.json$/;
const LEFT_RE = /^[0-9a-f]{32}\.json(?:\.tmp)?$/;
const FILE_MAX_BYTES = 64 * 1024;
const PARTS_MAX = 512;
const count = (v) => Number.isSafeInteger(v) && v >= 0;
const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const codeOf = (error) => (typeof error?.code === "string" && /^[A-Z0-9_]{1,40}$/.test(error.code) ? error.code : "error");

/** `counted` as the running entry keeps it, checked: `{ moving, parts: [{ micros, in }] }`, or null for anything else. */
export function countedShape(counted) {
	if (!plain(counted) || typeof counted.moving !== "boolean" || !Array.isArray(counted.parts) || counted.parts.length > PARTS_MAX) return null;
	return counted.parts.every((p) => plain(p) && count(p.micros) && plain(p.in)) ? { moving: counted.moving, parts: counted.parts } : null;
}

function parseTaken(text) {
	let row;
	try { row = JSON.parse(text); } catch { return null; }
	return plain(row) && row.v === 1 && typeof row.host === "string" && typeof row.id === "string" && count(row.at) && countedShape(row.counted) !== null ? row : null;
}

/** `{ say({ id, at, counted }), unsaid(), reap({ stopped }) }`. None throws. `unsaid` is when each write failed that no later one made good. */
export function makeTakenDollars({ logsDir, host, fs = nodeFs, now = Date.now, log = () => {} }) {
	const dir = join(logsDir, TAKEN_DOLLARS_DIR);
	const failed = new Map();
	return {
		unsaid: () => [...failed.values()],
		/** Synchronous, so that the step it announces is sent after the file is there. True where it was written. */
		say({ id, at, counted }) {
			const path = join(dir, `${createHash("sha256").update(JSON.stringify([host, id, at])).digest("hex").slice(0, 32)}.json`);
			try {
				fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
				fs.writeFileSync(`${path}.tmp`, JSON.stringify({ v: 1, host, id, at, counted }), { mode: 0o600 });
				fs.renameSync(`${path}.tmp`, path);
				failed.delete(path);
				return true;
			} catch (error) {
				log("dollars_taken_unwritten", { cause: codeOf(error) });
				failed.set(path, now());
				if (counted?.moving !== false) try { fs.unlinkSync(path); } catch { /* none was there, or it stays, and `failed` has it */ }
				return false;
			}
		},
		async reap({ stopped = () => false } = {}) {
			let names;
			try { names = fs.readdirSync(dir); } catch (error) {
				if (error?.code !== "ENOENT") log("dollars_taken_reaper_skipped", { reason: codeOf(error) });
				return { removed: 0 };
			}
			const cutoff = now() - MONTH_TTL_SECONDS * 1000;
			for (const [path, ms] of failed) if (ms < cutoff) failed.delete(path);
			let removed = 0;
			for (const name of names.filter((n) => LEFT_RE.test(n))) {
				await new Promise((resolve) => setImmediate(resolve));
				if (stopped()) break;
				try {
					const st = fs.lstatSync(join(dir, name));
					if (st.isFile() && st.mtimeMs < cutoff) { fs.unlinkSync(join(dir, name)); removed++; }
				} catch (error) {
					log("dollars_taken_reaper_skipped", { reason: codeOf(error) });
				}
			}
			if (removed > 0) log("reaped_dollars_taken", { removed });
			return { removed };
		},
	};
}

/** Every try written since `sinceMs`, each with when (`writtenMs`), and when each file was written that may be one and was not read (Infinity where that is not known). A folder that is not there has none. */
export async function takenSince(logsDir, sinceMs, fsp) {
	const dir = join(logsDir, TAKEN_DOLLARS_DIR);
	const tries = [];
	const unread = [];
	let names;
	try { names = await fsp.readdir(dir); } catch (error) { return { tries, unread: error?.code === "ENOENT" ? [] : [Infinity] }; }
	for (const name of names) {
		if (typeof name !== "string" || !LEFT_RE.test(name)) continue;
		let writtenMs = Infinity;
		try {
			const path = join(dir, name);
			const st = await fsp.stat(path);
			if (!st.isFile() || st.mtimeMs < sinceMs) continue;
			writtenMs = st.mtimeMs;
			const row = !NAME_RE.test(name) || st.size > FILE_MAX_BYTES ? null : parseTaken(await fsp.readFile(path, "utf8"));
			if (row === null) unread.push(writtenMs);
			else tries.push({ ...row, writtenMs });
		} catch (error) {
			if (error?.code !== "ENOENT") unread.push(writtenMs);
		}
	}
	return { tries, unread };
}
