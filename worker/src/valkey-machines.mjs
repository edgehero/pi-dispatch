/**
 * The machines with a password of their own in Valkey (issue #1762, `INT-VALKEY-MACHINES`), so that one is taken off without a new password
 * on all the others.
 *
 * A FILE, NOT A KEY. `valkey-machines.json` (0600) stands beside the triggers file on the machine Valkey belongs to. Valkey forgets its users
 * at a restart, since pi-dispatch gives it its settings on stdin, and a list inside Valkey could be written by any machine that is in it: one
 * that was taken off would have put itself back. The file holds a SHA-256 of each password and never one itself: a password is 32 random
 * bytes, so its hash gives nothing to guess at.
 *
 * WHO PUTS THEM BACK: the worker and the console of that machine, whenever their own connection to Valkey is ready again (`applyMachines`).
 * Measured on Valkey 8.1.13: a BullMQ worker whose user is gone gets WRONGPASS, tries again by itself, and goes on once the user is back.
 * Taking a user off cuts its connections at once.
 *
 * WHAT A MACHINE MAY NOT DO is what would let it stay or shut the others out: users, settings, scripts' way around either, stopping or pausing
 * Valkey, cutting another's connection, emptying it in one go or copying it whole. Everything else it may, as with the shared password: it does the fleet's work (OQ-063).
 */
import { createHash, randomBytes } from "node:crypto";
import * as nodeFs from "node:fs";
import { dirname, join } from "node:path";
import { readLiveHosts } from "./host-registry.mjs";
import { readRetired } from "./machine-journal.mjs";
import { JOIN_TTL_MS, MACHINE_USER_RE, joinBoxOf, joinCodeOf, joinUserOf, newJoinCode, sealJoinBox } from "./join-code.mjs";

export { MACHINE_USER_RE, ownValkeyUser } from "./join-code.mjs";

export const VALKEY_MACHINES_FILE = "valkey-machines.json";
const GONE_RE = /^(?:machine-[a-z0-9]{8}|join-[2-9a-hj-np-z]{4})$/;
const HASH_RE = /^[0-9a-f]{64}$/;
const OPENS_RE = /^[2-9A-HJ-NP-Z]{4}$/;
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const MAX = 200;
/** How many machines that did not get to the end are kept in mind, each by when its line was made. */
const UNDONE_MAX = 5;
/** How many lines may wait at once: each opens a way in for an hour. */
export const JOIN_LINES_MAX = 5;

export const MACHINE_ACL = Object.freeze(["~*", "&*", "+@all", ...["acl", "config", "shutdown", "debug", "replicaof", "slaveof", "module", "failover", "bgrewriteaof", "bgsave", "save", "monitor", "migrate", "sync", "psync", "cluster", "flushall", "flushdb", "swapdb", "client|kill", "client|pause", "client|unpause"].map((c) => `-${c}`)]);
const hashOf = (text) => createHash("sha256").update(text).digest("hex");
const instant = (v) => Number.isSafeInteger(v) && v >= 0;

/**
 * The file held to its shape, or null: `{ v, machines: [{ user, hash, name, at, until, line, used }], gone: [user], undone: [{ line, at }] }`. `until`
 * stands while nobody has come with it. `used` is when its line was seen used, null for a machine that was here before it had a password of
 * its own. `undone` is of the last machines that took themselves away again when their line was made and when that was seen, for the page to say so. `gone` is who was taken off while Valkey did not answer, so still has to go there: a user is Valkey's for all of its
 * databases, so one that this list does not know may be another deployment's, and is left alone.
 */
function machinesOf(raw) {
	const gone = raw?.gone ?? [], undone = raw?.undone ?? [];
	if (!Array.isArray(undone) || undone.length > UNDONE_MAX || !undone.every((u) => instant(u?.line) && instant(u.at))) return null;
	if (raw?.v !== 1 || !Array.isArray(raw.machines) || raw.machines.length > MAX || !Array.isArray(gone) || gone.length > 2 * MAX || gone.some((user) => !GONE_RE.test(user))) return null;
	const out = [], seen = new Set();
	for (const m of raw.machines) {
		const line = m?.line ?? null;
		if (!MACHINE_USER_RE.test(m?.user ?? "") || seen.has(m.user) || !HASH_RE.test(m.hash ?? "") || !instant(m.at)) return null;
		if ((m.name ?? null) !== null && !NAME_RE.test(m.name)) return null;
		if ((m.until ?? null) !== null && !instant(m.until)) return null;
		if (line !== null && !OPENS_RE.test(line)) return null;
		if ((m.used ?? null) !== null && !instant(m.used)) return null;
		seen.add(m.user);
		out.push({ user: m.user, hash: m.hash, name: m.name ?? null, at: m.at, until: m.until ?? null, line, used: m.used ?? null });
	}
	return { v: 1, machines: out, gone: [...gone], undone: undone.map(({ line, at }) => ({ line, at })) };
}

export const machinesPath = (triggersPath) => join(dirname(triggersPath), VALKEY_MACHINES_FILE);

/** `{ machines, gone, undone }`, all empty for no file, or `{ unread: true }` for one that is not this account's own or does not read: nothing is judged of that. */
export function readMachines(path, { fs = nodeFs, uid = process.geteuid?.() } = {}) {
	try {
		const st = fs.lstatSync(path);
		if (!st.isFile() || (uid !== undefined && st.uid !== uid) || (st.mode & 0o077) || st.size > 256 * 1024) return { unread: true };
		const doc = machinesOf(JSON.parse(fs.readFileSync(path, "utf8")));
		return doc === null ? { unread: true } : { machines: doc.machines, gone: doc.gone, undone: doc.undone };
	} catch (error) {
		return error?.code === "ENOENT" ? { machines: [], gone: [], undone: [] } : { unread: true };
	}
}
function writeMachines(path, { machines, gone, undone = [] }, { fs = nodeFs, random = randomBytes } = {}) {
	const tmp = `${path}.${random(4).toString("hex")}.tmp`;
	const fd = fs.openSync(tmp, "wx", 0o600);
	try { fs.writeFileSync(fd, `${JSON.stringify({ v: 1, machines, ...(gone.length > 0 ? { gone } : {}), ...(undone.length > 0 ? { undone } : {}) }, null, 2)}\n`); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
	fs.renameSync(tmp, path);
}

/** One at a time, by whichever of the two processes: held for a read and what follows from it, so one that is ten seconds old was left behind. */
const LOCK_STALE_MS = 10_000;
async function holding(path, work, { fs = nodeFs, uid, random, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
	const lock = `${path}.lock`;
	for (let tries = 0; ; tries++) {
		try { fs.closeSync(fs.openSync(lock, "wx", 0o600)); break; } catch (error) {
			if (error?.code !== "EEXIST") throw error;
			let age = 0;
			try { age = Date.now() - fs.statSync(lock).mtimeMs; } catch { continue; }
			if (age > LOCK_STALE_MS) { try { fs.unlinkSync(lock); } catch { /* another took it away */ } continue; }
			if (tries > 100) throw Object.assign(new Error(`${VALKEY_MACHINES_FILE} is being changed by another process`), { code: "MACHINES_BUSY" });
			await sleep(50);
		}
	}
	try {
		const read = readMachines(path, { fs, uid });
		if (read.unread) throw Object.assign(new Error(`${VALKEY_MACHINES_FILE} could not be read, so nothing in it was changed`), { code: "MACHINES_UNREAD" });
		return await work(read, (doc) => writeMachines(path, doc, { fs, random }));
	} finally {
		try { fs.unlinkSync(lock); } catch { /* gone already */ }
	}
}
const changeMachines = (path, change, deps) => holding(path, (read, write) => {
	const next = change(read.machines, read.gone, read.undone);
	if (next === null) return read.machines;
	const doc = { undone: read.undone, gone: read.gone, machines: read.machines, ...(Array.isArray(next) ? { machines: next } : next) };
	write(doc);
	return doc.machines;
}, deps);

const setUser = (client, m) => client.call("ACL", "SETUSER", m.user, "reset", "on", `#${m.hash}`, ...MACHINE_ACL);
const setLine = (client, opens) => client.call("ACL", "SETUSER", joinUserOf(opens), "reset", "on", `#${hashOf(opens)}`, "resetchannels", `~${joinBoxOf(opens)}`, "-@all", "+getdel", "+ping", "+select");
/** Where a machine writes that it opened its box, with the name it takes. */
export const JOINED_PREFIX = "pi-dispatch:joined:";
/** What a machine says there that did not get to the end and undid it all. No machine has it as its name. */
export const LEFT_AGAIN = "-";
/** How long a line may stand in the file without its box: the console makes both in one go. */
const MAKING_MS = 10_000;
/** A machine that opened its box has a day to its first beat: an image can take long over a slow line. */
const JOINING_MS = 24 * 60 * 60_000;

/**
 * Whether this Valkey lets this connection make users: `{ ok: true }`, or `{ reason }`. A Valkey that somebody else runs may refuse it, and
 * then a new machine is added by hand.
 */
export async function mayMakeUsers(client) {
	try {
		const who = await client.call("ACL", "WHOAMI");
		const said = await client.call("ACL", "DRYRUN", who, "ACL", "SETUSER", "machine-00000000", "reset");
		return said === "OK" ? { ok: true } : { reason: "refused" };
	} catch (error) {
		return { reason: /^(NOPERM|ERR)/.test(String(error?.message)) ? "refused" : "unread" };
	}
}

/**
 * A line for one new machine: its user, its box and the code. `settings` is what the new machine gets beside its user name and password.
 * The file is written first, so what stands in Valkey is always in the list that can take it away. Where Valkey refuses, all of it goes.
 */
export async function makeJoinLine({ client, path, settings, now = Date.now, random = randomBytes, pick, ...deps }) {
	const code = newJoinCode(pick), parts = joinCodeOf(code);
	const password = random(32).toString("base64url");
	const at = now(), user = `machine-${random(4).toString("hex")}`;
	const entry = { user, hash: hashOf(password), name: null, at, until: at + JOIN_TTL_MS, line: parts.opens, used: null };
	const box = await sealJoinBox(code, { ...settings, user, password }, random);
	await changeMachines(path, (machines) => {
		if (machines.filter((m) => m.line !== null && m.until > at).length >= JOIN_LINES_MAX) throw Object.assign(new Error("too many lines wait"), { code: "MACHINES_LINES" });
		if (machines.length >= MAX || machines.some((m) => m.user === user || m.line === parts.opens)) throw Object.assign(new Error("no room for another machine"), { code: "MACHINES_FULL" });
		return [...machines, entry];
	}, { ...deps, random });
	try {
		await setUser(client, entry);
		await client.call("SET", parts.box, box, "PX", JOIN_TTL_MS);
		await setLine(client, parts.opens);
	} catch (error) {
		await dropMachines({ client, path, of: (m) => m.user === user, ...deps, random }).catch(() => {});
		throw error;
	}
	return { code, user, until: entry.until };
}

/** A user for a machine that is here already, by its name: `{ user, password }`. The caller seals the password to that machine. */
export async function giveMachineItsOwn({ client, path, name, now = Date.now, random = randomBytes, ...deps }) {
	const password = random(32).toString("base64url"), user = `machine-${random(4).toString("hex")}`;
	const entry = { user, hash: hashOf(password), name, at: now(), until: null, line: null, used: null };
	await changeMachines(path, (machines) => {
		// Never one more than the file may hold: it would not read any more, and nobody could be put back or taken off.
		if (machines.length >= MAX) throw Object.assign(new Error("no room for another machine"), { code: "MACHINES_FULL" });
		return [...machines, entry];
	}, { ...deps, random });
	try { await setUser(client, entry); } catch (error) { await dropMachines({ client, path, of: (m) => m.user === user, ...deps, random }).catch(() => {}); throw error; }
	return { user, password };
}

/** Take machines off: out of the file, and then out of Valkey, which ends their connections at once. Answers the users that went. `undone`: what to keep of those that took themselves away. */
export async function dropMachines({ client, path, of, undone = [], ...deps }) {
	const off = [];
	await changeMachines(path, (machines, gone, before) => {
		const stay = machines.filter((m) => !of(m) || !off.push(m));
		return off.length === 0 ? null : { machines: stay, gone: [...gone, ...off.flatMap((m) => [m.user, ...(m.line === null ? [] : [joinUserOf(m.line)])])], undone: [...before, ...undone].slice(-UNDONE_MAX) };
	}, deps);
	await clearGone({ client, path, ...deps });
	return off.map((m) => m.user);
}
/** Who was taken off, taken out of Valkey too. What fails here stays in the file, for the next time Valkey answers. */
async function clearGone({ client, path, ...deps }) {
	const { gone = [] } = readMachines(path, deps);
	if (gone.length === 0) return;
	await client.call("ACL", "DELUSER", ...gone);
	await client.call("DEL", ...gone.map((user) => (MACHINE_USER_RE.test(user) ? `${JOINED_PREFIX}${user}` : joinBoxOf(user.slice(5)))));
	await changeMachines(path, (_, all) => ({ gone: all.filter((user) => !gone.includes(user)) }), deps);
}

/**
 * What stands in the file put into Valkey, and what is over taken out: a line of more than an hour, a machine that never came, one that left
 * the fleet, and the password a machine had before its present one. `rows()` is the live machines as `[{ name, valkeyUser }]`, null where they
 * were not read: then nobody is judged by them. A machine stands under the name its own row has, so also after a new name. Called at each new
 * connection and once a minute, by the worker and the console of Valkey's own machine; everywhere else there is no file, and this does nothing.
 */
export async function applyMachines({ client, path, rows = async () => null, left = async () => false, whole = true, now = Date.now, ...deps }) {
	const read = readMachines(path, deps);
	if (read.unread) return { unread: true };
	await clearGone({ client, path, ...deps });
	if (read.machines.length === 0) return { machines: [] };
	const at = now(), named = new Map(), over = new Set(), used = new Set(), undone = [];
	const live = await rows(), nameOf = new Map((live ?? []).filter((r) => MACHINE_USER_RE.test(r?.valkeyUser ?? "") && NAME_RE.test(r?.name ?? "")).map((r) => [r.valkeyUser, r.name]));
	const users = new Set(nameOf.values());
	for (const m of read.machines) {
		const runs = nameOf.get(m.user) ?? null;
		if (m.until === null) {
			if (runs !== null) { if (runs !== m.name) named.set(m.user, runs); continue; }
			// Not seen under this password. It goes where the machine runs with a newer one, or left the fleet. One that is only off keeps it.
			if (live === null || m.name === null) continue;
			const newer = read.machines.some((o) => o.name === m.name && o.at > m.at && nameOf.get(o.user) === m.name);
			if (newer || (!users.has(m.name) && !live.some((r) => r?.name === m.name) && (await left(m.name, m.at)))) over.add(m.user);
			continue;
		}
		const name = await client.call("GET", `${JOINED_PREFIX}${m.user}`);
		if (name === LEFT_AGAIN) { over.add(m.user); undone.push({ line: m.at, at }); continue; }
		if (typeof name === "string" && NAME_RE.test(name)) {
			if (m.line !== null) used.add(m.user);
			if (runs !== null) { named.set(m.user, runs); continue; }
			if (at < m.until + JOINING_MS) continue;
		} else if (at < m.until) {
			// Its box was read and no machine said its name: one that is at it now, or somebody with half a code. Either way the line is
			// used up. A line that is being made has its place in the file before its box.
			if (m.line !== null && at - m.at > MAKING_MS && (await client.call("EXISTS", joinBoxOf(m.line))) === 0) used.add(m.user);
			continue;
		}
		over.add(m.user);
	}
	let machines = read.machines;
	const lines = read.machines.filter((m) => used.has(m.user) || named.has(m.user));
	if (named.size + over.size + used.size > 0) {
		await dropMachines({ client, path, of: (m) => over.has(m.user), undone, ...deps });
		machines = await changeMachines(path, (all) => all.map((m) => (named.has(m.user) ? { ...m, name: named.get(m.user), until: null, line: null, used: m.used ?? (m.until === null ? null : at) } : used.has(m.user) ? { ...m, line: null, used: at } : m)), deps);
		for (const m of lines) if (m.line !== null) await client.call("ACL", "DELUSER", joinUserOf(m.line));
	}
	if (whole) machines = await putBack({ client, path, at, ...deps });
	return { machines };
}

/**
 * Who is on the list and not in Valkey, put there. By the list as it is NOW and not as the look began, held meanwhile: somebody can be taken
 * off during a look, and one that was put back after it would be a way in that no list knows. Who left the list all the same, because the hold
 * went to another after ten seconds, is taken out again.
 */
async function putBack({ client, path, at, ...deps }) {
	const made = [];
	const machines = await holding(path, async ({ machines }) => {
		const there = new Set(await client.call("ACL", "USERS")), missing = machines.filter((m) => !there.has(m.user));
		// One that is there is left as it is: setting it again would change nothing, and cost each machine nothing either.
		for (const m of missing) { made.push(m.user); await setUser(client, m); }
		for (const m of machines) if (m.line !== null && m.until > at && !there.has(joinUserOf(m.line))) { made.push(joinUserOf(m.line)); await setLine(client, m.line); }
		return machines;
	}, deps);
	if (made.length === 0) return machines;
	const now = readMachines(path, deps), listed = new Set((now.machines ?? []).flatMap((m) => [m.user, ...(m.line === null ? [] : [joinUserOf(m.line)])])), off = now.unread ? [] : made.filter((user) => !listed.has(user));
	if (off.length > 0) await client.call("ACL", "DELUSER", ...off);
	return machines;
}

const liveRows = async (client) => { const read = await readLiveHosts(client, { prune: false }); return Array.isArray(read.hosts) && !read.incomplete ? read.hosts : null; };
/** Whether the machine `name` was retired after `since`: an earlier retirement was of another that had this name. */
const hasLeft = async (client, name, since) => { const gone = await readRetired(client, name); return gone?.done === true && gone.at > since; };

/**
 * The list kept true for as long as this process runs: at each connection that becomes ready, and once a minute for a line that ends and a
 * machine that came. Quiet where there is no list. `ready` is the client the process holds anyway; nothing here ever throws into it.
 */
export function keepMachines({ client, path, log = () => {}, everyMs = 60_000, rows = () => liveRows(client), left = (name, since) => hasLeft(client, name, since), ...deps }) {
	let last = "", busy = false;
	const look = async () => {
		if (busy) return;
		busy = true;
		try {
			const done = await applyMachines({ client, path, rows, left, ...deps });
			const now = done.unread ? "unread" : "";
			if (now !== last && now !== "") log("valkey_machines_unread", { file: VALKEY_MACHINES_FILE });
			last = now;
		} catch (error) {
			// Valkey away: its next connection asks again. A refusal is said once.
			const now = /^(NOPERM|ERR)/.test(String(error?.message)) ? "refused" : last;
			if (now !== last) log("valkey_machines_refused", { file: VALKEY_MACHINES_FILE });
			last = now;
		} finally { busy = false; }
	};
	const again = () => void look();
	client.on("ready", again);
	const timer = setInterval(again, everyMs);
	timer.unref?.();
	if (client.status === "ready") again();
	return { look, stop() { clearInterval(timer); client.off?.("ready", again); } };
}
