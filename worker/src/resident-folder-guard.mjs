/**
 * A resident's folder is no job's (issue #1136, `REQ-SCOPED-LIMITS`, `resident-folder`): a local job whose folder is,
 * contains or lies inside a resident's `folder` or one of its exchange directories is refused before anything is spent.
 * Residents never take the one-job-per-folder mutex; this refusal is what keeps their folders disjoint from every job's,
 * so a job never edits the state a resident keeps, and a resident never reads a job's half-written tree as its own.
 *
 * Judged twice, as the kept-sandbox boundary is (`sandbox-workspace-guard.mjs`): at pickup on the folder the job names,
 * before any slot (`index.mjs`), and again at prepare on the folder as resolved (`prepare-local.mjs`), so a link swapped
 * in between cannot carry a job into a resident's folder. Both through `directoriesOverlap` (`residents.mjs`): real paths
 * and their descendants, and directory identity for a case alias or a firmlink, both ways.
 *
 * WHICH residents: every entry of the block, on any worker. A path on this host that names another host's resident's
 * folder may be a shared mount, and refusing such a job costs one refusal a person can see, where running it could
 * write into a running resident's state.
 */

import * as nodeFs from "node:fs";
import { directoriesOverlap, residentDirectories } from "./residents.mjs";
import { parseTriggersDocument } from "./triggers.mjs";

/** The run record reason, in the reason catalog (`reason-catalog.mjs`) and `docs/reasons.md`. */
export const RESIDENT_FOLDER = "resident-folder";

/**
 * Whether a local job's folder overlaps a resident's directory: `{ outcome: "policy", reason: "resident-folder" }`, null
 * when it does not (or the job is not local), or `{ unavailable: true }` when a path could not be read or the residents
 * are not known (`directories` null), which the caller retries as infrastructure, never runs. `directories` is
 * `residentDirectories` of the current block; `resolvedFolder` the folder as prepare resolved it.
 */
export function checkResidentFolders(job, { directories, fs = nodeFs, resolvedFolder = null } = {}) {
	if (job?.kind !== "local" || typeof job.folder !== "string" || job.folder === "") return null;
	if (directories === null || directories === undefined) return { unavailable: true };
	const folder = resolvedFolder ?? job.folder;
	try {
		for (const dir of directories) if (directoriesOverlap(folder, dir, { fs })) return { outcome: "policy", reason: RESIDENT_FOLDER };
	} catch {
		return { unavailable: true };
	}
	return null;
}

/**
 * `() => string[] | null`: every folder and exchange directory of the `residents` block in the worker's own triggers
 * file, read per job and cached by mtime and size (`makeFindSecretBundle`'s rule). A file that is missing holds none.
 * A file that cannot be read or does not validate NOW is answered from the last version that did, said once per failure
 * reason (`resident_folders_last_good`); a process that never had a good read answers null, which refuses nothing and
 * runs nothing (`checkResidentFolders` retries the job). A file a newer release wrote is a failure like that: the worker
 * holds such jobs anyway (`newer_release_hold`).
 */
export function makeResidentDirectories({ triggersPath, fs = nodeFs, log = () => {} }) {
	let cache = null;
	let lastGood = null;
	let failing = null;
	const fail = (why) => {
		cache = null;
		if (failing !== why) {
			failing = why;
			log("resident_folders_last_good", { why, kept: lastGood !== null });
		}
		return lastGood;
	};
	const good = (dirs, st) => {
		lastGood = dirs;
		failing = null;
		cache = st ? { mtimeMs: st.mtimeMs, size: st.size } : null;
		return dirs;
	};
	return function residentDirectoriesNow() {
		if (typeof triggersPath !== "string" || triggersPath === "") return good([], null);
		let st;
		try {
			st = fs.statSync(triggersPath);
		} catch (error) {
			if (error?.code === "ENOENT") return good([], null);
			return fail(typeof error?.code === "string" ? error.code : "read-error");
		}
		if (cache && lastGood && cache.mtimeMs === st.mtimeMs && cache.size === st.size) return lastGood;
		let text;
		try {
			text = fs.readFileSync(triggersPath, "utf8");
		} catch (error) {
			if (error?.code === "ENOENT") return good([], null);
			return fail(typeof error?.code === "string" ? error.code : "read-error");
		}
		try {
			return good(residentDirectories(parseTriggersDocument(text, triggersPath).residents), st);
		} catch (error) {
			return fail(error?.newer === true ? "newer" : "invalid");
		}
	};
}
