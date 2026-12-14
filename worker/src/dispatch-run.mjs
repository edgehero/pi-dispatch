/**
 * What bounds a run that a page or a model starts in a folder (`DES-AI-TRIGGER-FLOW-GATE`, `DES-ADMIN-VIA-PI-EXTENSION`): the folders it
 * may run in, and how many an hour. One module for the console's `run-enqueue`, the `dispatch_run` tool, Fire now and the
 * worker that takes a folder's task (folder-task-taker.mjs), so they count on one hour and read one list of roots.
 */
import { realpathSync } from "node:fs";
import { sep } from "node:path";

// ~2h so a rolling-hour bucket outlives its hour and is reclaimed shortly after (mirrors budget's TTL idiom).
export const DISPATCH_RUN_TTL_SECONDS = 2 * 60 * 60;

/**
 * One paid start counted against its hour (issue #961): KEYS[1] the hour's key, ARGV[1] its lifetime in seconds. The
 * count and the expiry in one step: as two commands, an EXPIRE whose answer was lost left the hour's key with no end,
 * and the allowance closed for good. A key found without an expiry is given one. Returns the count.
 */
export const DISPATCH_RUN_COUNT_SCRIPT = `local n = redis.call('INCR', KEYS[1])
if n == 1 or redis.call('TTL', KEYS[1]) < 0 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return n`;

/** Rolling-hour bucket key for the dispatch_run rate limit: `dispatch-run:YYYY-MM-DD-HH` (UTC). */
export function dispatchRunHourKey(nowMs) {
	return `dispatch-run:${new Date(nowMs).toISOString().slice(0, 13).replace("T", "-")}`;
}

/**
 * Fail-closed folder allowlist: resolve the target's realpath and each root's realpath, and admit only when the target IS
 * a root or is nested under one. Realpath defeats a symlink pointing out of a root; the `+ sep` containment defeats a
 * sibling-prefix match (`/a/rootX` vs `/a/root`). Empty roots or any realpath error refuses
 * (DES-ADMIN-VIA-PI-EXTENSION control 1).
 */
export function folderUnderRoots(folder, roots) {
	if (!Array.isArray(roots) || roots.length === 0) return false;
	let realTarget;
	try {
		realTarget = realpathSync(folder);
	} catch {
		return false;
	}
	for (const root of roots) {
		let realRoot;
		try {
			realRoot = realpathSync(root);
		} catch {
			continue; // an unresolvable root cannot admit anything; try the next
		}
		if (realTarget === realRoot || realTarget.startsWith(realRoot + sep)) return true;
	}
	return false;
}
