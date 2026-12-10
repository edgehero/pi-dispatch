/**
 * Named locks (issue #1394, `REQ-NAMED-LOCKS`, `INT-NAMED-LOCK-KEYS`): a trigger names a lock in `run.locks`, and every job
 * of every trigger that names the same lock runs one at a time, whichever repository, item or host it is for.
 *
 * A LEAF beside `fleet-lease.mjs` (it imports only that leaf), so the console reads the same names and keys the worker
 * writes (`@edgehero/pi-dispatch/named-locks`) without pulling the worker's dependencies into its bundle.
 *
 * This part is the names: what a lock may be called, how many a trigger may name, the list a job carries, and the keys a
 * lock lives under. The store (who holds a lock, who waits, and in which order) follows below.
 */
import { hash16 } from "./fleet-lease.mjs";

/** A lock's name: 1 to 32 of a to z, 0 to 9 and hyphen (the owner's answer to Q1). */
export const LOCK_NAME_RE = /^[a-z0-9-]{1,32}$/;

/** The most locks one trigger may name, and one job carry. */
export const LOCKS_MAX = 4;

/**
 * The scope prefix a lock's claim is hashed under, `lock:<name>`. Reserved in `scoped-limits.json` (a `lock:` row is
 * refused there), so no limits row can hash onto a lock's claim key.
 */
export const LOCK_SCOPE_PREFIX = "lock:";

/** Whether `value` is a lock list a job may carry: a non-empty array of at most `LOCKS_MAX` distinct valid names. */
export function isLockList(value) {
	return Array.isArray(value) && value.length > 0 && value.length <= LOCKS_MAX && value.every((name) => typeof name === "string" && LOCK_NAME_RE.test(name)) && new Set(value).size === value.length;
}

/** The union of lock lists, deduplicated and sorted: the order every job takes its locks in, so two jobs never each hold one the other waits for. */
export function lockUnion(...lists) {
	return [...new Set(lists.flatMap((list) => (Array.isArray(list) ? list : [])))].sort();
}

/** The hash a lock's keys are built from: `hash16("lock:<name>")`, the scope hash rule every slot key follows. */
export const lockHash = (name) => hash16(`${LOCK_SCOPE_PREFIX}${name}`);
