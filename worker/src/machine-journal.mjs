/**
 * A rename or a retirement that is under way on this machine (issue #1361, DES-MACHINE-LEAVES-NOTHING-UNREAD), in one file
 * beside the deployment's `.env`. It is written before the first step and removed after the last, so whoever finds it, the
 * worker at its next start or `pi-dispatch machine finish`, knows what is left to do. Every step may run twice.
 *
 * `lock` is the setup lock the writer held (setup-lock.mjs). A writer that was ended there left it behind, and whoever goes on
 * removes that very one, or the deployment would take no setup step again.
 *
 * Of a rename, `on` says that it only goes forward: written before the first thing goes by the new name, a job or this worker
 * itself. `waits` is what its worker waits for since, so doctor can say it.
 *
 * Private, written whole, on the disk and then renamed into place. One that does not read is said and stops both, never guessed at: a person
 * looks at it. How a retirement went is `host:retired:<name>`, since the machine that did it is gone. One that is done, and where a machine
 * went by a rename, is kept until a machine takes the name (`nameInUseAgain`): a file may name that machine at any time later, and a job
 * whose login it kept would wait for it for ever (`nameNowOf`). One that was called off or is under way is kept 30 days.
 */
import { randomBytes } from "node:crypto";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { RENAME_WAITS, RETIRE_JOBS, RETIRE_OFF, RETIRE_STEPS, RETIRE_STEP_STATES, machineName } from "./machine-contract.mjs";
import { freeOwnSetupLock, isSetupLockText, removeDeadSetupLock } from "./setup-lock.mjs";

export const MACHINE_JOURNAL_FILE = ".pi-dispatch-machine.json";
export const RETIRED_TTL_S = 30 * 86_400;
export const hostRetiredKey = (host) => `host:retired:${host}`;
/** Where the machines that had this name went, for the page of the name and for the names before it. */
export const hostRenamedKey = (host) => `host:renamed:${host}`;

const object = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const time = (v) => Number.isSafeInteger(v) && v >= 0;
const byName = (v) => typeof v === "string" && /^[a-z0-9][a-z0-9._-]{0,31}$/.test(v);

/** A journal through its closed shape, or null. */
export function journalOf(v) {
	if (!object(v) || v.v !== 1 || !time(v.at) || !byName(v.by) || (v.lock !== undefined && !isSetupLockText(v.lock))) return null;
	const lock = v.lock === undefined ? {} : { lock: v.lock };
	if (v.op === "rename") return machineName(v.from) && machineName(v.to) && v.from !== v.to && typeof v.tried === "boolean" && (v.token === undefined || /^[a-f0-9]{32}$/.test(v.token)) && (v.on === undefined || v.on === true) && (v.waits === undefined || (v.on === true && RENAME_WAITS.includes(v.waits))) ? { v: 1, op: "rename", from: v.from, to: v.to, at: v.at, by: v.by, tried: v.tried, ...(v.token === undefined ? {} : { token: v.token }), ...(v.on === true ? { on: true } : {}), ...(v.waits === undefined ? {} : { waits: v.waits }), ...lock } : null;
	// `drained`: the worker's own jobs are over, so the rest may stop it. `paused`: a person had paused the machine before.
	const flags = ["drained", "paused"].filter((k) => v[k] !== undefined);
	if (v.op === "retire") return machineName(v.host) && RETIRE_JOBS.includes(v.jobs) && time(v.until) && flags.every((k) => typeof v[k] === "boolean") ? { v: 1, op: "retire", host: v.host, jobs: v.jobs, until: v.until, at: v.at, by: v.by, ...Object.fromEntries(flags.map((k) => [k, v[k]])), ...lock } : null;
	return null;
}

/** `{ journal }` (null where there is none) or `{ unread: true }`. */
export function readJournal(dir, { fs = nodeFs } = {}) {
	let text;
	try {
		const path = join(dir, MACHINE_JOURNAL_FILE);
		if (!fs.lstatSync(path).isFile()) return { unread: true };
		text = fs.readFileSync(path, "utf8");
	} catch (error) {
		return error?.code === "ENOENT" ? { journal: null } : { unread: true };
	}
	try {
		const journal = journalOf(JSON.parse(text));
		return journal === null ? { unread: true } : { journal };
	} catch {
		return { unread: true };
	}
}

/** The folder itself, so the name of a file just renamed into it lasts too. Not every system opens one. */
function syncFolder(dir, fs) {
	let fd;
	try { fd = fs.openSync(dir, "r"); fs.fsyncSync(fd); } catch {} finally { if (fd !== undefined) fs.closeSync(fd); }
}

export function writeJournal(dir, journal, { fs = nodeFs } = {}) {
	if (journalOf(journal) === null) throw new TypeError("not a machine journal");
	const path = join(dir, MACHINE_JOURNAL_FILE);
	const tmp = `${path}.${process.pid}-${randomBytes(4).toString("hex")}.tmp`;
	const fd = fs.openSync(tmp, "wx", 0o600);
	try {
		// On the disk before anything goes by it: a machine that loses its power finds what this one says, or the one before it.
		try { fs.writeFileSync(fd, `${JSON.stringify(journal, null, 2)}\n`); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
		fs.renameSync(tmp, path);
		syncFolder(dir, fs);
	} catch (error) {
		fs.rmSync(tmp, { force: true });
		throw error;
	}
}
/** Free the deployment of the lock its journal's writer left as it was ended, or a worker that had no journal yet. True where one went. */
export function freeJournalLock(dir, { fs = nodeFs, ...opts } = {}) {
	const { journal } = readJournal(dir, { fs });
	return (journal?.lock !== undefined && removeDeadSetupLock(dir, journal.lock, { fs, ...opts })) || freeOwnSetupLock(dir, "worker", { fs, ...opts });
}
export const removeJournal = (dir, { fs = nodeFs } = {}) => fs.rmSync(join(dir, MACHINE_JOURNAL_FILE), { force: true });

/** How a retirement went, for its page: `{ v, host, at, by, from, steps: [{ step, state }], done }`, and `off`, why it was called off, where it was. */
export function parseRetired(raw) {
	let v;
	try { v = typeof raw === "string" ? JSON.parse(raw) : raw; } catch { return null; }
	if (!object(v) || v.v !== 1 || !machineName(v.host) || !time(v.at) || !byName(v.by) || !["machine", "console"].includes(v.from) || typeof v.done !== "boolean") return null;
	if (!Array.isArray(v.steps) || v.steps.length > RETIRE_STEPS.length || !v.steps.every((s) => RETIRE_STEPS.includes(s?.step) && RETIRE_STEP_STATES.includes(s?.state))) return null;
	if (v.off !== undefined && (v.done || !RETIRE_OFF.includes(v.off))) return null;
	return { v: 1, host: v.host, at: v.at, by: v.by, from: v.from, done: v.done, steps: v.steps.map(({ step, state }) => ({ step, state })), ...(v.off === undefined ? {} : { off: v.off }) };
}
export const writeRetired = (redis, record) => redis.set(hostRetiredKey(record.host), JSON.stringify(record), ...(record.done === true ? [] : ["EX", RETIRED_TTL_S]));
export const readRetired = async (redis, host) => parseRetired(await redis.get(hostRetiredKey(host)));
const RENAMED_MAX = 8;
/** `{ v, went: [{ to, at }], taken }`, the oldest first; `taken` where a machine goes by the name again. */
export function parseRenamed(raw) {
	let v;
	try { v = typeof raw === "string" ? JSON.parse(raw) : raw; } catch { return null; }
	if (!object(v) || v.v !== 1 || !Array.isArray(v.went) || v.went.length === 0 || v.went.length > RENAMED_MAX || !v.went.every((w) => machineName(w?.to) && time(w.at))) return null;
	return { v: 1, went: v.went.map(({ to, at }) => ({ to, at })), taken: v.taken === true };
}
const renamedOf = async (redis, host) => parseRenamed(await redis.get(hostRenamedKey(host)));
/** A rename that is done. Said again after a cut it is the same one. */
export async function writeRenamed(redis, { from, to, at }) {
	const was = await renamedOf(redis, from);
	const went = was !== null && !was.taken && was.went.at(-1).to === to ? was.went : [...(was?.went ?? []), { to, at }].slice(-RENAMED_MAX);
	await redis.set(hostRenamedKey(from), JSON.stringify({ v: 1, went }));
}
/**
 * A machine goes by `host` now, so its page no longer says that it went. A rename is marked and not deleted: the names that led here before
 * still need where their machine went, and would else name this one. What a machine that retired here left is deleted: a retirement that
 * goes on after a start writes its own again.
 */
export async function nameInUseAgain(redis, host) {
	await redis.del(hostRetiredKey(host));
	const was = await renamedOf(redis, host);
	if (was !== null && !was.taken) await redis.set(hostRenamedKey(host), JSON.stringify({ v: 1, went: was.went, taken: true }), "KEEPTTL");
}
/**
 * The name the machine that had `host` goes by now, `{ to, at }` with when it left `host`, or null. From one name to the next only by a
 * rename that came later, so what another machine did with a name before counts for nothing and it never goes round.
 */
export async function readRenamed(redis, host) {
	const own = await renamedOf(redis, host);
	if (own === null || own.taken) return null;
	const { to: first, at } = own.went.at(-1);
	let to = first;
	for (let since = at, hop = 0; hop < 16; hop++) {
		const next = (await renamedOf(redis, to))?.went.find((w) => w.at > since);
		if (!next) break;
		({ to, at: since } = next);
	}
	return to === host ? null : { to, at };
}
/**
 * The name the machine that had `host` goes by now: the new one after a rename, null once it retired and nothing goes by the name again
 * (`inUse(name)`, whether it has a queue of its own), else the same. For a name that is written down where neither can look, as the machine
 * of a login a run is held to (issue #1605): a job that waited for a name nobody has would wait for ever.
 */
export async function nameNowOf(redis, host, { inUse }) {
	const name = (await readRenamed(redis, host))?.to ?? host;
	return (await readRetired(redis, name))?.done === true && !(await inUse(name)) ? null : name;
}
