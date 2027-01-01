/**
 * The sign-in of an agent that is not pi, for this machine's jobs (issue #1843, `DES-AGENT-JOB`, `INT-AGENT-AUTH-STORE`). A person makes it once with `pi-dispatch agent sign-in <agent>`, in a container of its own. It is another one than that of the
 * `agy` on the machine itself, and pi-dispatch never reads that.
 *
 * WHAT IS KEPT is the file the agent's own program wrote, as one text: nothing here opens it, and Google forbids to use it outside of that program. It lies beside the plans' logins, for this account alone, and no job may have a folder that holds it
 * (`private-store-boundary.mjs`).
 *
 * A JOB THAT RENEWED IT may end after a person signed in anew. So what comes back takes the place of the very one that was handed out, and never of another. Each of them compares and writes in one go (`alone`): the worker and a person's command are two
 * processes.
 */
import * as realFs from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { dirname, join, resolve } from "node:path";

/** Beside the plans' logins where those have a place of their own, else beside the settings file. */
export const agentAuthDir = ({ authStoreDir = null, settingsFile }) => resolve(dirname(authStoreDir ?? settingsFile), "agent-auth");
/** That folder as one word, so that a worker and the command it starts can tell whether they mean the same one: the command reads the settings again. */
export const agentAuthPlace = (config) => createHash("sha256").update(agentAuthDir(config)).digest("hex");
export const AGENT_SIGN_IN_MAX = 64 * 1024;
const NAME = /^[a-z][a-z0-9-]{0,31}$/, FILE_MAX = 256 * 1024;
/** A lock is held for one small write, and a place for as long as a person takes to sign in. What is older than this, by any clock, was left behind, whoever its name says. */
const LOCK_MS = 60_000, PLACE_MS = 40 * 60_000, TORN_MS = 1000, LOCK_TRIES = 300, LOCK_PAUSE_MS = 10;
const LOCK = ".lock", PLACE = ".hold.";
/** What making a file says where its folder is being taken away: macOS has a second word for it. */
const NO_FOLDER = ["ENOENT", "EINVAL"];
/** What a person's file browser writes in any folder it shows. */
const BROWSED = ".DS_Store";
const pause = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, LOCK_PAUSE_MS);

/** Whether `text` can be such a file: JSON, an object with something in it, and no larger than one is. */
export function signInShaped(text) {
	if (typeof text !== "string" || text.length === 0 || text.length > AGENT_SIGN_IN_MAX) return false;
	try { const got = JSON.parse(text); return got !== null && typeof got === "object" && !Array.isArray(got) && Object.keys(got).length > 0; } catch { return false; }
}

/** Whether what `was` held is still held in `next`, field by field. What the fields say is nobody's business here. */
const kept = (was, next) => (typeof was === "string" ? was === "" || (typeof next === "string" && next !== "") : was === true ? next === true : was === null || typeof was !== "object" || Object.keys(was).length === 0 || (next !== null && typeof next === "object" && Object.keys(was).every((key) => kept(was[key], next[key]))));
/** What a sign-in says for a person to read. Its program leaves it out of a renewal (measured with Antigravity 1.6.7, issue #1871), and asks for it again. */
const FOR_PEOPLE = ["tier_display_name", "id_token_email"];
/** Whether `next` can be what its program made of `was`: each field that held something still does. An error, or a file that was emptied in part, renews nothing. */
const renews = (was, next) => kept(Object.fromEntries(Object.entries(JSON.parse(was)).filter(([name]) => !FOR_PEOPLE.includes(name))), JSON.parse(next));

const lives = (pid) => { try { process.kill(pid, 0); return true; } catch (error) { return error?.code !== "ESRCH"; } };
/** Whether the process that wrote `text` in such a file left it behind, `ageMs` ago. One of another machine is known by its age alone, and one that was cut off while it wrote its name too. */
function leftBehind(text, ageMs, maxMs) {
	if (!(Math.abs(ageMs) <= maxMs)) return true;
	let by = null;
	try { by = JSON.parse(text); } catch { /* It was being written, or cut off there. */ }
	return Number.isSafeInteger(by?.pid) ? by.host === hostname() && !lives(by.pid) : Math.abs(ageMs) > TORN_MS;
}

export function makeAgentAuth({ dir, fs = realFs, now = Date.now, uid = process.getuid?.() }) {
	const file = (agent) => { if (!NAME.test(agent)) throw new Error("no such agent"); return join(dir, `${agent}.json`); };
	const fault = (code) => Object.assign(new Error(code), { code });
	/** `{ signIn, at, renewedAt }`, null where there is none. Throws where one is there that can't be used: another account may read it, or it is no such file. */
	const read = (agent) => {
		let fd;
		try { fd = fs.openSync(file(agent), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW); } catch (error) { if (["ENOENT", "ENOTDIR"].includes(error?.code)) return null; throw error?.code === "ELOOP" ? fault("agent-auth-invalid") : error; }
		try {
			const stat = fs.fstatSync(fd);
			if (!stat.isFile() || stat.size > FILE_MAX || (stat.mode & 0o077) !== 0 || (uid !== undefined && stat.uid !== uid)) throw fault("agent-auth-invalid");
			const got = JSON.parse(fs.readFileSync(fd, "utf8"));
			if (got?.v !== 1 || !signInShaped(got.signIn) || !Number.isSafeInteger(got.at)) throw fault("agent-auth-invalid");
			return { signIn: got.signIn, at: got.at, renewedAt: Number.isSafeInteger(got.renewedAt) ? got.renewedAt : null };
		} catch (error) { throw error instanceof SyntaxError ? fault("agent-auth-invalid") : error; } finally { fs.closeSync(fd); }
	};
	const folder = () => { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); fs.chmodSync(dir, 0o700); };
	const me = () => JSON.stringify({ host: hostname(), pid: process.pid, id: randomUUID() });
	const said = (at) => { try { return fs.readFileSync(at, "utf8"); } catch { return null; } };
	/** What is in such a file where the one who made it is gone, else null. */
	const stale = (at, maxMs) => { try { const text = fs.readFileSync(at, "utf8"); return leftBehind(text, Date.now() - fs.statSync(at).mtimeMs, maxMs) ? text : null; } catch { return null; } };
	const lock = join(dir, LOCK), asides = () => { try { return fs.readdirSync(dir).filter((name) => name.startsWith(`${LOCK}.`)).map((name) => join(dir, name)); } catch { return []; } };
	/** A lock whose process is gone is taken away by its name, which only one can do. Where it was a new one by then, it goes back. */
	const clearLock = () => {
		const old = stale(lock, LOCK_MS);
		if (old === null) return;
		const aside = `${lock}.${randomUUID()}`;
		try { fs.renameSync(lock, aside); if (said(aside) !== old) fs.linkSync(aside, lock); } catch { /* Somebody else did, or has it. */ }
		fs.rmSync(aside, { force: true });
	};
	/** Gone once nothing is in it: a job may have a folder above it again. */
	const leave = () => {
		try {
			for (const name of fs.readdirSync(dir)) if (name.startsWith(PLACE) && stale(join(dir, name), PLACE_MS) !== null) fs.rmSync(join(dir, name), { force: true });
			clearLock();
			for (const aside of asides()) if (stale(aside, LOCK_MS) !== null) fs.rmSync(aside, { force: true });
			if (fs.readdirSync(dir).every((name) => name === BROWSED)) fs.rmSync(join(dir, BROWSED), { force: true });
			fs.rmdirSync(dir);
		} catch { /* Something is in it, or it is not there. */ }
	};
	/** One process at a time compares and writes. `mine()` says whether it still is this one's turn: a machine may have stood still for so long that somebody else took it. */
	let began = 0;
	const turn = (work) => {
		const name = me(), mine = () => said(lock) === name;
		for (let tries = 1; ; tries += 1) {
			began = Date.now();
			try { folder(); fs.writeFileSync(lock, name, { flag: "wx", mode: 0o600 }); break; } catch (error) { if (!["EEXIST", ...NO_FOLDER].includes(error?.code) || tries === LOCK_TRIES) throw error; }
			clearLock();
			pause();
		}
		// Its own lock goes, also where another one had it aside by mistake just now and is about to put it back: then nobody would hold it, and its process lives. The copies first, for one goes back to the lock's own name.
		try { return work(mine); } finally { for (let n = 0; n < 2; n += 1) for (const at of [...asides(), lock]) if (said(at) === name) fs.rmSync(at, { force: true }); }
	};
	/** Who lost its turn wrote nothing, and has it once more where that was just now: a lock is only taken by mistake in a moment. One that stood still for longer may be older than what somebody did since. */
	const alone = (work) => { try { return turn(work); } catch (error) { if (error?.code !== "agent-auth-busy" || Math.abs(Date.now() - began) > TORN_MS) throw error; return turn(work); } };
	/** What a write that was cut off left: it holds a whole sign-in. */
	const clear = (agent) => { for (const name of fs.readdirSync(dir)) if (name.startsWith(`.${agent}.`) || name.startsWith(`${LOCK}.`)) fs.rmSync(join(dir, name), { force: true }); };
	const write = (agent, row, mine) => {
		clear(agent);
		const temp = join(dir, `.${agent}.${randomUUID()}`);
		try {
			fs.writeFileSync(temp, `${JSON.stringify({ v: 1, ...row })}\n`, { mode: 0o600, flag: "wx" });
			if (!mine()) throw fault("agent-auth-busy");
			fs.renameSync(temp, file(agent));
		} finally { fs.rmSync(temp, { force: true }); }
	};
	return {
		dir,
		read,
		/** A new one, which a person made. */
		keep(agent, signIn) { if (!signInShaped(signIn)) throw fault("agent-auth-invalid"); alone((mine) => write(agent, { at: Number(now()), signIn }, mine)); },
		/** What a program made of `was`. Whether it was kept: not where a person signed in, or out, meanwhile. */
		renew(agent, was, signIn) {
			if (!signInShaped(signIn) || !fs.existsSync(dir)) return false;
			const done = alone((mine) => {
				const have = read(agent);
				if (have === null || have.signIn !== was || !renews(was, signIn)) return false;
				if (signIn !== was) write(agent, { at: have.at, renewedAt: Number(now()), signIn }, mine);
				return true;
			});
			// A person who signed out meanwhile left no folder.
			if (!done) leave();
			return done;
		},
		/** Whether there was one. */
		drop(agent) {
			const at = file(agent);
			if (!fs.existsSync(dir)) return false;
			const there = alone((mine) => { const was = fs.existsSync(at); clear(agent); if (!mine()) throw fault("agent-auth-busy"); fs.rmSync(at, { force: true }); return was; });
			leave();
			return there;
		},
		/** The folder is there from here on, so no job starts in one that holds it (`heldPrivateStore`), until the function it gives back is called: that takes the folder away again where nothing came into it and nobody else holds it. */
		hold() {
			const at = join(dir, `${PLACE}${randomUUID()}`), name = me();
			for (let tries = 1; ; tries += 1) { try { folder(); fs.writeFileSync(at, name, { flag: "wx", mode: 0o600 }); break; } catch (error) { if (!NO_FOLDER.includes(error?.code) || tries === LOCK_TRIES) throw error; } }
			return () => { fs.rmSync(at, { force: true }); leave(); };
		},
		/** Takes away the folder where a process that is gone left it with nothing in it. */
		leave,
	};
}
