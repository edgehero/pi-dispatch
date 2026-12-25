/**
 * The run records a size suggestion reads (issue #596, phase 3, DES-SIZE-SUGGESTIONS), read ONCE per doctor run, panel
 * view or insights render and handed to `suggestSize` for every project. Doctor and the admin share this reader, so the
 * bounds below hold on every surface:
 *
 *   - an MTIME PREFILTER: a file the worker last wrote before the window (plus a day for skew) is not opened. A
 *     keep-forever logs directory (`PI_LOG_RETENTION_DAYS=0`) is otherwise read whole on every render;
 *   - a SIZE CAP per file (`SIZING_RECORD_MAX_BYTES`, 256 KiB): a larger file is skipped and COUNTED, never parsed. A
 *     run record is a few KiB; the cap keeps a hand-placed or corrupted giant from costing a render its memory, and
 *     the count says it happened rather than leaving a silent hole;
 *   - only a record that carries measurements (an object `resources` and a `size`) is kept, and of those the NEWEST
 *     `SUGGEST_WINDOW_RUNS` per project (by `endedAt`), since no suggestion reads more. The filter runs BEFORE the
 *     cut: a run refused before its container started (a budget or policy refusal) writes a record with neither, and
 *     cut first, fifty such refusals would crowd every measured run out of the window;
 *   - the same for each flow of a project, and apart from it (issue #1610): a flow has a suggestion of its own, and a
 *     trigger's size takes its runs out of the project's. So the newest `SUGGEST_WINDOW_RUNS` that count for the project and
 *     the newest `SUGGEST_WINDOW_RUNS` of each of its `SIZING_FLOWS_MAX` most recently run flows are kept, and one busy flow
 *     crowds out neither the others nor the project;
 *   - a record from a NEWER pi-dispatch (issue #761, run-history.mjs `recordReadable`) is skipped and COUNTED
 *     (`newerSkipped`): a suggestion reads `resources` and `size`, which that release may have given another meaning,
 *     and a misread measurement would size a project wrong. Only one of a project and the window is counted.
 *
 * Never throws: an absent directory holds no records; another unreadable one is `unreachable` (doctor reads that as
 * none, the panel says it).
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { recordReadable } from "./run-history.mjs";
import { SUGGEST_WINDOW_DAYS, SUGGEST_WINDOW_RUNS } from "./size-suggest.mjs";

/** The largest run record a size suggestion parses: 256 KiB. A larger one is skipped and counted. */
export const SIZING_RECORD_MAX_BYTES = 256 * 1024;
/** How far back a file's mtime may lie and still be opened: the window plus a day of skew. */
export const SIZING_MTIME_DAYS = SUGGEST_WINDOW_DAYS + 1;
/** The most flows of one project whose runs are kept apart: 64, the ones that ran last. */
export const SIZING_FLOWS_MAX = 64;

const DAY_MS = 24 * 60 * 60 * 1000;
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/**
 * `{ records, skipped, unreachable }`: the parsed records (at most SUGGEST_WINDOW_RUNS per project and per flow of it, as
 * above, newest first by `endedAt`; a record with no string `project`, no readable `endedAt`, no object `resources` or no `size` is dropped,
 * since no suggestion could read it), how many files were skipped for their size, and null or a reason when the
 * directory itself could not be listed; plus `newerSkipped`, how many records of a project and the window from a newer
 * pi-dispatch were left out, only when there were any.
 * `fs` is `{ readdirSync, statSync, readFileSync }`.
 */
export function readSizingRecords(logsDir, { nowMs, fs = { readdirSync, readFileSync, statSync } } = {}) {
	const since = nowMs - SIZING_MTIME_DAYS * DAY_MS;
	let names;
	try {
		names = fs.readdirSync(logsDir);
	} catch (err) {
		return { records: [], skipped: 0, unreachable: err?.code === "ENOENT" ? null : `logs dir unreadable (${err?.code ?? "read-error"})` };
	}
	const byProject = new Map();
	let skipped = 0;
	let newerSkipped = 0;
	for (const name of names) {
		if (typeof name !== "string" || !name.endsWith(".json")) continue;
		try {
			const path = join(logsDir, name);
			const st = fs.statSync(path);
			if (!st.isFile() || st.mtimeMs < since) continue;
			if (st.size > SIZING_RECORD_MAX_BYTES) {
				skipped++;
				continue;
			}
			const buf = fs.readFileSync(path);
			if (buf.length > SIZING_RECORD_MAX_BYTES) {
				skipped++; // it grew between the stat and the read
				continue;
			}
			const record = JSON.parse(buf.toString("utf8"));
			const at = typeof record?.endedAt === "string" ? Date.parse(record.endedAt) : NaN;
			if (typeof record?.project !== "string" || !Number.isFinite(at)) continue;
			// `project` and `endedAt` are in the stable core, `resources` and `size` are not: a newer record is counted on the
			// core alone, before its measurements are looked at.
			if (!recordReadable(record)) {
				newerSkipped++;
				continue;
			}
			if (!isObject(record.resources) || !isObject(record.size)) continue; // no measurements: never counts toward the 50
			if (!byProject.has(record.project)) byProject.set(record.project, []);
			byProject.get(record.project).push({ at, record });
		} catch {
			// unparseable, or reaped between the listing and the read
		}
	}
	const records = [];
	for (const list of byProject.values()) {
		list.sort((a, b) => b.at - a.at);
		let own = 0;
		const flows = new Map();
		for (const { record } of list) {
			const forProject = record.size.source !== "trigger" && own < SUGGEST_WINDOW_RUNS;
			if (forProject) own++;
			const flow = typeof record.flow === "string" ? record.flow : null;
			const seen = flows.get(flow) ?? 0;
			const forFlow = flow !== null && seen < SUGGEST_WINDOW_RUNS && (seen > 0 || flows.size < SIZING_FLOWS_MAX);
			if (forFlow) flows.set(flow, seen + 1);
			if (forProject || forFlow) records.push(record);
		}
	}
	return { records, skipped, unreachable: null, ...(newerSkipped > 0 ? { newerSkipped } : {}) };
}
