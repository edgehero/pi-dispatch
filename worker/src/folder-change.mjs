/**
 * The change a task's run made (issue #1358, `DES-FOLDER-TASK`, `INT-FOLDER-CHANGES`): the files its copy of the folder holds now
 * against the ones it started from, kept on the host that ran it until a person applies it to the folder or drops it.
 *
 *   <changes>/<project>-<number>/change.json     what it did to each file, and the digest that names all of it (`changeOfText`)
 *   <changes>/<project>-<number>/view.json       the same for a person to read: the lines, cut where they are many
 *   <changes>/<project>-<number>/files/<sha256>  each new content, once
 *
 * IT IS A LIST OF FILES, NOT A PATCH. Each names the content it had and the content it has, so applying it is writing that content
 * where the old one still stands (folder-apply.mjs), and no program reads a patch the agent could have shaped: there is no
 * context to match somewhere else, no `rename to`, no `a/../b`.
 *
 * WHAT IS NEVER APPLIED IS KEPT AND SHOWN, with why (`blocked`): a link made, changed or taken away, a repository inside the
 * folder, a name no folder should get, two names one filesystem holds as one, a device. One of them holds the whole change
 * back, since half of what pi did is not what it did.
 *
 * ONE FILE THAT IS TOO MUCH COSTS NOTHING BUT ITSELF. A run is paid for, so its change is kept as far as it fits: the person's own files
 * first, then new ones, each smallest first, and every one that is not kept is named. A file that is new or of another size is never read
 * to find out that it changed, so a huge one is not read at all.
 *
 * What git would not add is left out, as it is of any commit: a new file the folder's own ignore rules match. They are asked of a git
 * directory of our own that is empty, so the agent's config, attributes and hooks are read by nobody.
 */
import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import * as nodeFsp from "node:fs/promises";
import { join } from "node:path";
import { foldCase, validPath } from "./checkpoint-paths.mjs";
import { FOLDER_BLOCKED_LISTED, FOLDER_BLOCKED_WHY, FOLDER_FILE_HOW, FOLDER_FILES_LISTED } from "./folder-tasks.mjs";
import { STORE_GIT_FLAGS, STORE_STAYS_HERE, storeGitEnv } from "./git-hardening.mjs";
import { gitProgram } from "./git-program.mjs";
import { localShort } from "./local-item.mjs";
import { FOLDER_TREE_LIMITS, digestOf, openPlain, readFolderTree, readKnownTree } from "./folder-tree.mjs";

/** The most a change may hold to be applied from here: files, the bytes of one and of all. */
export const FOLDER_CHANGE_LIMITS = Object.freeze({ files: 1000, fileBytes: 64 * 1024 ** 2, bytes: 256 * 1024 ** 2 });
/** What a person is shown of it: lines of one file, characters of a line, and bytes of all; and the text that is compared for it, of one file and of all. */
export const FOLDER_VIEW_LIMITS = Object.freeze({ lines: 400, chars: 400, bytes: 1024 * 1024, textBytes: 2 * 1024 * 1024, allTextBytes: 64 * 1024 * 1024 });
const GIT_MS = 120_000;
const CHANGE_MAX_BYTES = 4 * 1024 * 1024;
const SHA = /^[a-f0-9]{64}$/;
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** A git over `gitDir`, a repository this host made, with nothing of this machine's or of any folder's config: `(args, { input, workTree, cwd, more })`, its stdout and exit code. */
export function gitOver(gitDir, home, { timeoutMs = GIT_MS } = {}) {
	return async (args, { input = null, workTree = null, cwd = home, more = [] } = {}) => {
		const env = { ...storeGitEnv({ gitDir, home }), ...STORE_STAYS_HERE, ...(workTree === null ? {} : { GIT_WORK_TREE: workTree }) };
		// env-internal PATH: the search path this git is given anyway, here to ask which git it finds (git-program.mjs).
		const program = await gitProgram(env.PATH);
		return new Promise((resolve, reject) => {
			const child = execFile(program, [...STORE_GIT_FLAGS, ...more, ...args], { cwd, env, encoding: "buffer", timeout: timeoutMs, killSignal: "SIGKILL", maxBuffer: 256 * 1024 * 1024 }, (error, stdout) => {
				if (error && typeof error.code !== "number") return reject(Object.assign(new Error("git did not answer"), { code: error.code ?? "git" }));
				resolve({ code: error ? error.code : 0, stdout });
			});
			child.stdin.on("error", () => {});
			child.stdin.end(input ?? "");
		});
	};
}

/** The kind of object names a commit's own name is of, for a repository made beside the one it is in. */
export const objectFormatOf = (sha) => `--object-format=${sha?.length === 64 ? "sha256" : "sha1"}`;

/** `gitOver` an empty repository of our own in `dir`, of the same kind as the one `sha` is a commit of. */
export async function ownGit(dir, { fs = nodeFsp, sha = null, timeoutMs } = {}) {
	const home = join(dir, "home");
	await fs.mkdir(home, { recursive: true });
	const run = gitOver(join(dir, "git"), home, { timeoutMs });
	const made = await run(["init", "-q", "--bare", objectFormatOf(sha), join(dir, "git")]);
	if (made.code !== 0) throw Object.assign(new Error("git could not make a directory of its own"), { code: "git" });
	return run;
}

/**
 * Which of `rows` (`{ path, dir }`, one level of `root`) the folder's own ignore rules leave out, where the run did not start with them: a folder
 * of them is left out whole, so what a run installed or built is neither counted nor read. A name is a name here, whatever it is spelled like.
 */
async function ignoredIn(root, start, scratch, fs) {
	const git = await ownGit(scratch, { fs });
	const above = new Set();
	for (const path of start.keys()) for (let at = path.lastIndexOf("/"); at > 0; at = path.lastIndexOf("/", at - 1)) above.add(path.slice(0, at));
	return async (rows) => {
		const asked = rows.filter(({ path, dir }) => (dir ? !above.has(path) && !start.has(path) : !start.has(path)));
		if (asked.length === 0) return new Set();
		// With `./` before it no name is read as anything else: this one command takes no flag that says so.
		const { code, stdout } = await git(["check-ignore", "--no-index", "--stdin", "-z"], { input: Buffer.from(asked.map(({ path, dir }) => `./${path}${dir ? "/" : ""}\0`).join("")), workTree: root, cwd: root });
		if (code !== 0 && code !== 1) throw Object.assign(new Error("the ignore rules could not be asked"), { code: "ignore" });
		return new Set(stdout.toString("utf8").split("\0").filter(Boolean).map((path) => path.slice(2).replace(/\/$/, "")));
	};
}

/**
 * What the tree `end` did to the tree `start` (each `readFolderTree`'s entries): `{ files, blocked }`, `files` each `{ path, how, was,
 * now }`, the old and the new `{ sha256, size, exec }` with null for none. `gitlinks` are the folder's submodules, whose files
 * are theirs. Pure.
 */
export function compareTrees(start, end, { gitlinks = [], ignored = new Set() } = {}) {
	const files = [];
	const blocked = [];
	const block = (path, why) => blocked.push({ path, why });
	const of = (e) => ({ sha256: e.sha256, size: e.size, exec: e.exec });
	const repositories = [...new Set([...gitlinks, ...[...start, ...end].filter(([, e]) => e.kind === "git").map(([path]) => path)])];
	const inner = (path) => repositories.some((g) => path === g || path.startsWith(`${g}/`));
	for (const [path, now] of end) {
		const was = start.get(path) ?? null;
		if (ignored.has(path) && was === null) continue;
		if (now.kind === "git") {
			if (was?.kind !== "git") block(path, "git");
		} else if (now.kind === "name" || now.kind === "special") {
			if (was?.kind !== now.kind) block(path, now.kind);
		} else if (now.kind === "link" || was?.kind === "link") {
			if (now.kind !== was?.kind || now.to !== was.to) block(path, "link");
		} else if (inner(path)) block(path, "git");
		else if (!validPath(path)) block(path, "name");
		else if (was === null || was.kind !== "file") files.push({ path, how: "added", was: null, now: of(now) });
		else if (was.sha256 !== now.sha256) files.push({ path, how: "changed", was: of(was), now: of(now) });
		else if (was.exec !== now.exec) files.push({ path, how: "mode", was: of(was), now: of(now) });
	}
	for (const [path, was] of start) {
		if (end.has(path)) continue;
		if (was.kind === "file" && !inner(path)) files.push({ path, how: "deleted", was: of(was), now: null });
		else block(path, was.kind === "file" ? "git" : was.kind);
	}
	files.sort((a, b) => (a.path < b.path ? -1 : 1));
	// Two names one filesystem holds as one: writing the second would write over the first.
	const spelled = new Map();
	for (const path of [...end.keys()]) spelled.set(foldCase(path), (spelled.get(foldCase(path)) ?? 0) + 1);
	for (const f of files) if (f.now !== null && spelled.get(foldCase(f.path)) > 1) block(f.path, "case");
	return { files, blocked };
}

/** The digest that names a change: every path, what it was and what it is. The same change is the same digest on every host. */
export const changeDigest = (files) => createHash("sha256").update(JSON.stringify(files.map((f) => [f.path, f.how, f.was?.sha256 ?? null, f.was?.exec ?? null, f.now?.sha256 ?? null, f.now?.exec ?? null]))).digest("hex");

/** A kept change read back through its closed fields, or null: what is written to a folder is never what a file merely says. */
export function changeOfText(text) {
	let c;
	try {
		c = JSON.parse(text);
	} catch {
		return null;
	}
	if (!isObject(c) || c.v !== 1 || localShort(c.item) === null || !Number.isSafeInteger(c.n) || !Array.isArray(c.files) || !Array.isArray(c.blocked) || c.files.length > FOLDER_CHANGE_LIMITS.files) return null;
	const side = (s) => s === null || (isObject(s) && SHA.test(s.sha256 ?? "") && Number.isSafeInteger(s.size) && s.size >= 0 && typeof s.exec === "boolean");
	// One that was too large to read has no digest, and is never written anywhere: it holds the change back.
	const unread = new Set(c.blocked.filter((b) => b?.why === "too-large").map((b) => b.path));
	const now = (f) => side(f.now) || (f.how !== "mode" && unread.has(f.path) && f.now?.sha256 === null && side({ ...f.now, sha256: "0".repeat(64) }));
	const seen = new Set();
	for (const f of c.files) {
		if (!isObject(f) || typeof f.path !== "string" || !validPath(f.path) || seen.has(f.path) || !FOLDER_FILE_HOW.includes(f.how) || !side(f.was) || !now(f)) return null;
		if ((f.was === null) !== (f.how === "added") || (f.now === null) !== (f.how === "deleted")) return null;
		if (f.how === "mode" && (f.was.sha256 !== f.now.sha256 || f.was.exec === f.now.exec)) return null;
		seen.add(f.path);
	}
	for (const b of c.blocked) if (!isObject(b) || typeof b.path !== "string" || !FOLDER_BLOCKED_WHY.includes(b.why)) return null;
	const files = c.files.map((f) => ({ path: f.path, how: f.how, was: f.was, now: f.now }));
	return c.digest === changeDigest(files) ? { item: c.item, n: c.n, digest: c.digest, files, blocked: c.blocked.map((b) => ({ path: b.path, why: b.why })) } : null;
}

/** A change's folder in this host's store, by the task's own name and nothing else. */
export const changeDirOf = (root, item) => {
	const short = localShort(item);
	return short === null ? null : join(root, short);
};

/** This host's kept change of a task, or null where there is none or it does not read as one. */
export async function readChange(root, item, { fs = nodeFsp } = {}) {
	const dir = changeDirOf(root, item);
	const open = dir === null ? null : await openPlain(join(dir, "change.json"), fs);
	if (open === null) return null;
	try {
		if (open.stat.size > CHANGE_MAX_BYTES) return null;
		const change = changeOfText(await open.handle.readFile("utf8"));
		return change !== null && change.item === item ? { ...change, dir } : null;
	} finally {
		await open.handle.close();
	}
}

/** A character a reader would not see, or would see in another place, as its number: what a line hides is shown. */
const seen = (line) => line.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (c) => (c === "\t" ? c : `\\u{${c.codePointAt(0).toString(16)}}`));

/**
 * The lines a person reads, by `git diff --no-index` over two folders of our own whose files are numbered, so no name of the agent's
 * is in its arguments or its output, and no attribute, driver or config of the folder is in reach.
 */
async function viewOf(files, { contentOf, scratch, fs, limits = FOLDER_VIEW_LIMITS }) {
	const [old, now] = [join(scratch, "a"), join(scratch, "b")];
	await fs.mkdir(old, { recursive: true });
	await fs.mkdir(now, { recursive: true });
	const view = [];
	let texts = 0;
	for (const [i, f] of files.entries()) {
		const row = { path: seen(f.path), how: f.how, was: f.was?.size ?? null, now: f.now?.size ?? null, ...(f.was !== null && f.now !== null && f.was.exec !== f.now.exec && { exec: f.now.exec }) };
		view.push(row);
		if (f.how === "mode") continue;
		if (Math.max(f.was?.size ?? 0, f.now?.size ?? 0) > limits.textBytes) {
			row.large = true;
			continue;
		}
		// Past what is compared at all, a file has no lines and says that it was cut.
		texts += (f.was?.size ?? 0) + (f.now?.size ?? 0);
		if (texts > limits.allTextBytes) {
			Object.assign(row, { lines: [], added: 0, removed: 0, cut: true });
			continue;
		}
		const [was, is] = [f.was === null ? Buffer.alloc(0) : await contentOf(f, "was"), f.now === null ? Buffer.alloc(0) : await contentOf(f, "now")];
		if (was === null || is === null) {
			row.gone = true;
			continue;
		}
		await fs.writeFile(join(old, String(i)), was);
		await fs.writeFile(join(now, String(i)), is);
	}
	const git = await ownGit(join(scratch, "diff"), { fs });
	const { stdout } = await git(["diff", "--no-index", "--no-ext-diff", "--no-textconv", "--no-color", "--no-renames", "--text", "-U3", "a", "b"], { cwd: scratch });
	let row = null;
	let added = 0;
	let removed = 0;
	let left = limits.bytes;
	for (const line of stdout.toString("utf8").split("\n")) {
		const head = /^diff --git a\/a\/([0-9]+) b\/b\/([0-9]+)$/.exec(line);
		if (head) {
			row = view[Number(head[1])];
			row.lines = [];
			row.added = 0;
			row.removed = 0;
			continue;
		}
		if (row === null || (row.lines.length === 0 && !line.startsWith("@@"))) continue;
		const kind = { "@": "at", "+": "add", "-": "del", " ": "same" }[line[0]];
		if (kind === undefined) continue;
		if (kind === "add") (row.added += 1, added += 1);
		if (kind === "del") (row.removed += 1, removed += 1);
		const text = kind === "at" ? /^@@ [^@]* @@/.exec(line)?.[0] ?? "@@" : seen(line.slice(1));
		const cut = text.length > limits.chars ? `${text.slice(0, limits.chars)}…` : text;
		if (row.lines.length >= limits.lines || left < cut.length) row.cut = true;
		else {
			left -= cut.length + 8;
			row.lines.push([kind, cut]);
		}
	}
	return { view, added, removed };
}

/** Whether a file is text to a reader: no NUL in what git looks at too. */
const isText = (buffer) => !buffer.subarray(0, 8000).includes(0);

/**
 * Keep what a run left in `workspace`, whole or not at all: `{ change }` for the task's record, `{ none: true }` where it changed
 * nothing. `start` is the tree it began with, `oldOf(path, sha256)` the bytes a file had then, or null where nobody has them any
 * more. The change the task had before is replaced once this one is whole on the disk.
 */
export async function keepChange({ root, item, n, host, workspace, start, gitlinks = [], oldOf = async () => null, partial = false, at, fs = nodeFsp, limits = FOLDER_CHANGE_LIMITS, tree = FOLDER_TREE_LIMITS }) {
	await fs.mkdir(root, { recursive: true, mode: 0o700 });
	const scratch = join(root, `.new-${localShort(item)}-${randomBytes(6).toString("hex")}`);
	await fs.mkdir(join(scratch, "keep", "files"), { recursive: true, mode: 0o700 });
	try {
		// Only one of the size it had is read to see whether it is the same.
		const same = (path, size) => start.get(path)?.kind === "file" && start.get(path).size === size;
		const end = await readFolderTree(workspace, { fs, limits: tree, only: same, skip: await ignoredIn(workspace, start, join(scratch, "ignore"), fs) });
		// More names than anyone can read: then what became of the person's own files at least.
		const compared = end.over === "too-large" ? { files: [], blocked: [{ path: ".", why: end.over }] } : compareTrees(start, (end.over ? await readKnownTree(workspace, start, { fs }) : end).entries, { gitlinks });
		const { blocked } = compared;
		if (end.over === "too-many") blocked.unshift({ path: ".", why: "too-many" });
		if (compared.files.length === 0 && blocked.length === 0) return { none: true };
		// What is too much to apply is kept as far as it goes, to look at and to go on from: the run is paid for.
		const inOrder = [...compared.files].sort((a, b) => Number(a.was === null) - Number(b.was === null) || (a.now?.size ?? 0) - (b.now?.size ?? 0) || (a.path < b.path ? -1 : 1));
		const past = inOrder.slice(limits.files);
		if (past.length > 0 && !end.over) blocked.unshift({ path: ".", why: "too-many" });
		blocked.push(...past.map((f) => ({ path: f.path, why: "too-many" })));
		const left = new Set(past);
		const files = compared.files.filter((f) => !left.has(f));
		const large = [];
		let held = 0;
		for (const f of inOrder.slice(0, limits.files)) {
			const size = f.how === "mode" ? 0 : f.now?.size ?? 0;
			if (size > limits.fileBytes || held + size > limits.bytes) {
				large.push(f);
				blocked.push({ path: f.path, why: "too-large" });
			} else held += size;
		}
		const keep = join(scratch, "keep");
		for (const f of files) {
			if (f.now === null || f.how === "mode" || large.includes(f)) continue;
			const open = await openPlain(join(workspace, ...f.path.split("/")), fs);
			const to = join(keep, "part");
			if (open === null) throw Object.assign(new Error("a workspace that changed while it was read"), { code: "changed" });
			const out = await fs.open(to, "w", 0o600);
			try {
				const got = await digestOf(open.handle, (piece) => out.write(piece));
				if (got.size !== f.now.size || (f.now.sha256 !== null && got.sha256 !== f.now.sha256)) throw Object.assign(new Error("a workspace that changed while it was read"), { code: "changed" });
				f.now.sha256 = got.sha256;
				await out.sync();
			} finally {
				await open.handle.close();
				await out.close();
			}
			await fs.rename(to, join(keep, "files", f.now.sha256));
		}
		const contentOf = async (f, side) => {
			const bytes = side === "now" ? (large.includes(f) ? null : await fs.readFile(join(keep, "files", f.now.sha256))) : await oldOf(f.path, f.was.sha256);
			return bytes;
		};
		const texts = new Map();
		for (const f of files) {
			if (f.how === "mode" || Math.max(f.was?.size ?? 0, f.now?.size ?? 0) > FOLDER_VIEW_LIMITS.textBytes) continue;
			const sides = [f.was === null ? null : await contentOf(f, "was"), f.now === null ? null : await contentOf(f, "now")];
			texts.set(f.path, sides.every((b) => b === null || isText(b)));
		}
		const { view, added, removed } = await viewOf(files.map((f) => f), { scratch: join(scratch, "view"), fs, contentOf: async (f, side) => (texts.get(f.path) === false ? Buffer.alloc(0) : contentOf(f, side)) });
		files.forEach((f, i) => {
			if (large.includes(f)) (view[i].unkept = true, delete view[i].lines, delete view[i].gone, delete view[i].large);
			else if (texts.get(f.path) === false) (view[i].binary = true, delete view[i].lines, delete view[i].gone);
		});
		const digest = changeDigest(files);
		await fs.writeFile(join(keep, "view.json"), JSON.stringify({ v: 1, item, n, digest, files: view, blocked: blocked.map((b) => ({ path: seen(b.path), why: b.why })) }), { mode: 0o600 });
		await fs.writeFile(join(keep, "change.json"), JSON.stringify({ v: 1, item, n, digest, files, blocked: blocked.slice(0, 1000) }), { mode: 0o600 });
		const dir = changeDirOf(root, item);
		const before = join(scratch, "before");
		await fs.rename(dir, before).catch((error) => { if (error?.code !== "ENOENT") throw error; });
		await fs.rename(keep, dir);
		return { change: summary({ item, n, host, at, partial, files: compared.files, blocked, added, removed, digest }) };
	} finally {
		await fs.rm(scratch, { recursive: true, force: true }).catch(() => {});
	}
}

/** The change as the task's record says it: counts, the first names, what holds it back. */
function summary({ n, host, at, partial, files, blocked, added, removed, digest }) {
	const short = (path) => (Buffer.byteLength(seen(path)) <= 512 ? seen(path) : `${seen(path).slice(0, 120)}…`);
	return {
		state: "waiting", n, host, at: new Date(at).toISOString(), digest, files: files.length, added, removed,
		bytes: files.reduce((sum, f) => sum + (f.now?.size ?? 0), 0), was: files.reduce((sum, f) => sum + (f.was?.size ?? 0), 0),
		...(partial && { partial: true }),
		list: files.slice(0, FOLDER_FILES_LISTED).map((f) => ({ path: short(f.path), how: f.how })),
		blocked: blocked.slice(0, FOLDER_BLOCKED_LISTED).map((b) => ({ path: short(b.path), why: b.why })),
		...(blocked.length > FOLDER_BLOCKED_LISTED && { blockedMore: blocked.length - FOLDER_BLOCKED_LISTED }),
	};
}

/** Take a task's kept change off this host. */
export async function dropChange(root, item, { fs = nodeFsp } = {}) {
	const dir = changeDirOf(root, item);
	if (dir !== null) await fs.rm(dir, { recursive: true, force: true });
}
