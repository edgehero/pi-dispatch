/**
 * Writing into the person's own folder (issue #1358, `DES-FOLDER-TASK`): what a task's run changed, and, on its way back, what an Apply
 * wrote over of the person's. One way for both: looked at first, whole or not at all, and undone by itself where it fails halfway.
 *
 * A PERSON'S FILE IS NEVER LOST AND NEVER SILENTLY CHANGED. That is the rule over the others; in doubt nothing is written and the file is named.
 *
 * IT FITS ONLY WHERE THE FOLDER IS AS pi FOUND IT. Each file it touches must hold, byte for byte, what pi started from; a new one must
 * not be there, under no spelling the disk takes for its name. So nothing is ever mixed into a file someone changed since. That is
 * stricter than `git apply`, on purpose, and needs no git: no patch is read, no hook, filter, driver or config of the folder is in
 * reach, and no byte of the change is run or followed.
 *
 * NO PATH LEADS OUT. Paths are relative and plain (`changeOfText`, `keptOfText`), and each part of one is looked at in the folder right
 * before it is used: a link, a repository inside the folder and anything but a plain file refuse it.
 *
 * WHAT IS WRITTEN OVER IS MOVED ASIDE FIRST, by a rename into a folder of this Apply's own at the top of the person's, and looked at
 * there once more: what someone saved up to that moment is found, given its name back, and the Apply refused. The new file then gets
 * the name only while nobody else has it. The files moved aside stay until all of it is in, and are looked at again before they go.
 *
 * WHAT GIT COULD NOT BRING BACK IS KEPT for seven days before the first file is touched (folder-kept.mjs), or nothing is written.
 *
 * THE JOURNAL ON THIS DISK IS THE TRUTH, not the task's record, which a Valkey may have from a second earlier. It is whole on the disk
 * before the first file is touched, holds all that undoing needs, and is in no folder another step clears. One that says `writing` goes
 * only by putting the folder back; one that says `written` stays as a receipt after its work is written down, so a record that went
 * back in time is put right by it and nothing is written twice.
 */
import { createHash, randomBytes } from "node:crypto";
import * as nodeFsp from "node:fs/promises";
import { dirname, join } from "node:path";
import { changeDigest, changeDirOf, readChange } from "./folder-change.mjs";
import { FOLDER_KEPT_LIMITS, committed, keepFiles, keptDirOf, newKeptId, notCommitted, readKept, syncDir } from "./folder-kept.mjs";
import { FOLDER_KEPT_NAMED } from "./folder-tasks.mjs";
import { digestOf, openPlain, readFolderPath } from "./folder-tree.mjs";
import { localItemOf, localShort } from "./local-item.mjs";
import { knownUmask } from "./umask.mjs";

/** Why a file of the folder is not as pi found it. `case`: the disk has it under another spelling of its name. */
export const FOLDER_MISFIT_WHY = Object.freeze(["changed", "gone", "there", "case", "link", "git", "special", "folder"]);
export const FOLDER_APPLY_STORE = ".apply";
/** The files left to a person that a record and a page name; the set on the disk names them all. */
export const FOLDER_LEFT_NAMED = 20;
/** The folder at the top of a person's that a writing has for itself while it is at it. A copy of a folder with one in it is of no settled state. */
export const FOLDER_ASIDE_RE = /^\.pi-dispatch-[a-f0-9]{16}$/;
const JOURNAL_MAX_BYTES = 16 * 1024 * 1024;
/** How long another worker of this machine that is still there is left alone with a journal of its own, and a machine of another name that has this store too. */
const THEIRS_MS = 10 * 60_000;
const OTHERS_MS = 60 * 60_000;
const NONCE = /^[a-f0-9]{16}$/;
const at = (root, path) => join(root, ...path.split("/"));
const misfit = (what) => Object.assign(new Error(what), { code: "misfit" });
const journalDirOf = (root, item) => join(root, FOLDER_APPLY_STORE, localShort(item));
const asideOf = (folder, nonce) => join(folder, `.pi-dispatch-${nonce}`);

// ---- what is written ------------------------------------------------------------------------------------------------------------

/**
 * WHAT GOES INTO A FOLDER IN ONE STEP: `{ way, id, item, digest, files, blocked, dirs, from, own }`, `files` each `{ path, how, was, now }`,
 * `from(f)` where the new bytes of a file are, `own(f)` the `{ mode, mtimeMs }` of one that was the person's, or null, `dirs` the
 * modes of folders of theirs that go back with their files, and `may` the folders that may go where they empty, or null for any, as git has it.
 */
async function changeSet({ root, item, fs }) {
	const change = await readChange(root, item, { fs });
	return change === null ? null : { ...change, way: "apply", id: newKeptId(), dirs: {}, may: null, from: (f) => join(changeDirOf(root, item), "files", f.now.sha256), own: () => null };
}
async function keptSet({ root, item, id, fs }) {
	const kept = await readKept(root, item, id, { fs });
	if (kept === null || kept.left) return null;
	const place = new Map(kept.files.map((f, i) => [f.path, i]));
	return {
		way: "back", id, item, digest: kept.digest, blocked: [], dirs: kept.dirs, may: kept.made, kept,
		files: kept.files.map((f) => ({ path: f.path, how: { deleted: "added", added: "deleted" }[f.how] ?? f.how, was: f.now, now: f.was })),
		from: (f) => join(keptDirOf(root, item, id), String(place.get(f.path))), own: (f) => kept.files[place.get(f.path)],
	};
}

const isSide = (now, side) => (side === null ? now.kind === "none" : now.kind === "file" && now.sha256 === side.sha256 && now.exec === side.exec);

/** Whether the folder at `path` holds nothing but files of `paths`, at any depth: then it comes and goes with them. */
async function holdsOnly(folder, path, paths, fs) {
	const entries = await fs.readdir(at(folder, path), { withFileTypes: true });
	if (entries.length === 0) return false;
	for (const entry of entries) {
		const under = `${path}/${entry.name}`;
		if (entry.isDirectory() ? !(await holdsOnly(folder, under, paths, fs)) : !paths.has(under)) return false;
	}
	return true;
}

/**
 * How one file of a set stands in the folder: `"fits"`, `"done"` (it holds what the set makes of it already), or why it does not fit. The
 * set's own other half counts: a place is free where what stands there goes with the same set.
 */
async function standOf(folder, f, { gone, added, names, fs }) {
	const now = await readFolderPath(folder, f.path, { fs, names });
	if (now.kind === "other") {
		// One file under two spellings of its name: a rename of the set's own, or another file than was meant.
		if (f.was === null && gone.has(now.real)) return "fits";
		return f.now === null && added.has(now.real) ? "done" : "case";
	}
	if (["link", "git", "special"].includes(now.kind)) return now.kind;
	// A file where a folder was, or the other way round: the set's own two halves of one change, or someone else's doing.
	if (now.kind === "under-file") return f.was === null ? (gone.has(now.at) ? "fits" : "there") : f.now === null && added.has(now.at) ? "done" : "folder";
	if (now.kind === "dir") return (f.was === null && (await holdsOnly(folder, f.path, gone, fs)) ? "fits" : f.now === null && (await holdsOnly(folder, f.path, added, fs)) ? "done" : "folder");
	if (isSide(now, f.now)) return "done";
	if (isSide(now, f.was)) return "fits";
	return f.was === null ? "there" : now.kind === "none" ? "gone" : "changed";
}

/**
 * How each file of a set stands, the ones that do not fit, and the digest of both. Throws where the folder cannot be found.
 *
 * ON THE WAY BACK a new file of the Apply's goes only while it is exactly as the Apply left it. One the person went on in is theirs: it
 * `stays`, is named, and keeps nothing else from going back, but for a file whose place it has now. And a file that is as the last commit has
 * it, after a `git checkout .` say, is nobody's work either: git has it, so it is written over as what the Apply left would be. `set` is the set
 * with that in it: what each file really holds is what the writing looks for, and what an undoing gives back. `commits` names those files, since
 * one of them may hold what the person wrote and committed after the Apply.
 */
async function lookAtSet(set, folder, fs) {
	// Where the configured path really is: one that is a link, or under one, is the operator's own choice. No part below it may be.
	folder = await fs.realpath(folder);
	const halves = { gone: new Set(set.files.filter((f) => f.now === null).map((f) => f.path)), added: new Set(set.files.filter((f) => f.was === null).map((f) => f.path)), names: new Map(), fs };
	const stands = [];
	if (set.way === "back") for (const [i, f] of set.files.entries()) {
		if (f.now !== null || ["fits", "done"].includes(await standOf(folder, f, halves))) continue;
		stands[i] = "stays";
		halves.gone.delete(f.path);
	}
	for (const [i, f] of set.files.entries()) stands[i] ??= await standOf(folder, f, halves);
	const commits = [];
	if (set.way === "back") set = await overCommitted({ set, folder, stands, commits, fs });
	const misfits = set.files.map((f, i) => ({ path: f.path, why: stands[i] })).filter((m) => !["fits", "done", "stays"].includes(m.why));
	const stays = set.files.filter((f, i) => stands[i] === "stays").map((f) => f.path);
	return { set, folder, stands, misfits, stays, commits, digest: createHash("sha256").update(JSON.stringify([set.digest, folder, stands])).digest("hex") };
}

/**
 * The set with each file that is as the last commit has it in place of what the Apply left, and `stands` told that it fits. One that neither has,
 * after a `git stash -u`, is as it has it too: nothing stands there to be written over. The names of those that do stand there go in `commits`.
 */
async function overCommitted({ set, folder, stands, commits, fs }) {
	const other = [];
	const none = set.files.map((f, i) => ({ i, path: f.path, was: null })).filter(({ i }) => stands[i] === "gone" && set.files[i].now !== null);
	const there = none.length === 0 ? null : await committed(folder, none.map((f) => f.path));
	for (const [i, f] of set.files.entries()) {
		if (f.now === null || !["changed", "there"].includes(stands[i])) continue;
		const now = await readFolderPath(folder, f.path, { fs });
		if (now.kind === "file") other.push({ i, path: f.path, was: { sha256: now.sha256, size: now.size, exec: now.exec } });
	}
	const mine = await notCommitted({ folder, files: other, fs });
	const gits = [...other.filter((f) => !mine.includes(f)), ...none.filter((f) => there !== null && !there.has(f.path))];
	if (gits.length === 0) return set;
	const files = [...set.files];
	for (const { i, was } of gits) {
		if (was !== null) commits.push(files[i].path);
		files[i] = { ...files[i], was, how: was === null ? "added" : was.sha256 === files[i].now.sha256 ? "mode" : "changed" };
		stands[i] = "fits";
	}
	return { ...set, files, digest: changeDigest(files) };
}

/**
 * What applying this host's change of `item` to `folder` would do now: `{ change, folder, stands, misfits, digest }`, `misfits` each `{ path,
 * why }`, `digest` of the change and of how every file it touches stands; or null where the change is not here. Throws where the folder
 * itself cannot be found.
 */
export async function lookAtChange({ root, item, folder, fs = nodeFsp }) {
	const change = await changeSet({ root, item, fs });
	return change === null ? null : { change, ...(await lookAtSet(change, folder, fs)) };
}

/**
 * What of the person's own an Apply of `look` would keep first: `{ files, paths, bytes, over, added }`, `paths` the first of their names, `over`
 * where that is more than may be kept, `added` how many new files it would put there.
 */
export async function wouldKeep({ change, folder, stands }, { fs = nodeFsp, limits = FOLDER_KEPT_LIMITS } = {}) {
	const mine = await notCommitted({ folder, files: change.files.filter((f, i) => f.was !== null && stands[i] === "fits"), fs });
	const bytes = mine.reduce((sum, f) => sum + f.was.size, 0);
	return { files: mine.length, paths: mine.slice(0, FOLDER_KEPT_NAMED).map((f) => f.path), bytes, over: bytes > limits.bytes, added: change.files.filter((f, i) => f.was === null && stands[i] === "fits").length };
}

/** The same look for what an Apply kept, on its way back: `{ kept, set, folder, stands, misfits, stays, commits, digest }`, or null where this host has no such set. */
export async function lookAtKept({ root, item, id, folder, fs = nodeFsp }) {
	const set = await keptSet({ root, item, id, fs });
	return set === null ? null : { kept: set.kept, ...(await lookAtSet(set, folder, fs)) };
}

// ---- the journal -------------------------------------------------------------------------------------------------------------------

/** A file written whole and on the disk before anyone reads it under its name. */
async function settle(path, text, fs) {
	const out = await fs.open(`${path}.next`, "w", 0o600);
	try {
		await out.writeFile(text);
		await out.sync();
	} finally {
		await out.close();
	}
	await fs.rename(`${path}.next`, path);
	await syncDir(dirname(path), fs);
}
const writeJournal = (dir, { writtenAt: _read, ...journal }, fs) => settle(join(dir, "journal.json"), JSON.stringify(journal), fs);

/** The journal in `dir`: itself, null where there is none, or `{ state: "unread" }` for one that says nothing, which nobody clears. */
async function readJournal(dir, fs) {
	const open = await openPlain(join(dir, "journal.json"), fs);
	if (open === null) return null;
	try {
		const j = open.stat.size > JOURNAL_MAX_BYTES ? null : JSON.parse(await open.handle.readFile("utf8"));
		const reads = j?.v === 1 && ["writing", "written", "undone"].includes(j.state) && ["apply", "back"].includes(j.way) && typeof j.digest === "string" && localShort(j.item) !== null
			&& (j.done === true || (Array.isArray(j.touched) && Array.isArray(j.files) && typeof j.folder === "string" && NONCE.test(j.nonce ?? "")));
		return reads ? { ...j, writtenAt: open.stat.mtimeMs } : { state: "unread" };
	} catch {
		return { state: "unread" };
	} finally {
		await open.handle.close();
	}
}

/** Every task this host was writing for, or has a receipt of: the items of the store's journals. */
export async function journalsOf(root, { fs = nodeFsp } = {}) {
	const names = await fs.readdir(join(root, FOLDER_APPLY_STORE)).catch(() => []);
	return names.map((name) => /^([a-z0-9][a-z0-9-]{0,31})-([1-9][0-9]{0,9})$/.exec(name)).filter((m) => m !== null).map((m) => localItemOf(m[1], m[2])).filter((item) => item !== null);
}

// ---- one file -----------------------------------------------------------------------------------------------------------------------

/** The place one file goes, its folder made where it is not there, with the mode it had where that is known; each part a plain folder. */
async function roomFor(folder, path, dirs, fs) {
	const parts = path.split("/").slice(0, -1);
	let dir = folder;
	for (const [i, part] of parts.entries()) {
		dir = join(dir, part);
		const stat = await fs.lstat(dir).catch((error) => { if (error?.code === "ENOENT") return null; throw error; });
		if (stat === null) {
			const mode = dirs[parts.slice(0, i + 1).join("/")];
			// As private from its first moment as it was.
			await fs.mkdir(dir, { mode: mode ?? 0o777 });
			if (mode !== undefined) await fs.chmod(dir, mode);
		} else if (!stat.isDirectory()) throw misfit("not a folder");
	}
	// Every part is a plain folder, so this is where it says it is, under that very name, or someone moved it this moment.
	if ((await fs.realpath(dir)) !== dir) throw misfit("a folder that leads elsewhere");
	return join(dir, path.split("/").at(-1));
}

/** Give `from` the name `to`, only while nobody has it: whether it did. */
async function nameIt(from, to, fs) {
	if ((await fs.lstat(from)).isFile()) {
		try {
			await fs.link(from, to);
			await fs.rm(from);
			return true;
		} catch (error) {
			if (error?.code === "EEXIST") {
				// It has that name already, beside this one: a worker stopped between the two steps.
				const [a, b] = [await fs.lstat(from), await fs.lstat(to)];
				if (a.ino !== b.ino || a.dev !== b.dev) return false;
				await fs.rm(from);
				return true;
			}
			if (["EXDEV", "ENOENT", "ENOSPC", "EIO"].includes(error?.code)) throw error;
		}
	}
	// A disk with no second names, or not a plain file after all.
	if ((await fs.lstat(to).catch(() => null)) !== null) return false;
	await fs.rename(from, to);
	return true;
}

/** One plain file by its own path: its bytes' digest, its run bit, mode and time, or null for anything else. */
async function readFile(path, fs) {
	const open = await openPlain(path, fs);
	if (open === null) return null;
	try {
		return { kind: "file", ...(await digestOf(open.handle)), exec: (open.stat.mode & 0o100) !== 0, mode: open.stat.mode & 0o777, mtimeMs: open.stat.mtimeMs };
	} finally {
		await open.handle.close();
	}
}

/**
 * Take what is at `from` aside to `to`, and only if it is `side`: anything else gets its name back at once and this throws. Where the name is
 * taken again by then, both are the person's, and what was taken aside stays there for `putBack` to keep.
 */
async function takeAside(from, to, side, fs) {
	await fs.rename(from, to);
	const got = await readFile(to, fs);
	if (got !== null && isSide(got, side)) return;
	await nameIt(to, from, fs);
	throw misfit("a file that changed since");
}

/** The bytes of `from` in a new file `to`, with the mode and, where it is a person's, the time it is to have. */
async function copyIn({ from, to, sha256, mode, mtimeMs, fs }) {
	const source = await openPlain(from, fs);
	if (source === null) throw Object.assign(new Error("a kept file is gone"), { code: "kept-gone" });
	try {
		const out = await fs.open(to, "wx", 0o600);
		try {
			const got = await digestOf(source.handle, (piece) => out.write(piece));
			if (got.sha256 !== sha256) throw Object.assign(new Error("a kept file is not what it was"), { code: "kept-changed" });
			await out.chmod(mode);
			if (mtimeMs !== null) await out.utimes(mtimeMs / 1000, mtimeMs / 1000);
			await out.sync();
		} finally {
			await out.close();
		}
	} finally {
		await source.handle.close();
	}
}

/** A file's own mode with its run bit as the change has it: whoever may read it may run it. */
const modeOf = (mode, exec) => (exec ? mode | ((mode & 0o444) >> 2) : mode & ~0o111);
/**
 * Take away the folders above `path` that are empty now, the nearest first, none at or above `till`, and of `may` alone where that is given. One
 * that is gone already is passed over: a worker stopped on the way up.
 */
async function dropEmpty(folder, path, fs, { till = ".", may = null } = {}) {
	for (let parent = dirname(path); parent !== "." && parent !== till && (may === null || may.includes(parent)); parent = dirname(parent)) {
		if (!(await fs.rmdir(at(folder, parent)).then(() => true, (error) => error?.code === "ENOENT"))) return;
	}
}
const isWhole = (f) => f.was !== null && f.how !== "mode";

// ---- all of it ---------------------------------------------------------------------------------------------------------------------

/**
 * Write `set` into `folder`, for the digest a person confirmed (`lookAtSet`'s): `{ applied: true, kept?, left? }`, `{ stale: true, path? }` where
 * the folder or the set is another by now and nothing was touched, `{ undone: { why, path? }, left? }` where it was put back or never
 * begun, or `{ stuck: true }` where putting it back failed too, or another writing of this task is not finished, which `recover` goes
 * on with. `keeps` `{ limits }`: what of the person's own is written over is kept first. The journal stays until `clearJournal`.
 */
async function writeSet({ root, set, folder, expected, by = null, host, now, keeps = null, fs, umask }) {
	const dir = journalDirOf(root, set.item);
	const found = await readJournal(dir, fs);
	if (found !== null && found.done !== true) return { stuck: true };
	const look = await lookAtSet(set, folder, fs);
	if (look.digest !== expected || look.misfits.length > 0 || set.blocked.length > 0) return { stale: true, ...(look.misfits[0] && { path: look.misfits[0].path }) };
	({ folder, set } = look);
	const journal = {
		v: 1, way: set.way, item: set.item, id: set.id, digest: set.digest, by, at: now, state: "writing", host, pid: process.pid, folder, ino: String((await fs.stat(folder, { bigint: true })).ino),
		nonce: randomBytes(8).toString("hex"), files: set.files, touched: [], modes: {}, times: {}, made: [], dirs: { ...set.dirs }, may: set.may,
		...(look.stays.length > 0 && { stays: { files: look.stays.length, paths: look.stays.slice(0, FOLDER_LEFT_NAMED) } }),
	};
	const aside = asideOf(folder, journal.nonce);
	const before = (i) => join(dir, "before", String(i));
	// What takes a file away goes first, so a folder can stand where a file did, and one name of a file where another spelling of it did.
	const order = set.files.map((f, i) => i).sort((a, b) => Number(set.files[a].now !== null) - Number(set.files[b].now !== null));
	const todo = order.filter((i) => look.stands[i] === "fits");
	try {
		await fs.rm(dir, { recursive: true, force: true });
		await fs.mkdir(join(dir, "before"), { recursive: true, mode: 0o700 });
		// Named before the first copy of it, so whoever comes after a host that stopped knows which set was this one's.
		await writeJournal(dir, journal, fs);
		for (const i of todo) {
			const f = set.files[i];
			const parts = f.path.split("/").slice(0, -1);
			for (let k = 1; k <= parts.length; k += 1) {
				const path = parts.slice(0, k).join("/");
				const stat = await fs.lstat(at(folder, path)).catch(() => null);
				if (stat?.isDirectory()) journal.dirs[path] ??= stat.mode & 0o777;
				else if (f.now !== null && !journal.made.includes(path)) journal.made.push(path);
			}
			if (f.was === null) continue;
			const open = await openPlain(at(folder, f.path), fs);
			if (open === null) return { stale: true, path: f.path };
			try {
				journal.modes[i] = open.stat.mode & 0o777;
				journal.times[i] = open.stat.mtimeMs;
				const out = await fs.open(before(i), "wx", 0o600);
				try {
					if ((await digestOf(open.handle, (piece) => out.write(piece))).sha256 !== f.was.sha256) return { stale: true, path: f.path };
					await out.sync();
				} finally {
					await out.close();
				}
			} finally {
				await open.handle.close();
			}
		}
		if (keeps !== null) {
			const mine = await notCommitted({ folder, files: todo.map((i) => set.files[i]).filter((f) => f.was !== null), fs });
			const sizeOf = (files) => files.reduce((sum, f) => sum + (f.was?.size ?? 0), 0);
			if (sizeOf(mine) > keeps.limits.bytes) return { undone: { why: "not-kept" } };
			if (mine.length > 0) {
				// The committed files go along where there is room, so the way back is one step.
				const all = sizeOf(todo.map((i) => set.files[i])) <= keeps.limits.bytes;
				const files = todo.map((i) => [set.files[i], i, mine.includes(set.files[i])]).filter(([f, , own]) => own || f.was === null || all)
					.map(([f, i, own]) => (f.was === null ? { ...f, mode: null, mtimeMs: null } : { ...f, mode: journal.modes[i], mtimeMs: journal.times[i], ...(!own && { git: true }), from: before(i) }));
				await keepFiles({ root, item: set.item, id: set.id, at: now, files, dirs: journal.dirs, made: journal.made, fs });
				journal.kept = { id: set.id, files: mine.length, added: files.filter((f) => f.was === null).length, bytes: sizeOf(files), paths: mine.slice(0, FOLDER_KEPT_NAMED).map((f) => f.path) };
			}
		}
		await syncDir(join(dir, "before"), fs);
		// Named whole before the first is touched, so a host that stops at any moment after knows every file that may be half done.
		await writeJournal(dir, { ...journal, touched: todo }, fs);
		journal.touched = todo;
	} catch {
		// Not one file of the folder was touched: there is no room for what it holds, or no way to read it.
		return { undone: { why: keeps === null ? "write-failed" : "not-kept" }, id: set.id };
	}
	let path = null;
	try {
		await fs.mkdir(aside, { mode: 0o700 });
		for (const i of todo) {
			const f = set.files[i];
			path = f.path;
			const own = set.own(f);
			const mode = own?.mode ?? (f.was === null ? (f.now.exec ? 0o777 : 0o666) & ~umask : modeOf(journal.modes[i], f.now?.exec));
			const fresh = join(aside, `${i}.new`);
			if (f.now !== null && f.how !== "mode") await copyIn({ from: set.from(f), to: fresh, sha256: f.now.sha256, mode, mtimeMs: own?.mtimeMs ?? null, fs });
			// A folder that empties with this set makes room for a file of its name.
			if (f.was === null) for (const g of todo.filter((x) => set.files[x].path.startsWith(`${f.path}/`))) await dropEmpty(folder, set.files[g].path, fs, { till: dirname(f.path) });
			// Right before it: what stands there, under which name, and whether it is what was looked at.
			if (!isSide(await readFolderPath(folder, f.path, { fs }), f.was)) throw misfit("a file that changed since");
			const to = await roomFor(folder, f.path, journal.dirs, fs);
			if (f.how === "mode") await fs.chmod(to, mode);
			else {
				if (f.was !== null) await takeAside(to, join(aside, `${i}.old`), f.was, fs);
				if (f.now !== null && !(await nameIt(fresh, to, fs))) throw misfit("a file is there");
			}
		}
		// Whoever had one of them open may have saved in it until now, wherever its name went.
		for (const i of todo.filter((x) => isWhole(set.files[x]))) {
			path = set.files[i].path;
			const got = await readFile(join(aside, `${i}.old`), fs);
			if (got === null || !isSide(got, set.files[i].was)) throw misfit("a file that changed since");
		}
		path = null;
		for (const parent of new Set(todo.map((i) => dirname(at(folder, set.files[i].path))))) await syncDir(parent, fs);
		await writeJournal(dir, { ...journal, state: "written" }, fs);
	} catch (error) {
		return putBack({ root, journal, undone: { why: error?.code === "misfit" ? "changed" : "write-failed", ...(path !== null && { path }) }, fs });
	}
	return finish({ root, journal: { ...journal, state: "written" }, fs });
}

/** What a finished writing says of itself, for the task's record. */
const saidOf = ({ way, id, digest, by, kept, left, stays, since, done, state }) => ({ way, id, digest, ...(by && { by }), ...(since && { since }), ...(state === "written" && { ...(kept && { kept }), ...(stays && { stays }) }), ...(left && { left }), ...(done === true && { done: true }) });
const ofPerson = (path, got, from) => ({ path, how: "deleted", was: { sha256: got.sha256, size: got.size, exec: got.exec }, now: null, mode: got.mode, mtimeMs: got.mtimeMs, from });

/**
 * Keep `files` as what was left to the person (`journal.left`), under an id of the journal's own, once: what each held before, where something
 * else has its place now, or, `late`, what was saved in it last, where what was written stands. Throws where they cannot be.
 */
async function keepLeft({ root, journal, files, late = false, fs }) {
	if (journal.left) return;
	const id = journal.nonce;
	const there = await readKept(root, journal.item, id, { fs });
	if (there === null && files.length > 0) await keepFiles({ root, item: journal.item, id, at: journal.at, files, left: true, fs });
	const paths = (there?.files ?? files).map((f) => f.path);
	if (paths.length === 0) return;
	journal.left = { id, files: paths.length, paths: paths.slice(0, FOLDER_LEFT_NAMED), ...(late && { late }) };
	await writeJournal(journalDirOf(root, journal.item), journal, fs);
}

/** All of it is in: what was moved aside goes, and the folders it emptied. Told again after a host that stopped, it says the same. */
async function finish({ root, journal, fs }) {
	const aside = asideOf(journal.folder, journal.nonce);
	try {
		const late = [];
		for (const i of journal.touched.filter((x) => isWhole(journal.files[x]))) {
			const old = join(aside, `${i}.old`);
			const got = await readFile(old, fs);
			// Saved in through a file that was still open, after the last look: the person's, and kept.
			if (got !== null && !isSide(got, journal.files[i].was)) late.push(ofPerson(journal.files[i].path, got, old));
		}
		await keepLeft({ root, journal, files: late, late: true, fs });
		await fs.rm(aside, { recursive: true, force: true });
	} catch {
		return { stuck: true };
	}
	// A folder it emptied goes too, as it would with git. Nothing hangs on it: the set is in.
	for (const i of journal.touched.filter((x) => journal.files[x].now === null)) await dropEmpty(journal.folder, journal.files[i].path, fs, { may: journal.may });
	return { applied: true, ...saidOf(journal) };
}

/** What says that a folder is no empty one, or not there. */
const NOT_EMPTY = new Set(["ENOTEMPTY", "EEXIST", "ENOENT", "ENOTDIR"]);
/** Take away a folder this writing made, while nothing is in it. Where a file of the person's has its place there, any other word of the disk's is asked again, and is no end of it: throws, so it is tried once more at the next look. */
async function unmake(path, needed, fs) {
	for (const wait of needed ? [20, 100, 400, null] : [null]) {
		try {
			return void (await fs.rmdir(path));
		} catch (error) {
			if (!needed || NOT_EMPTY.has(error?.code)) return;
			if (wait === null) throw error;
			await new Promise((resolve) => setTimeout(resolve, wait));
		}
	}
}

/**
 * Put the folder back as the journal has it and write that down: `{ undone, left? }`, or `{ stuck: true }`, with the journal as it was, where
 * that failed. A file that holds what the set made of it gets back the very one that was moved aside; one that was not there is taken
 * away; one a person changed since is theirs, and what it held before is kept for them. What was written comes out first, then the
 * folders made for it, and what was taken away comes back last, when there is room for it.
 */
async function putBack({ root, journal, undone, fs }) {
	const { folder, files, touched } = journal;
	const dir = journalDirOf(root, journal.item);
	const aside = asideOf(folder, journal.nonce);
	const left = [];
	const keep = (i, got, from) => void left.push(ofPerson(files[i].path, got, from));
	const copy = (i) => [{ ...files[i].was, mode: journal.modes[i], mtimeMs: journal.times[i] }, join(dir, "before", String(i))];
	try {
		// Another folder at the same path, an empty mount point say, is not the one that was written in.
		if (touched.length > 0 && String((await fs.stat(folder, { bigint: true })).ino) !== journal.ino) return { stuck: true, undone };
		// What was moved aside and is not there any more was taken by someone else: then the store's copies are all there is.
		const lost = (await fs.lstat(aside).catch(() => null)) === null;
		const one = async (i) => {
			const f = files[i];
			const [old, fresh, out] = [join(aside, `${i}.old`), join(aside, `${i}.new`), join(aside, `${i}.out`)];
			if (f.how === "mode") {
				// The run bit is all that was changed of it, whatever was saved in it since.
				const now = await readFolderPath(folder, f.path, { fs });
				if (now.kind === "file" && now.exec === f.now.exec) await fs.chmod(at(folder, f.path), now.sha256 === f.was.sha256 ? journal.modes[i] : modeOf(now.mode, f.was.exec));
				return;
			}
			await fs.rm(fresh, { force: true });
			// What an undoing that stopped had in hand: the set's own file on its way out, or, where that could not be told, the person's.
			const inHand = await readFile(out, fs);
			if (inHand !== null && !isSide(inHand, f.now) && !(await nameIt(out, await roomFor(folder, f.path, journal.dirs, fs), fs))) keep(i, inHand, out);
			else await fs.rm(out, { force: true });
			const own = await readFile(old, fs);
			// Not a plain file, and nobody has its name any more: for a person to look at, never for this to clear.
			if (own === null && (await fs.lstat(old).catch(() => null)) !== null) throw new Error("something that is no file was moved aside");
			let now = await readFolderPath(folder, f.path, { fs });
			// It never left, or it is back already.
			if (isSide(now, own ?? f.was)) return;
			if (f.now !== null && isSide(now, f.now)) {
				const to = at(folder, f.path);
				await fs.rename(to, out);
				const got = await readFile(out, fs);
				if (got !== null && isSide(got, f.now)) {
					await fs.rm(out);
					now = { kind: "none" };
				} else {
					// Someone saved this very moment.
					now = got ?? { kind: "special" };
					if (!(await nameIt(out, to, fs)) && got !== null) keep(i, got, out);
				}
			}
			if (f.was === null) return;
			if (now.kind === "none") {
				const to = await roomFor(folder, f.path, journal.dirs, fs);
				if (own === null) {
					if (lost) await fs.mkdir(aside, { recursive: true, mode: 0o700 });
					const [was, from] = copy(i);
					await copyIn({ from, to: fresh, sha256: was.sha256, mode: was.mode, mtimeMs: was.mtimeMs, fs });
				}
				if (await nameIt(own === null ? fresh : old, to, fs)) return;
			}
			if (own !== null) keep(i, own, old);
			else if (lost) keep(i, ...copy(i));
		};
		const back = [...touched].reverse();
		if (!journal.left) {
			for (const i of back.filter((x) => files[x].now !== null)) await one(i);
			const places = back.filter((x) => files[x].was !== null).map((x) => files[x].path);
			for (const path of [...journal.made].reverse()) await unmake(at(folder, path), places.some((p) => path === p || path.startsWith(`${p}/`)), fs);
			for (const i of back.filter((x) => files[x].now === null)) await one(i);
		}
		await keepLeft({ root, journal, files: left, fs });
		await fs.rm(aside, { recursive: true, force: true });
		for (const parent of new Set(touched.map((i) => dirname(at(folder, files[i].path))))) await syncDir(parent, fs);
		await writeJournal(dir, { ...journal, state: "undone", undone }, fs);
	} catch {
		return { stuck: true, undone };
	}
	return { undone, ...saidOf(journal) };
}

/**
 * Write the change of `item` into `folder` (`writeSet`), for the digest `by` confirmed (`lookAtChange`'s), with what of their own it writes
 * over kept first, as of `now`. `umask` is this process's own file mask, for what is new in the folder: handed in, never read here (issue #1611).
 */
export async function applyChange({ root, item, folder, expected, by, host = "worker", now = Date.now(), fs = nodeFsp, umask, limits = FOLDER_KEPT_LIMITS }) {
	const mask = knownUmask(umask);
	const set = await changeSet({ root, item, fs });
	return set === null ? { stale: true } : writeSet({ root, set, folder, expected, by, host, now, keeps: { limits }, fs, umask: mask });
}

/** Put back what an Apply of `item` kept under `id`, for the digest `by` confirmed (`lookAtKept`'s). */
export async function putKeptBack({ root, item, id, folder, expected, by, host = "worker", now = Date.now(), fs = nodeFsp, umask }) {
	const mask = knownUmask(umask);
	const set = await keptSet({ root, item, id, fs });
	return set === null ? { stale: true } : writeSet({ root, set, folder, expected, by, host, now, fs, umask: mask });
}

const alive = (pid) => {
	try {
		return process.kill(pid, 0);
	} catch (error) {
		return error?.code === "EPERM";
	}
};
/**
 * What the last writing for this host's task `item` came to, whatever its record says: `{ applied: true, ... }` where every file was in,
 * `{ undone, ... }` where the folder was put back (now, if it was not), both with `way`, `id`, `digest` and, once written down, `done`;
 * `{ stuck: true }` where that still fails; `{ theirs: true }` while another worker of this machine, or another machine, is at it; null where
 * there was none.
 */
export async function recover({ root, item, host = "worker", now = Date.now(), fs = nodeFsp }) {
	const journal = await readJournal(journalDirOf(root, item), fs);
	if (journal === null) return null;
	if (journal.state === "unread") return { stuck: true };
	if (journal.done) return { applied: true, ...saidOf(journal) };
	const since = now - journal.writtenAt;
	if (journal.host !== host ? since < OTHERS_MS : journal.pid !== process.pid && alive(journal.pid) && since < THEIRS_MS) return { theirs: true };
	if (journal.state === "undone") return { undone: journal.undone, ...saidOf(journal) };
	if (journal.state === "written") return finish({ root, journal, fs });
	return putBack({ root, journal, undone: { why: "host-stopped" }, fs });
}

/**
 * The journal's work is written down in the task's record. One that is in leaves its receipt; one that is not leaves nothing here. What was
 * kept for it stays either way: that goes by its days alone (folder-kept.mjs), which began at `since`.
 */
export async function clearJournal({ root, item, since, fs = nodeFsp }) {
	const dir = journalDirOf(root, item);
	const journal = await readJournal(dir, fs);
	if (journal === null) return void (await fs.rm(dir, { recursive: true, force: true }));
	// Never one whose files may be half written: only `recover` ends that.
	if (journal.done || journal.state === "unread" || (journal.state === "writing" && journal.touched.length > 0)) return;
	if (journal.state === "written") {
		await writeJournal(dir, { v: 1, item, at: journal.at, state: "written", ...saidOf({ ...journal, since }), done: true }, fs);
		return void (await fs.rm(join(dir, "before"), { recursive: true, force: true }));
	}
	await fs.rm(dir, { recursive: true, force: true });
}

/** The tasks whose last writing nobody was told of yet, whatever it came to. */
export async function journalsOpen(root, { fs = nodeFsp } = {}) {
	const open = [];
	for (const item of await journalsOf(root, { fs })) if ((await readJournal(journalDirOf(root, item), fs))?.done !== true) open.push(item);
	return open;
}

/** Take away the receipts older than `ms`. Nothing that is not finished goes. */
export async function sweepJournals({ root, now, ms, fs = nodeFsp }) {
	for (const item of await journalsOf(root, { fs })) {
		const journal = await readJournal(journalDirOf(root, item), fs);
		if (journal?.done === true && now - journal.at > ms) await fs.rm(journalDirOf(root, item), { recursive: true, force: true });
	}
}
