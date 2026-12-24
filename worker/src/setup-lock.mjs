/** One filesystem lock for every setup mutation of a deployment, including private viewer writes. */
import * as nodeFs from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { dirname, join } from "node:path";

/** Canonical, account-owned directory incarnation bound to a setup grant. */
export function setupDeploymentIdentity(deployment, { fs = nodeFs, uid = process.geteuid?.() } = {}) {
	try {
		const dir = fs.realpathSync(deployment);
		const st = fs.statSync(dir);
		if (!st.isDirectory() || st.uid !== uid || (st.mode & 0o022)) return null;
		for (let parent = dirname(dir); ; parent = dirname(parent)) {
			const ancestor = fs.statSync(parent);
			if (!ancestor.isDirectory() || (ancestor.uid !== uid && ancestor.uid !== 0) || ((ancestor.mode & 0o022) && !(ancestor.mode & 0o1000))) return null;
			if (parent === dirname(parent)) break;
		}
		return { path: dir, uid: st.uid, dev: st.dev, ino: st.ino };
	} catch { return null; }
}

export const SETUP_LOCK_FILE = ".pi-dispatch-setup.lock";

/**
 * Who took a lock (issue #1361): the last 8 of its 32 hex say `by`, over the 24 random ones before them. So the next one of the same
 * kind on this machine knows a lock that one of its own was ended with, also where no record names it, and frees that one alone.
 */
export const SETUP_LOCK_BY = Object.freeze(["worker", "setup", "console"]);
const markOf = (by, first) => createHash("sha256").update(`pi-dispatch-setup-lock:${by}:${first}`).digest("hex").slice(0, 8);
const takenBy = (text, by) => SETUP_LOCK_BY.includes(by) && text.slice(-8) === markOf(by, text.slice(-32, -8));

export function acquireSetupLock(deployment, { fs = nodeFs, uid = process.geteuid?.(), random = randomBytes, pid = process.pid, by = null, alive = pidLive } = {}) {
	const identity = setupDeploymentIdentity(deployment, { fs, uid });
	if (!identity) return { refusal: "unsafe-deployment" };
	const path = join(identity.path, SETUP_LOCK_FILE);
	const word = random(16).toString("hex");
	const text = `${pid}:${by === null ? word : `${word.slice(0, 24)}${markOf(by, word.slice(0, 24))}`}`;
	const take = () => { try { fs.writeFileSync(path, text, { flag: "wx", mode: 0o600 }); return true; } catch { return false; } };
	if (!take() && !(freeOwnSetupLock(deployment, by, { fs, uid, alive, self: null, pid }) && take())) return { refusal: "setup-busy" };
	// A dead process does not prove the file still belongs to that process: two reap callers
	// could unlink a new winner's lock. Leave crash recovery to a host operator instead, but for the one holder a record
	// names (issue #1322: a backup or restore run's own pid, `removeSetupLockIfHolds`; issue #1361: a machine's journal, which
	// has this very `text`, `removeDeadSetupLock`) or its own mark says (`freeOwnSetupLock`).
	return { text, release() { unlinkIfHolds(path, text, { fs, uid }); } };
}

/** Unlink `path` only where it is still exactly `text`, this account's and closed: never a link, never another's lock. */
function unlinkIfHolds(path, text, { fs, uid }) {
	let fd;
	try {
		fd = fs.openSync(path, nodeFs.constants.O_RDONLY | nodeFs.constants.O_NOFOLLOW | nodeFs.constants.O_NONBLOCK);
		const opened = fs.fstatSync(fd);
		if (!opened.isFile() || opened.uid !== uid || (opened.mode & 0o077) || fs.readFileSync(fd, "utf8") !== text) return false;
		const current = fs.lstatSync(path);
		if (!current.isSymbolicLink() && current.ino === opened.ino && current.dev === opened.dev) {
			fs.unlinkSync(path);
			return true;
		}
		return false;
	} catch { return false; /* A removed/replaced lock is not ours to release. */ }
	finally { if (fd !== undefined) fs.closeSync(fd); }
}

/**
 * Issue #1322 (the PR 11 lab): who holds the deployment's setup lock, `{ pid, text }` as its file says it (read through
 * `O_NOFOLLOW`, this account's and closed, `<pid>:<32 hex>`), or null where there is none or it does not read so.
 */
export function setupLockHolder(deployment, { fs = nodeFs, uid = process.geteuid?.() } = {}) {
	const identity = setupDeploymentIdentity(deployment, { fs, uid });
	if (!identity) return null;
	let fd;
	try {
		fd = fs.openSync(join(identity.path, SETUP_LOCK_FILE), nodeFs.constants.O_RDONLY | nodeFs.constants.O_NOFOLLOW | nodeFs.constants.O_NONBLOCK);
		const st = fs.fstatSync(fd);
		if (!st.isFile() || st.uid !== uid || (st.mode & 0o077) || st.size > 128) return null;
		const text = fs.readFileSync(fd, "utf8");
		const m = /^([1-9][0-9]{0,9}):[a-f0-9]{32}$/.exec(text);
		return m && Number.isSafeInteger(Number(m[1])) ? { pid: Number(m[1]), text } : null;
	} catch { return null; }
	finally { if (fd !== undefined) fs.closeSync(fd); }
}

/** Remove the deployment's setup lock only where it is still exactly `text`, as its holder's own release would. */
export function removeSetupLockIfHolds(deployment, text, { fs = nodeFs, uid = process.geteuid?.() } = {}) {
	const identity = setupDeploymentIdentity(deployment, { fs, uid });
	return identity ? unlinkIfHolds(join(identity.path, SETUP_LOCK_FILE), text, { fs, uid }) : false;
}

/** What a lock's file holds, and so what a record may name. */
export const isSetupLockText = (v) => typeof v === "string" && /^[1-9][0-9]{0,9}:[a-f0-9]{32}$/.test(v);

/** Whether a process of this pid runs (signal 0; refused for permission is a live one). */
const pidLive = (pid) => {
	try { process.kill(pid, 0); return true; } catch (error) { return error?.code === "EPERM"; }
};

/**
 * `acquireSetupLock` for a host request (issue #1322, the PR 11 lab): where the lock is held by a process that is gone,
 * the refusal says so (`setup-lock-stale`) rather than blame a setup step that is running, so the console names the file
 * to remove. It still never removes it: only a backup run's own record may (`host-backup.mjs`).
 */
export function acquireSetupLockNamingStale(deployment, { alive = pidLive, ...opts } = {}) {
	const held = acquireSetupLock(deployment, opts);
	if (held?.refusal !== "setup-busy") return held;
	const holder = setupLockHolder(deployment, opts);
	return holder && !alive(holder.pid) ? { refusal: "setup-lock-stale" } : held;
}

/**
 * Remove the lock a record names by its whole text, where the process that took it is gone (issue #1361: a worker that was ended
 * in the middle of a rename or a retirement). True where it went. This process's own pid is a dead holder's too: a pid comes again.
 */
export function removeDeadSetupLock(deployment, text, { alive = pidLive, self = process.pid, pid = process.pid, ...opts } = {}) {
	const holder = isSetupLockText(text) ? setupLockHolder(deployment, opts) : null;
	if (holder?.text !== text || (holder.pid !== self && alive(holder.pid))) return false;
	return aloneWith(deployment, { alive, pid, ...opts }, () => removeSetupLockIfHolds(deployment, text, opts));
}

/**
 * One process at a time removes a dead lock: `unlinkIfHolds` looks and then unlinks, so of two that found the same dead one the later
 * could take away the lock the earlier has taken since. Who is refused here takes no lock, and asks again. A process that was ended
 * in this very moment left its file, which goes with its pid.
 */
function aloneWith(deployment, { fs = nodeFs, uid = process.geteuid?.(), alive, pid }, act) {
	const path = join(deployment, `${SETUP_LOCK_FILE}.free`);
	const mine = `${pid}:${randomBytes(16).toString("hex")}`;
	const take = () => { try { fs.writeFileSync(path, mine, { flag: "wx", mode: 0o600 }); return true; } catch { return false; } };
	if (!take()) {
		let left;
		try { left = fs.readFileSync(path, "utf8"); } catch { return false; }
		const by = isSetupLockText(left) ? Number(left.split(":")[0]) : null;
		// No line of this waits, so one of this very pid is a dead process's too.
		if (by === null || (by !== pid && alive(by)) || !unlinkIfHolds(path, left, { fs, uid }) || !take()) return false;
	}
	try { return act(); } finally { unlinkIfHolds(path, mine, { fs, uid }); }
}

/** Free the deployment of a lock that one of the caller's own kind took and was ended with. True where one went. */
export function freeOwnSetupLock(deployment, by, opts = {}) {
	const holder = by === null ? null : setupLockHolder(deployment, opts);
	return holder !== null && takenBy(holder.text, by) && removeDeadSetupLock(deployment, holder.text, opts);
}
