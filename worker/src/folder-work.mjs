/**
 * What of a person's uncommitted work goes along in the copy a task's run works on, and what stays (issue #1358, `DES-FOLDER-TASK`). One
 * answer for the form, the preview and the copy itself, so what a person reads is what is copied.
 *
 * WHAT GIT LEAVES OUT STAYS OUT, by every list git itself goes by: the folder's `.gitignore` files, its `info/exclude`, which a linked
 * worktree shares with its repository, and the person's own (`core.excludesFile`, or git's default place for it). A list that is
 * there and cannot be read is no empty list: then nothing is copied at all.
 *
 * AND SO DOES WHAT HOLDS SECRETS BY ITS NAME (repository-secrets.mjs), ignored or not, a file the person told git not to look at
 * (`skip-worktree`, `assume-unchanged`), a link, a device, a repository of its own, and a file the disk has under another spelling of its
 * name. Each of those is named beside what goes along. Where the last commit has the file, the copy has it as it is there (`committed`): what
 * stays out is what was changed in it.
 *
 * WHAT GOES IS WHAT WAS SHOWN. The preview says a digest of every file that goes along, its name, its run bit and its bytes (`exact`), and
 * the copy is held to it by what it did copy: a file that came or changed in between is not taken, and the person looks again.
 *
 * A file a sparse checkout leaves out of the folder is not a deleted one: the copy has it as the last commit does.
 */
import { createHash } from "node:crypto";
import * as nodeFsp from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { validPath } from "./checkpoint-paths.mjs";
import { askFolder } from "./folder-git.mjs";
import { openPlain, readFolderPath } from "./folder-tree.mjs";
import { holdsSecretsByName } from "./repository-secrets.mjs";

/** What of a person's uncommitted work is copied at most. */
export const FOLDER_WORK_LIMITS = Object.freeze({ files: 5_000, bytes: 512 * 1024 ** 2 });
/** How many files a form and a preview name, of what goes along and of what stays; past it they count. */
export const FOLDER_WORK_NAMED = 50;
/** Why a file stays: it holds secrets by its name, git was told not to look at it, it is a link or no plain file, a repository of its own, or a name a copy does not take. */
export const FOLDER_WORK_LEFT = Object.freeze(["secret", "hidden", "link", "special", "git", "case", "name"]);
const LIST_MAX_BYTES = 1024 * 1024;
const failed = (what) => Object.assign(new Error(`the folder's uncommitted work could not be listed (${what})`), { code: "uncommitted" });

/** One list of patterns git goes by, or "" where there is none. Patterns alone, which name no command. */
async function listAt(path, fs) {
	const open = await openPlain(path, fs).catch(() => { throw failed("a list of what git leaves out"); });
	if (open === null) {
		// Not there is no list; there and no plain file is one this does not know.
		if ((await fs.stat(path).catch(() => null)) === null) return "";
		const linked = await openPlain(await fs.realpath(path), fs).catch(() => null);
		if (linked === null) throw failed("a list of what git leaves out");
		return textOf(linked);
	}
	return textOf(open);
}
async function textOf(open) {
	try {
		if (open.stat.size > LIST_MAX_BYTES) throw failed("a list of what git leaves out is too long");
		// Git passes over a byte order mark at the start of a list, and these are read as one.
		return (await open.handle.readFile("utf8")).replace(/^\uFEFF/, "");
	} finally {
		await open.handle.close();
	}
}

/** Every list beside the folder's own `.gitignore` files, as one at `to`: the person's own first, so the folder's has the last word, as with git. */
export async function excludesOf(folder, to, { fs = nodeFsp, env = process.env } = {}) {
	const own = await askFolder(folder, ["config", "--type=path", "--get", "core.excludesFile"]).then((out) => out.trim(), (error) => {
		if (error?.code === 1) return null;
		throw failed("its settings");
	});
	// env-internal HOME: whose own git settings these are, the account this worker runs as.
	const home = env.HOME || homedir();
	// env-internal XDG_CONFIG_HOME: where git itself looks for that person's list when it is set.
	const theirs = own === null ? join(env.XDG_CONFIG_HOME || join(home, ".config"), "git", "ignore") : own === "" ? null : isAbsolute(own) ? own : join(folder, own);
	const info = (await askFolder(folder, ["rev-parse", "--path-format=absolute", "--git-path", "info/exclude"]).catch(() => { throw failed("its settings"); })).trim();
	const lists = [];
	for (const path of [theirs, info]) if (path !== null) lists.push(await listAt(path, fs));
	await fs.writeFile(to, `${lists.join("\n")}\n`);
	return to;
}

/** Whether what stands at `path` is neither a file, a link nor a folder: what git would read there nobody can say. */
const unknownAt = async (path, fs) => { const at = await fs.lstat(path).catch(() => null); return at !== null && !at.isFile() && !at.isSymbolicLink() && !at.isDirectory(); };

/** The files the person told git not to look at: `sparse` the ones a sparse checkout may leave out of the folder, `hidden` those and the rest. */
async function toldNotToLook(folder, fs) {
	const index = (await askFolder(folder, ["rev-parse", "--path-format=absolute", "--git-path", "index"]).catch(() => { throw failed("its list of files"); })).trim();
	if (await unknownAt(index, fs)) throw failed("its list of files");
	const out = await askFolder(folder, ["ls-files", "-z", "-v"], { maxBuffer: 256 * 1024 * 1024 }).catch(() => { throw failed("its list of files"); });
	const told = out.split("\0").filter((row) => /^(?:S|[a-z]) /.test(row));
	return { sparse: new Set(told.filter((row) => /^s /i.test(row)).map((row) => row.slice(2))), hidden: new Set(told.map((row) => row.slice(2))) };
}

/** Whether names that differ in their capitals are one to the person's git: as their repository says, or as its own disk has it. This worker's may be another. */
async function foldsCase(folder, fs) {
	if ((await askFolder(folder, ["config", "--type=bool", "--get", "core.ignoreCase"]).catch(() => "")).trim() === "true") return true;
	const [one, other] = await Promise.all([".git", ".GIT"].map((name) => fs.lstat(join(folder, name)).catch(() => null)));
	return one !== null && other !== null && one.ino === other.ino && one.dev === other.dev;
}

/** What of the folder is not in its last commit, as `git status` has it: `{ path, gone, committed }`, each once. `git` is our own, its index the commit's tree. */
async function changedOf(git, folder, sha, excludes, fs) {
	if (await unknownAt(join(folder, ".gitignore"), fs)) throw failed("a list of what git leaves out");
	for (const args of [["update-ref", "--no-deref", "HEAD", sha], ["read-tree", sha]]) if ((await git(args)).code !== 0) throw failed(args[0]);
	const { code, stdout } = await git(["-c", `core.excludesFile=${excludes}`, "-c", `core.ignoreCase=${await foldsCase(folder, fs)}`, "-c", "core.quotePath=false", "status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames", "--ignore-submodules=all"], { workTree: folder, cwd: folder });
	if (code !== 0) throw failed("status");
	return stdout.toString("utf8").split("\0").filter(Boolean).map((row) => ({ path: row.slice(3), gone: row.slice(0, 2).includes("D"), committed: !row.startsWith("??") }));
}

const tooMuch = (files, limits = FOLDER_WORK_LIMITS) => files.length > limits.files || files.reduce((sum, f) => sum + f.size, 0) > limits.bytes;
/**
 * What goes along, to the byte, and on which commit: the digest of `sha` and `rows`, each `{ path, gone }` or `{ path, exec, sha256 }`, in whatever
 * order they come. The commit is in it since what was shown as staying out could be in the next one, and go along as that.
 */
export const workDigest = (sha, rows) => createHash("sha256").update(JSON.stringify([sha, ...rows.map((f) => (f.gone ? [f.path] : [f.path, f.exec, f.sha256])).sort((a, b) => (a[0] < b[0] ? -1 : 1))])).digest("hex");

/**
 * The person's uncommitted work: `{ files, left }`, `files` each `{ path, gone, size }`, what goes along, `gone` for one they deleted, and `left`
 * each `{ path, why, committed? }` (`FOLDER_WORK_LEFT`), what stays, `committed` where the last commit has the file and so the copy as well.
 * `git` is a git of our own whose objects hold the commit `sha`, `scratch` a folder for the lists. With `exact`, also `digest` (`workDigest`),
 * where it is no more than a copy takes. Throws where any of it could not be found out.
 */
export async function workOf({ git, folder, sha, scratch, exact = false, fs = nodeFsp, env = process.env }) {
	const rows = await changedOf(git, folder, sha, await excludesOf(folder, join(scratch, "excludes"), { fs, env }), fs);
	const { sparse, hidden } = rows.some((row) => row.committed) ? await toldNotToLook(folder, fs) : { sparse: new Set(), hidden: new Set() };
	const names = new Map();
	const files = [];
	const left = [];
	for (const { path, gone, committed } of rows) {
		if (gone && sparse.has(path)) continue;
		const stays = (why) => void left.push({ path, why, ...(committed && { committed: true }) });
		// A repository inside the folder is listed as its folder, and what is in it is its own.
		if (path.endsWith("/")) stays("git");
		else if (!validPath(path)) stays("name");
		else if (hidden.has(path)) stays("hidden");
		else {
			const now = await readFolderPath(folder, path, { fs, digest: false, names });
			// A deleted file takes nothing along, whatever its name.
			if (now.kind === "none" || now.kind === "under-file") files.push({ path, gone: true, size: 0 });
			else if (now.kind === "other") stays("case");
			else if (now.kind === "dir") files.push({ path, gone: true, size: 0 });
			else if (now.kind !== "file") stays(now.kind);
			else if (holdsSecretsByName(path)) stays("secret");
			else files.push({ path, gone: false, size: now.size });
		}
	}
	if (!exact || tooMuch(files)) return { files, left };
	const read = [];
	for (const { path, gone } of files) {
		const now = gone ? { gone } : await readFolderPath(folder, path, { fs, names });
		if (!gone && now.kind !== "file") throw failed("a file that moved");
		read.push({ ...now, path });
	}
	return { files, left, digest: workDigest(sha, read) };
}

/** Names as a form and a preview show them: the first of them, and how many more there are. */
const named = (rows, of) => ({ list: rows.slice(0, FOLDER_WORK_NAMED).map(of), more: Math.max(0, rows.length - FOLDER_WORK_NAMED) });
const shown = (path) => path.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (c) => `\\u{${c.codePointAt(0).toString(16)}}`).slice(0, 512);
/** What a person is told of it before they say yes: `{ count, files, filesMore, left, leftMore, over, digest? }`, `over` where it is more than a copy takes. */
export function workSaid({ files, left, digest }, limits = FOLDER_WORK_LIMITS) {
	const go = named(files, (f) => ({ path: shown(f.path), ...(f.gone && { gone: true }) }));
	const stay = named(left, (l) => ({ path: shown(l.path), why: l.why, ...(l.committed && { committed: true }) }));
	return { count: files.length, files: go.list, filesMore: go.more, left: stay.list, leftMore: stay.more, over: tooMuch(files, limits), ...(digest && { digest }) };
}
/** The same rebuilt from a host's answer, or null. */
export function workSaidOf(raw) {
	const whole = (v) => Number.isSafeInteger(v) && v >= 0;
	const name = (v) => typeof v === "string" && v !== "" && v.length <= 1024 && !/\p{Cc}/u.test(v);
	if (raw === null || typeof raw !== "object" || ![raw.count, raw.filesMore, raw.leftMore].every(whole) || !Array.isArray(raw.files) || !Array.isArray(raw.left)) return null;
	if (!raw.files.every((f) => name(f?.path)) || !raw.left.every((l) => name(l?.path) && FOLDER_WORK_LEFT.includes(l.why))) return null;
	return {
		count: raw.count, filesMore: raw.filesMore, leftMore: raw.leftMore, over: raw.over === true, ...(/^[a-f0-9]{64}$/.test(raw.digest ?? "") && { digest: raw.digest }),
		files: raw.files.slice(0, FOLDER_WORK_NAMED).map((f) => ({ path: f.path, ...(f.gone === true && { gone: true }) })), left: raw.left.slice(0, FOLDER_WORK_NAMED).map((l) => ({ path: l.path, why: l.why, ...(l.committed === true && { committed: true }) })),
	};
}
