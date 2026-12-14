/**
 * A folder's files as they are on the disk (issue #1358, `DES-FOLDER-TASK`): what a task's run started from, what it left, and
 * what the person's folder holds now are each read by this one walk, and judged by the bytes.
 *
 * NO GIT AND NO LINK. The tree a run leaves is the agent's, every name and every kind of file in it, and this runs on the host. Each
 * name is `lstat`ed, each file opened `O_NOFOLLOW` and held by `fstat` to the one that was listed, a link is noted and never
 * followed, a FIFO or a device never opened, and what a folder's git config, attributes or hooks say is never read
 * (workspace-checkpoint.mjs has the argument at length; the path rules are its own, checkpoint-paths.mjs).
 *
 * `.git` at the top is the clone's or the folder's own and is left out. Any other is a repository inside the folder, which is
 * noted and not entered.
 */
import { createHash } from "node:crypto";
import { constants as FS } from "node:fs";
import * as nodeFsp from "node:fs/promises";
import { join } from "node:path";
import { foldCase, isDotGitSegment, MAX_DEPTH, MAX_PATH_BYTES, validSegment } from "./checkpoint-paths.mjs";

export const FOLDER_TREE_LIMITS = Object.freeze({ files: 200_000, bytes: 4 * 1024 ** 3 });
const CHUNK = 1024 * 1024;
export const READ_ONLY = FS.O_RDONLY | FS.O_NOFOLLOW | (FS.O_NONBLOCK ?? 0);

/** A file opened for reading with no link followed at its last part, and only where it is a plain file. `{ handle, stat }` or null. */
export async function openPlain(path, fs = nodeFsp) {
	let handle;
	try {
		handle = await fs.open(path, READ_ONLY);
	} catch (error) {
		if (["ENOENT", "ENOTDIR", "ELOOP", "EISDIR", "ENXIO"].includes(error?.code)) return null;
		throw error;
	}
	const stat = await handle.stat();
	if (stat.isFile()) return { handle, stat };
	await handle.close();
	return null;
}

/** The sha256 of an open file's bytes, read in pieces, each handed to `each` too. */
export async function digestOf(handle, each = null) {
	const hash = createHash("sha256");
	const buffer = Buffer.allocUnsafe(CHUNK);
	let at = 0;
	for (;;) {
		const { bytesRead } = await handle.read(buffer, 0, CHUNK, at);
		if (bytesRead === 0) return { sha256: hash.digest("hex"), size: at };
		const piece = buffer.subarray(0, bytesRead);
		hash.update(piece);
		if (each !== null) await each(Buffer.from(piece));
		at += bytesRead;
	}
}

/** Whether a file may be run by its owner: the one thing of a mode a task carries over. */
export const isExec = (stat) => (Number(stat.mode) & 0o100) !== 0;

/**
 * Every file under `root`: `{ entries }`, a Map of its path to `{ kind: "file", sha256, size, exec }`, `{ kind: "link", to }`,
 * `{ kind: "git" }` for a repository inside it, `{ kind: "special" }` or `{ kind: "name" }` for a name no folder should get; or
 * `{ over: "too-many" | "too-large" }`. `only`, where given, says which files are read, by path and size (the rest are noted with
 * a `sha256` of null, and count as no bytes). `skip(rows)`, where given, is asked once for each level of folders which of `{ path, dir }` are left out, with all
 * that is in them: they are not entered, not read and not counted.
 */
export async function readFolderTree(root, { fs = nodeFsp, limits = FOLDER_TREE_LIMITS, only = null, skip = null } = {}) {
	const entries = new Map();
	let level = [{ dir: root, rel: "" }];
	let total = 0;
	for (let depth = 0; level.length > 0; depth += 1) {
		const rows = [];
		for (const { dir, rel } of level) {
			for (const raw of await fs.readdir(dir, { encoding: "buffer" })) {
				const name = raw.toString("utf8");
				if (rel === "" && name === ".git") continue;
				rows.push({ raw, name, dir, rel, path: rel === "" ? name : `${rel}/${name}`, plain: validSegment(raw) && !isDotGitSegment(raw) });
			}
		}
		const asked = skip === null ? [] : await Promise.all(rows.filter((r) => r.plain).map(async (r) => ({ path: r.path, dir: (await fs.lstat(join(r.dir, r.name))).isDirectory() })));
		const out = skip === null ? new Set() : await skip(asked);
		level = [];
		for (const { raw, name, dir, rel, path } of rows) {
			if (out.has(path)) continue;
			if (entries.size >= limits.files) return { over: "too-many" };
			// Never joined and opened by a name that is not what it decodes to.
			if (!validSegment(raw) || Buffer.byteLength(path) > MAX_PATH_BYTES || depth >= MAX_DEPTH) {
				entries.set(path, { kind: "name" });
				continue;
			}
			if (isDotGitSegment(raw)) {
				entries.set(rel === "" ? name : rel, { kind: "git" });
				continue;
			}
			const abs = join(dir, name);
			const stat = await fs.lstat(abs);
			if (stat.isDirectory()) level.push({ dir: abs, rel: path });
			else if (stat.isSymbolicLink()) entries.set(path, { kind: "link", to: createHash("sha256").update(await fs.readlink(abs, { encoding: "buffer" })).digest("hex") });
			else if (!stat.isFile()) entries.set(path, { kind: "special" });
			else if (only !== null && !only(path, stat.size)) entries.set(path, { kind: "file", sha256: null, size: stat.size, exec: isExec(stat) });
			else {
				total += stat.size;
				if (total > limits.bytes) return { over: "too-large" };
				const open = await openPlain(abs, fs);
				if (open === null || open.stat.ino !== stat.ino || open.stat.dev !== stat.dev) {
					await open?.handle.close();
					throw Object.assign(new Error("a folder that changed while it was read"), { code: "changed" });
				}
				try {
					entries.set(path, { kind: "file", ...(await digestOf(open.handle)), exec: isExec(open.stat) });
				} finally {
					await open.handle.close();
				}
			}
		}
	}
	return { entries };
}

/**
 * The name under which `dir` holds what answers to `name`: `name` itself, or the other spelling a disk takes for it (capitals, an accent
 * written in two ways). The folder's own listing says which, so it is the disk that is asked and no rule of ours. Null where neither is.
 */
async function nameThere(dir, name, stat, names, fs) {
	if (!names.has(dir)) names.set(dir, new Set(await fs.readdir(dir)));
	const there = names.get(dir);
	if (there.has(name)) return name;
	const same = [];
	for (const other of [...there].sort((a, b) => Number(foldCase(b) === foldCase(name)) - Number(foldCase(a) === foldCase(name)))) {
		const s = await fs.lstat(join(dir, other)).catch(() => null);
		if (s !== null && s.ino === stat.ino && s.dev === stat.dev) same.push(other);
		if (same.length > 0) break;
	}
	return same[0] ?? null;
}

/**
 * One path of a person's folder as it is now, with no link followed on the way: `{ kind: "none" }`, `{ kind: "file", sha256, size,
 * exec, mode, mtimeMs }`, `{ kind: "dir" }`, or `{ kind: "link" | "git" | "special", at }` with the part of the path that is one. A path
 * through a repository inside the folder is that repository's and no one else's. `{ kind: "other", at, real }` where the disk has a
 * file under another spelling of that part: `real` the path it is there under, null for a folder on the way. `names` keeps the
 * folder's listings over several paths of one look.
 */
export async function readFolderPath(root, path, { fs = nodeFsp, digest = true, names = new Map() } = {}) {
	const parts = path.split("/");
	let abs = root;
	for (let i = 0; i < parts.length; i += 1) {
		abs = join(abs, parts[i]);
		const at = parts.slice(0, i + 1).join("/");
		const stat = await fs.lstat(abs).catch((error) => {
			if (["ENOENT", "ENOTDIR"].includes(error?.code)) return null;
			throw error;
		});
		if (stat === null) return { kind: "none" };
		const last = i === parts.length - 1;
		const dir = join(root, ...parts.slice(0, i));
		const name = await nameThere(dir, parts[i], stat, names, fs);
		if (name === null) return { kind: "none" };
		if (name !== parts[i]) return { kind: "other", at, real: last ? [...parts.slice(0, i), name].join("/") : null };
		if (stat.isSymbolicLink()) return { kind: "link", at };
		if (stat.isDirectory()) {
			const inner = await fs.lstat(join(abs, ".git")).catch((error) => {
				if (error?.code === "ENOENT") return null;
				throw error;
			});
			if (inner !== null) return { kind: "git", at };
			if (last) return { kind: "dir" };
			continue;
		}
		// A file where the path needs a folder: what stands there is that file, and the path is not there.
		if (!last) return { kind: stat.isFile() ? "under-file" : "special", at };
		if (!stat.isFile()) return { kind: "special", at };
		if (!digest) return { kind: "file", exec: isExec(stat), mode: stat.mode & 0o777, mtimeMs: stat.mtimeMs, size: stat.size };
		const open = await openPlain(abs, fs);
		if (open === null || open.stat.ino !== stat.ino) {
			await open?.handle.close();
			return { kind: "special", at };
		}
		try {
			return { kind: "file", ...(await digestOf(open.handle)), exec: isExec(open.stat), mode: open.stat.mode & 0o777, mtimeMs: open.stat.mtimeMs };
		} finally {
			await open.handle.close();
		}
	}
	return { kind: "dir" };
}

/**
 * What became of the files of `start` (`readFolderTree`'s entries) under `root`, and nothing of what came beside them: for a folder that holds
 * more names than can be read. Entries as `readFolderTree` has them, a file of another size than before with a `sha256` of null.
 */
export async function readKnownTree(root, start, { fs = nodeFsp } = {}) {
	const entries = new Map();
	const names = new Map();
	for (const [path, was] of start) {
		// A name nothing is opened by was not judged before either.
		if (was.kind === "name") {
			entries.set(path, was);
			continue;
		}
		const now = await readFolderPath(root, path, { fs, digest: false, names });
		if (now.kind === "file") entries.set(path, { kind: "file", sha256: was.kind === "file" && now.size === was.size ? (await readFolderPath(root, path, { fs, names })).sha256 ?? null : null, size: now.size, exec: now.exec });
		else if (now.kind === "link") entries.set(path, { kind: "link", to: now.at === path ? createHash("sha256").update(await fs.readlink(join(root, ...path.split("/")), { encoding: "buffer" })).digest("hex") : "" });
		else if (now.kind === "git" || now.kind === "special") entries.set(path, { kind: now.kind });
	}
	return { entries };
}
