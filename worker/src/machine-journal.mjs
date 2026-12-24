/**
 * A rename or a retirement that is under way on this machine (issue #1361, DES-MACHINE-LEAVES-NOTHING-UNREAD), in one file
 * beside the deployment's `.env`. It is written before the first step and removed after the last, so whoever finds it, the
 * worker at its next start or `pi-dispatch machine finish`, knows what is left to do. Every step may run twice.
 *
 * `lock` is the setup lock the writer held (setup-lock.mjs). A writer that was ended there left it behind, and whoever goes on
 * removes that very one, or the deployment would take no setup step again.
 *
 * Private, written whole and renamed into place. One that does not read is said and stops both, never guessed at: a person
 * looks at it. How a retirement went is `host:retired:<name>`, kept 30 days, since the machine that did it is gone.
 */
import { randomBytes } from "node:crypto";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { RETIRE_JOBS, RETIRE_OFF, RETIRE_STEPS, RETIRE_STEP_STATES, machineName } from "./machine-contract.mjs";
import { isSetupLockText, removeDeadSetupLock } from "./setup-lock.mjs";

export const MACHINE_JOURNAL_FILE = ".pi-dispatch-machine.json";
export const RETIRED_TTL_S = 30 * 86_400;
export const hostRetiredKey = (host) => `host:retired:${host}`;

const object = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const time = (v) => Number.isSafeInteger(v) && v >= 0;
const byName = (v) => typeof v === "string" && /^[a-z0-9][a-z0-9._-]{0,31}$/.test(v);

/** A journal through its closed shape, or null. */
export function journalOf(v) {
	if (!object(v) || v.v !== 1 || !time(v.at) || !byName(v.by) || (v.lock !== undefined && !isSetupLockText(v.lock))) return null;
	const lock = v.lock === undefined ? {} : { lock: v.lock };
	if (v.op === "rename") return machineName(v.from) && machineName(v.to) && v.from !== v.to && typeof v.tried === "boolean" && (v.token === undefined || /^[a-f0-9]{32}$/.test(v.token)) ? { v: 1, op: "rename", from: v.from, to: v.to, at: v.at, by: v.by, tried: v.tried, ...(v.token === undefined ? {} : { token: v.token }), ...lock } : null;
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

export function writeJournal(dir, journal, { fs = nodeFs } = {}) {
	if (journalOf(journal) === null) throw new TypeError("not a machine journal");
	const path = join(dir, MACHINE_JOURNAL_FILE);
	const tmp = `${path}.${process.pid}-${randomBytes(4).toString("hex")}.tmp`;
	fs.writeFileSync(tmp, `${JSON.stringify(journal, null, 2)}\n`, { mode: 0o600, flag: "wx" });
	try {
		fs.renameSync(tmp, path);
	} catch (error) {
		fs.rmSync(tmp, { force: true });
		throw error;
	}
}
/** Free the deployment of the lock its journal's writer left as it was ended. True where one went. */
export function freeJournalLock(dir, { fs = nodeFs, ...opts } = {}) {
	const { journal } = readJournal(dir, { fs });
	return journal?.lock !== undefined && removeDeadSetupLock(dir, journal.lock, { fs, ...opts });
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
export const writeRetired = (redis, record) => redis.set(hostRetiredKey(record.host), JSON.stringify(record), "EX", RETIRED_TTL_S);
export const readRetired = async (redis, host) => parseRetired(await redis.get(hostRetiredKey(host)));
