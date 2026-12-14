/**
 * What Apply keeps of a person's own work before it writes (issue #1358, `DES-FOLDER-TASK`). Git brings back what was committed and
 * nothing else, so every file Apply replaces, deletes or changes the mode of, and that is not in the folder's last commit as it
 * stands, is copied first: byte for byte, with its mode and its time. No copy, no Apply.
 *
 * THE SET IS THE WHOLE WAY BACK. Beside those it holds the rest of what that Apply did: the committed files it changed, where there is room,
 * and the names of the new ones. Put back, the folder is as it was before the Apply. A way back for half of it would leave pi's part in
 * the committed files, and the `git checkout` that takes that out would take the person's uncommitted work with it.
 *
 *   <store>/.kept/<project>-<number>/<id>/kept.json   what was kept, and how Apply left each file
 *   <store>/.kept/<project>-<number>/<id>/<i>         the bytes of file i
 *
 * LEFT TO THE PERSON. A set with `left` is of another kind: someone saved in a file while it was written and then put back, so what they saved
 * stands and what the file held before is here, for them to look at. Nothing puts it back by itself.
 *
 * ONLY ITS SEVEN DAYS TAKE A SET, and `sweepKept` is the one place that does. Not a task that is dropped, closed or run again, not a project
 * that goes, not a Valkey that lost the task, and not an Apply that was undone: whether the folder holds it all again is for a person to
 * find out, not for this to conclude. So a task's record can keep a set longer, and never less long.
 *
 * ONE TIME, FOR THE PAGE AND THE SWEEP. A machine may be off for days between the writing and the telling, and its clock may be wrong. So the
 * days begin when the person is told: that time is written into the set first (`keepFrom`), and then into the task's record, whose page says the
 * day. While that has not been done the set's journal is open, and no sweep takes a set of a task with an open journal.
 *
 * BESIDE THE CHANGE, NEVER IN IT. A change's own folder is replaced by the next run and goes when its task is done. A set is on the
 * folder's machine alone, for its worker's account: no key, no queue and no log line holds a name or a byte of it.
 *
 * WHAT CANNOT BE TOLD IS KEPT. Where git does not answer, or says anything but the same bytes and the same run bit, the file is
 * taken for the person's own. A filter or a line ending that git would convert makes a copy too many, never one too few. And git has a file
 * where it gives it: the last commit is read by what it names (`makeCommitGit`), down to the bytes of each file that is written over on its word.
 */
import { createHash, randomBytes } from "node:crypto";
import * as nodeFsp from "node:fs/promises";
import { join } from "node:path";
import { validPath } from "./checkpoint-paths.mjs";
import { changeDigest } from "./folder-change.mjs";
import { headOf } from "./folder-git.mjs";
import { FOLDER_FILE_HOW, FOLDER_KEPT_MS } from "./folder-tasks.mjs";
import { digestOf, openPlain } from "./folder-tree.mjs";
import { OBJECT_MISSING, makeCommitGit } from "./git-hardening.mjs";
import { localItemOf, localShort } from "./local-item.mjs";

export const FOLDER_KEPT_STORE = ".kept";
/** The most that is copied for one Apply: as much uncommitted work as a copy of the folder takes (folder-clone.mjs). */
export const FOLDER_KEPT_LIMITS = Object.freeze({ bytes: 512 * 1024 ** 2 });
/** How much longer than its seven days a set stays on the disk, so a clock a little off never takes it early. */
const GRACE_MS = 60 * 60_000;
const SCRATCH_MS = 24 * 60 * 60_000;
const MANIFEST_MAX_BYTES = 4 * 1024 * 1024;
/** Each listing goes down from the root for every name in it, and is bounded as a whole. */
const PATHS_AT_ONCE = 20;
/** The largest file that is taken on git's word, since it is read whole to know that git gives it: a larger one is copied. */
const GIVEN_MAX_BYTES = 128 * 1024 * 1024;
/** One reading of the last commit, all of it. Past it every file is the person's own. */
const COMMIT_MS = 30_000;
const ID = /^[a-f0-9]{16}$/;
const SHA = /^[a-f0-9]{64}$/;
const isMode = (v) => Number.isInteger(v) && v >= 0 && v <= 0o777;
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

export const newKeptId = () => randomBytes(8).toString("hex");
/** A set's folder in this host's store, by the task's own name and the set's id and nothing else, or null. */
export function keptDirOf(root, item, id) {
	const short = localShort(item);
	return short === null || !ID.test(id ?? "") ? null : join(root, FOLDER_KEPT_STORE, short, id);
}

const commitGit = makeCommitGit({ timeoutMs: COMMIT_MS });
/** `run(git, sha)` over one reading of the folder's last commit. Throws where there is none to read. */
async function overLastCommit(folder, git, run) {
	const sha = await headOf(folder);
	if (sha === null) throw Object.assign(new Error("the folder's last commit could not be read"), { code: "no-commit" });
	return git.reading(folder, (one) => run((args, options) => one(folder, args, options), sha));
}
/** What the commit has at `paths`: a Map of path to `{ exec, oid }`. */
async function listed(git, sha, paths) {
	const there = new Map();
	for (let i = 0; i < paths.length; i += PATHS_AT_ONCE) {
		for (const row of (await git(["ls-tree", "-z", sha, "--", ...paths.slice(i, i + PATHS_AT_ONCE)])).split("\0")) {
			const m = /^(100644|100755) blob ([a-f0-9]{40}|[a-f0-9]{64})\t([^]+)$/.exec(row);
			if (m !== null) there.set(m[3], { exec: m[1] === "100755", oid: m[2] });
		}
	}
	return there;
}
/** What the folder's last commit has at `paths`, or null where that cannot be told. */
export const committed = (folder, paths, { git = commitGit } = {}) => overLastCommit(folder, git, (one, sha) => listed(one, sha, paths)).catch(() => null);

/** Whether the file at `path` holds the bytes git knows as `oid`, and git gives them: what it gives is held to that id. */
async function gitHas(git, path, oid, fs) {
	const open = await openPlain(path, fs).catch(() => null);
	if (open === null) return false;
	try {
		if (open.stat.size > GIVEN_MAX_BYTES) return false;
		const hash = createHash(oid.length === 64 ? "sha256" : "sha1").update(`blob ${open.stat.size}\0`);
		const { size } = await digestOf(open.handle, (piece) => void hash.update(piece));
		if (size !== open.stat.size || hash.digest("hex") !== oid) return false;
	} catch {
		return false;
	} finally {
		await open.handle.close();
	}
	try {
		await git(["cat-file", "blob", oid], { raw: true, maxBuffer: GIVEN_MAX_BYTES });
		return true;
	} catch (error) {
		if (error?.code === OBJECT_MISSING) return false;
		throw error;
	}
}

/**
 * The ones of `files` (`{ path, was }`, as the folder holds them now) that git could not bring back: not in the last commit, or there
 * with other bytes or another run bit, or named there and not to be had. All of them where the commit could not be read.
 */
export async function notCommitted({ folder, files, fs = nodeFsp, git = commitGit }) {
	if (files.length === 0) return [];
	return overLastCommit(folder, git, async (one, sha) => {
		const there = await listed(one, sha, files.map((f) => f.path));
		const mine = [];
		for (const f of files) {
			const known = there.get(f.path);
			if (known === undefined || known.exec !== f.was.exec || !(await gitHas(one, join(folder, ...f.path.split("/")), known.oid, fs))) mine.push(f);
		}
		return mine;
	}).catch(() => [...files]);
}

/** A folder's own list of names on the disk too, where the system can: a kill loses nothing without it, a power cut could. */
export async function syncDir(dir, fs) {
	const open = await fs.open(dir, "r").catch(() => null);
	await open?.sync().catch(() => {});
	await open?.close().catch(() => {});
}

/**
 * Keep `files`, each `{ path, how, was, now, mode, mtimeMs, git?, from }`, `from` a whole copy of its bytes and `git` true for one that was
 * committed; a new one of the Apply's has `was`, `mode` and `mtimeMs` null and no bytes. Of `dirs`, modes of folders by path, the ones above
 * them, and `made`, the folders the Apply made. The set is under its name only once all of it is on the disk. Throws where any of it
 * could not be kept.
 */
export async function keepFiles({ root, item, id, at, files, dirs = {}, made = [], left = false, fs = nodeFsp }) {
	const dir = keptDirOf(root, item, id);
	if (dir === null) throw Object.assign(new Error("a kept set with no name"), { code: "invalid" });
	const beside = join(root, FOLDER_KEPT_STORE, localShort(item), `.new-${id}`);
	// What a worker that stopped left of this very set.
	await fs.rm(beside, { recursive: true, force: true });
	try {
		await fillSet({ beside, dir, item, id, at, files, dirs, made, left, fs });
	} catch (error) {
		// Half a set keeps nothing, and what it was made from is where it was: on a full disk it is only in the way.
		await fs.rm(beside, { recursive: true, force: true }).catch(() => {});
		throw error;
	}
}
async function fillSet({ beside, dir, item, id, at, files, dirs, made, left, fs }) {
	await fs.mkdir(beside, { recursive: true, mode: 0o700 });
	for (const [i, f] of files.entries()) {
		if (f.was === null) continue;
		const to = join(beside, String(i));
		const source = await openPlain(f.from, fs);
		if (source === null) throw Object.assign(new Error("a copy that is gone"), { code: "kept-gone" });
		try {
			const out = await fs.open(to, "wx", 0o600);
			try {
				const got = await digestOf(source.handle, (piece) => out.write(piece));
				if (got.sha256 !== f.was.sha256) throw Object.assign(new Error("a copy that is not what it was"), { code: "kept-changed" });
				await out.utimes(f.mtimeMs / 1000, f.mtimeMs / 1000);
				await out.sync();
			} finally {
				await out.close();
			}
		} finally {
			await source.handle.close();
		}
	}
	const kept = files.map(({ path, how, was, now, mode, mtimeMs, git }) => ({ path, how, was, now, mode, mtimeMs, ...(git === true && { git: true }) }));
	const above = Object.fromEntries(Object.entries(dirs).filter(([dir]) => files.some((f) => f.path.startsWith(`${dir}/`))));
	const text = JSON.stringify({ v: 1, item, id, at, ...(left && { left: true }), digest: changeDigest(kept), files: kept, dirs: above, made });
	if (keptOfText(text) === null) throw Object.assign(new Error("a kept set that does not read back"), { code: "invalid" });
	const out = await fs.open(join(beside, "kept.json"), "wx", 0o600);
	try {
		await out.writeFile(text);
		await out.sync();
	} finally {
		await out.close();
	}
	await syncDir(beside, fs);
	await fs.rename(beside, dir);
	await syncDir(join(dir, ".."), fs);
}

/** A kept set read back through its closed fields, or null: what goes into a folder is never what a file merely says. */
export function keptOfText(text) {
	let k;
	try {
		k = JSON.parse(text);
	} catch {
		return null;
	}
	if (!isObject(k) || k.v !== 1 || localShort(k.item) === null || !ID.test(k.id ?? "") || !Number.isFinite(k.at) || !Array.isArray(k.files) || k.files.length === 0 || !isObject(k.dirs) || !Array.isArray(k.made) || !k.made.every((path) => typeof path === "string" && validPath(path))) return null;
	const dirs = Object.entries(k.dirs);
	if (dirs.some(([path, mode]) => !validPath(path) || !isMode(mode))) return null;
	const side = (s) => isObject(s) && SHA.test(s.sha256 ?? "") && Number.isSafeInteger(s.size) && s.size >= 0 && typeof s.exec === "boolean";
	const seen = new Set();
	const files = [];
	for (const f of k.files) {
		if (!isObject(f) || typeof f.path !== "string" || !validPath(f.path) || seen.has(f.path) || !FOLDER_FILE_HOW.includes(f.how)) return null;
		if (f.how === "added" ? f.was !== null || f.mode !== null || f.mtimeMs !== null : !side(f.was)) return null;
		if (f.how === "deleted" ? f.now !== null : !side(f.now)) return null;
		if (f.how === "mode" && (f.was.sha256 !== f.now.sha256 || f.was.exec === f.now.exec)) return null;
		if (f.was !== null && (!isMode(f.mode) || ((f.mode & 0o100) !== 0) !== f.was.exec || !Number.isFinite(f.mtimeMs))) return null;
		seen.add(f.path);
		files.push({ path: f.path, how: f.how, was: f.was, now: f.now, mode: f.mode, mtimeMs: f.mtimeMs, ...(f.git === true && { git: true }) });
	}
	return k.digest === changeDigest(files) ? { item: k.item, id: k.id, at: k.at, left: k.left === true, digest: k.digest, files, dirs: Object.fromEntries(dirs), made: k.made } : null;
}

/** This host's kept set, or null where there is none or it does not read as one. */
export async function readKept(root, item, id, { fs = nodeFsp } = {}) {
	const dir = keptDirOf(root, item, id);
	const open = dir === null ? null : await openPlain(join(dir, "kept.json"), fs);
	if (open === null) return null;
	try {
		const kept = open.stat.size > MANIFEST_MAX_BYTES ? null : keptOfText(await open.handle.readFile("utf8"));
		return kept?.item === item && kept.id === id ? kept : null;
	} finally {
		await open.handle.close();
	}
}

/** Let the seven days of a set begin at `at`, where they began sooner. Throws where that could not be written: then nobody is to be told of a later day. */
export async function keepFrom(root, item, id, at, { fs = nodeFsp } = {}) {
	const kept = await readKept(root, item, id, { fs });
	if (kept === null || kept.at >= at) return;
	const path = join(keptDirOf(root, item, id), "kept.json");
	const text = JSON.stringify({ ...JSON.parse(await fs.readFile(path, "utf8")), at });
	if (keptOfText(text) === null) throw Object.assign(new Error("a kept set that does not read back"), { code: "invalid" });
	const out = await fs.open(`${path}.next`, "w", 0o600);
	try {
		await out.writeFile(text);
		await out.sync();
	} finally {
		await out.close();
	}
	await fs.rename(`${path}.next`, path);
	await syncDir(join(path, ".."), fs);
}

/**
 * Take away what is kept no longer: a set past its seven days, and what a worker that stopped left half made. `now` is a time that has
 * surely come. `busy(item, id)` whether that set is being put back this moment, or its task's last writing is not told yet, which leaves it for
 * another look; `told(item, id)` the time the task's record counts it from, where it has it: the later of the two holds. The items it took a set of.
 */
export async function sweepKept({ root, now, busy = () => false, told = () => 0, fs = nodeFsp }) {
	const top = join(root, FOLDER_KEPT_STORE);
	const gone = [];
	for (const name of await fs.readdir(top).catch(() => [])) {
		const at = /^([a-z0-9][a-z0-9-]{0,31})-([1-9][0-9]{0,9})$/.exec(name);
		const item = at === null ? null : localItemOf(at[1], at[2]);
		if (item === null) continue;
		for (const id of await fs.readdir(join(top, name)).catch(() => [])) {
			const path = join(top, name, id);
			const stat = await fs.stat(path).catch(() => null);
			if (stat === null) continue;
			const half = /^\.new-[a-f0-9]{16}$/.test(id);
			if (!half && !ID.test(id)) continue;
			if (!half && busy(item, id)) continue;
			// One that does not read goes by the disk's own time for it.
			const since = half ? stat.mtimeMs : Math.max((await readKept(root, item, id, { fs }).catch(() => null))?.at ?? stat.mtimeMs, told(item, id));
			if (now - since <= (half ? SCRATCH_MS : FOLDER_KEPT_MS + GRACE_MS)) continue;
			await fs.rm(path, { recursive: true, force: true });
			if (!half) gone.push(item);
		}
		await fs.rmdir(join(top, name)).catch(() => {});
	}
	return gone;
}
