/**
 * What a proposed change to protected files does to a branch (issue #1571), read from the branch as it stands: the files and
 * lines a person reads, and the tree a commit of them would have. Worker code with the worker's own git, on commits fetched
 * from the forge into a scratch bare repository that is removed again. No working tree is ever checked out, so no attribute,
 * filter or hook of the repository runs, and the job is never asked what it changed.
 *
 * THE SHOWN LINES ARE THE APPLIED LINES. The patch is only the way there: it is applied to an index, and from then on
 * everything is read off the two trees. The lines a person sees are git's own difference between the two blobs, and each file
 * is rebuilt from the old one with those lines and compared, byte for byte, with the new one before anybody is asked.
 * Whatever a reader could miss in a line is refused where it is added, and marked where it was there already.
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitProgram } from "./git-program.mjs";
import { createAskpassHelper, hardenedCloneArgs, hostCloneEnvironment } from "./host-clone.mjs";
import { PROTECTED_FILES_MAX, PROTECTED_LINE_MAX, PROTECTED_LINES_MAX, patchProblem, protectedWord } from "./protected-paths.mjs";
import { hiddenCharacter } from "./unseen.mjs";

const SHA = /^[0-9a-f]{40}$/;
const NONE = "0".repeat(40);
export const PROTECTED_GIT_MS = 120_000;
/** The most one protected file may hold, on either side: past it nobody reads it on one screen. */
export const PROTECTED_FILE_MAX_BYTES = 256 * 1024;

/** A refusal in words pi can act on. `word` is the kind, for the record; `say` the sentence. */
export class PatchRefusal extends Error {
	constructor(word, say) {
		super(say);
		this.word = word;
		this.say = say;
	}
}

/** git with bytes for an answer: a blob is compared as it is, never as decoded text. */
export async function bytesGit(cwd, args, { env, timeout = PROTECTED_GIT_MS, input = null } = {}) {
	const program = await gitProgram(env?.PATH);
	return new Promise((resolve, reject) => {
		const child = execFile(program, args, { cwd, encoding: "buffer", maxBuffer: 64 * 1024 * 1024, env, timeout }, (error, stdout, stderr) => {
			// `git push --porcelain` says why a ref was refused on stdout, and only that it failed on stderr.
			if (error) reject(Object.assign(error, { stderr: String(stderr ?? ""), stdout: String(stdout ?? "") }));
			else resolve(stdout);
		});
		// A git that ended before it read is its own error above, never this pipe's.
		child.stdin.on("error", () => {});
		child.stdin.end(input ?? "");
	});
}

/**
 * Run `use(repo)` with a scratch bare repository that is removed again. `repo` is `{ git, net, text, file }`: git with no way out
 * of the machine, git with the forge's token (through the askpass helper's environment alone, never an argument), git's
 * answer as text, and `file(name, bytes)`, a file beside it. Every ref name and path handed to git is a caller's own check.
 */
export async function withScratchRepo({ remoteUrl, token, git = bytesGit, askpass = createAskpassHelper, env = process.env, tmp = tmpdir() }, use) {
	const dir = mkdtempSync(join(tmp, "pi-protected-"));
	let helper = null;
	try {
		helper = askpass();
		// env-internal PATH: the worker's own search path, so the scratch git finds its helpers.
		const clean = { ...hostCloneEnvironment({ home: join(dir, "home"), path: env.PATH }), GIT_INDEX_FILE: join(dir, "index") };
		// env-internal GIT_SSL_CAINFO: an operator's private CA, as the host clone has it.
		if (typeof env.GIT_SSL_CAINFO === "string") clean.GIT_SSL_CAINFO = env.GIT_SSL_CAINFO;
		const args = (list) => hardenedCloneArgs(["-c", "core.protectHFS=true", "-c", "core.protectNTFS=true", "-c", "core.quotePath=false", ...list]);
		await git(dir, args(["init", "--bare", "-q", "--object-format=sha1", "repo.git"]), { env: clean });
		const gitDir = join(dir, "repo.git");
		const run = (list, extra = {}, input = null) => git(gitDir, args(list), { env: { ...clean, ...extra }, input });
		return await use({
			remoteUrl,
			git: run,
			net: (list) => run(list, { GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: helper.path, GIT_ASKPASS_TOKEN: token }),
			text: async (list, extra) => String(await run(list, extra)).trim(),
			file(name, bytes) {
				const path = join(dir, name);
				writeFileSync(path, bytes, { mode: 0o600 });
				return path;
			},
		});
	} finally {
		if (helper !== null) rmSync(helper.dir, { recursive: true, force: true });
		rmSync(dir, { recursive: true, force: true });
	}
}

export async function fetchCommits(repo, commits, { depth = 1 } = {}) {
	for (const commit of commits) if (!SHA.test(commit)) throw new TypeError("a fetch takes full commit ids");
	await repo.net(["fetch", `--depth=${depth}`, "--no-tags", "--no-recurse-submodules", repo.remoteUrl, ...commits]);
}

/** One `git diff-tree --raw -z --no-renames` answer, with the blob and mode on both sides. */
export function parseTreeDiff(bytes) {
	const parts = String(bytes).split("\0");
	const out = [];
	for (let i = 0; i + 1 < parts.length; i += 2) {
		const m = /^:(\d{6}) (\d{6}) ([0-9a-f]{40}) ([0-9a-f]{40}) ([A-Z])\d*$/.exec(parts[i]);
		if (!m) throw new Error("git diff-tree output did not parse");
		out.push({ status: m[5], path: parts[i + 1], before: m[3] === NONE ? null : { blob: m[3], mode: m[1] }, after: m[4] === NONE ? null : { blob: m[4], mode: m[2] } });
	}
	return out;
}

const FILE_MODES = Object.freeze(["100644", "100755"]);
/** A path a person can tell from every other one. */
const PLAIN_PATH = /^[A-Za-z0-9._@+-][A-Za-z0-9._@+\- /]*$/;

/** A file's bytes as lines, each with how it ends, or a refusal: text a person can read, and nothing else. */
function linesOf(bytes, path, side) {
	const refuse = (word, say) => new PatchRefusal(word, `${path}: ${say}`);
	if (bytes.length > PROTECTED_FILE_MAX_BYTES) throw refuse("too-large", `the file is larger than ${PROTECTED_FILE_MAX_BYTES / 1024} KB`);
	let text;
	try { text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes); } catch { throw refuse("binary", `the file ${side} is not UTF-8 text`); }
	if (text.includes("\0")) throw refuse("binary", `the file ${side} is binary`);
	if (text === "") return [];
	const parts = text.split("\n");
	const open = parts.pop();
	const lines = parts.map((line) => ({ text: line, end: true }));
	if (open !== "") lines.push({ text: open, end: false });
	return lines;
}

/**
 * Why a line that is ADDED cannot be read whole on a screen, or null. A tab is a gap a reader sees; a carriage return only as
 * the line's own end (Windows line ends), which is marked.
 */
export function unreadableLine(line) {
	const text = line.endsWith("\r") ? line.slice(0, -1) : line;
	if (text.length > PROTECTED_LINE_MAX) return `a line of more than ${PROTECTED_LINE_MAX} characters`;
	const hidden = hiddenCharacter(text.replace(/\t/g, " "));
	if (hidden !== null) return `a character nobody sees (${hidden})`;
	// A wide gap after something else puts what follows out of a reader's sight; an indent stands at the start.
	return /\S[^\S\n]{24,}\S/.test(text) ? "a gap of more than 24 spaces inside a line" : null;
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

/** git's own difference of two blobs as rows `{ t, text, cr?, open? }`: `t` one of `@`, ` `, `+`, `-`; `cr` a Windows line end, `open` no line end. */
export function parseHunks(diff) {
	const rows = [];
	let inside = false;
	for (const line of diff.split("\n")) {
		const hunk = HUNK.exec(line);
		if (hunk !== null) { inside = true; rows.push({ t: "@", text: hunk[0], from: Number(hunk[1]), was: hunk[2] === undefined ? 1 : Number(hunk[2]), into: Number(hunk[3]), will: hunk[4] === undefined ? 1 : Number(hunk[4]) }); continue; }
		if (!inside || line === "") continue;
		if (line.startsWith("\\")) { rows[rows.length - 1].open = true; continue; }
		const t = line[0];
		if (t !== " " && t !== "+" && t !== "-") throw new Error("git diff output did not parse");
		rows.push({ t, text: line.slice(1) });
	}
	return rows;
}

/** The new file, made of the old one's lines and the shown rows. Throws where a row does not stand on the old file. */
export function rebuild(old, rows) {
	const out = [];
	let at = 0;
	const same = (row) => {
		const line = old[at];
		if (line === undefined || line.text !== row.text || line.end !== (row.open !== true)) throw new Error("the shown lines do not stand on the file");
		at += 1;
		return line;
	};
	for (const row of rows) {
		if (row.t === "@") {
			// A hunk that takes nothing away names the line BEFORE it.
			const start = row.was === 0 ? row.from : row.from - 1;
			if (start < at) throw new Error("the shown lines are out of order");
			while (at < start) { if (old[at] === undefined) throw new Error("the shown lines do not stand on the file"); out.push(old[at]); at += 1; }
		} else if (row.t === "-") same(row);
		else if (row.t === " ") out.push(same(row));
		else out.push({ text: row.text, end: row.open !== true });
	}
	return [...out, ...old.slice(at)].map((line) => line.text + (line.end ? "\n" : "")).join("");
}

const digestOf = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const sideOf = (side) => (side === null ? null : [side.blob, side.mode]);

/** What an approval is bound to: the repository, the pull request, the commit it stands on and each file's blob and mode on both sides. */
export function changeDigest({ kind, repo, pr, branch, head, files }) {
	return digestOf([1, kind, String(repo).toLowerCase(), pr, branch, head, files.map((f) => [f.path, sideOf(f.before), sideOf(f.after)])]);
}

/**
 * Judge `patch` on `head` in an open scratch repository, `floor` the deployment's own protected paths (`mergeFloor`, issue #1315): `{ tree, files }`, each file `{ path, before, after, added, removed, rows,
 * beforeText, afterText }`. Throws a `PatchRefusal` with the sentence pi is given; any other throw is git's or the network's.
 */
export async function judgePatch(repo, { head, patch, floor = [] }) {
	const problem = patchProblem(patch, floor);
	if (problem !== null) throw new PatchRefusal("patch", problem);
	await fetchCommits(repo, [head]);
	await repo.git(["read-tree", head]);
	try {
		// No fuzz and no whitespace repair: what does not stand on the branch exactly is pi's to make again.
		await repo.git(["apply", "--cached", "--whitespace=nowarn", repo.file("change.patch", patch)]);
	} catch (error) {
		if (typeof error?.code !== "number") throw error;
		throw new PatchRefusal("does-not-apply", `The patch does not apply to ${head.slice(0, 7)}, the branch as it stands. Fetch the branch and make the patch again.`);
	}
	const tree = await repo.text(["write-tree"]);
	const changes = parseTreeDiff(await repo.git(["diff-tree", "-r", "-z", "--raw", "--no-renames", "--no-abbrev", head, tree]));
	if (changes.length === 0) throw new PatchRefusal("no-change", "The patch changes nothing on the branch as it stands.");
	if (changes.length > PROTECTED_FILES_MAX) throw new PatchRefusal("too-many-files", `The patch changes more than ${PROTECTED_FILES_MAX} files. Propose fewer at a time.`);
	const files = [];
	for (const change of changes) {
		const { path, before, after } = change;
		const refuse = (word, say) => new PatchRefusal(word, `${JSON.stringify(path)}: ${say}`);
		if (!PLAIN_PATH.test(path) || path.length > 300 || path.split("/").some((part) => part === "." || part === ".." || /[ .]$/.test(part) || part.startsWith(" "))) throw refuse("path", "the name is not plain letters, digits and punctuation, so nobody could tell it from another");
		if (protectedWord(path, floor) === null) throw refuse("other-file", "this is not a protected file, so change it on the branch yourself. A proposal holds protected files only.");
		for (const side of [before, after]) if (side !== null && !FILE_MODES.includes(side.mode)) throw refuse("link", "only plain files can be proposed, no link and no submodule");
		if (before !== null && after !== null && before.mode !== after.mode) throw refuse("mode", "the file's mode changes, which no line shows");
		const read = async (side) => (side === null ? Buffer.alloc(0) : repo.git(["cat-file", "blob", side.blob]));
		const [was, will] = [await read(before), await read(after)];
		const old = linesOf(was, path, "on the branch");
		linesOf(will, path, "as proposed");
		const empty = await emptyBlob(repo);
		const diff = String(await repo.git(["diff", "--no-ext-diff", "--no-textconv", "--text", "--no-color", "--no-renames", "--diff-algorithm=myers", "--no-indent-heuristic", "--inter-hunk-context=0", "-U3", before?.blob ?? empty, after?.blob ?? empty]));
		const rows = parseHunks(diff);
		if (!Buffer.from(rebuild(old, rows), "utf8").equals(will)) throw refuse("unshown", "its lines cannot be shown exactly as they would be applied");
		for (const row of rows) {
			if (row.t !== "+") continue;
			const why = unreadableLine(row.text);
			if (why !== null) throw refuse("hidden", `an added line holds ${why}. Write it so a person can read all of it.`);
		}
		files.push({
			path, before, after, beforeText: was.toString("utf8"), afterText: will.toString("utf8"),
			added: rows.filter((r) => r.t === "+").length, removed: rows.filter((r) => r.t === "-").length,
			rows: rows.map(shownRow),
		});
	}
	const lines = files.reduce((sum, f) => sum + f.added + f.removed, 0);
	if (lines > PROTECTED_LINES_MAX) throw new PatchRefusal("too-many-lines", `The patch changes ${lines} lines, more than the ${PROTECTED_LINES_MAX} one person reads at once. Propose less at a time.`);
	await sameNameTwice(repo, tree, files);
	return { tree, files };
}

const emptyBlob = (repo) => repo.text(["hash-object", "-w", repo.file("empty", "")]);

/** git's own difference of a file as the rows a person is shown. */
export const shownRows = (diff) => parseHunks(diff).map(shownRow);

/** A row as it is kept and drawn: a line end nobody sees is a mark beside the text, and so is a character that was there before. */
function shownRow({ t, text, open, from, was, into, will }) {
	// Where the rows under it stand on the branch, or in the file they make where they stand on nothing there.
	if (t === "@") return was > 0 ? { t, from, to: from + was - 1 } : { t, from: into, to: into + will - 1 };
	const cr = text.endsWith("\r");
	const plain = cr ? text.slice(0, -1) : text;
	const shown = plain.replace(/[\p{Cc}\p{Cf}\p{Co}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800\ufffc]/gu, (c) => (c === "\t" || hiddenCharacter(plain) === null ? c : `<U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}>`));
	return { t, text: shown, ...(cr ? { cr: true } : {}), ...(open ? { open: true } : {}) };
}

/**
 * A new file whose name differs from another one's in case alone is a second file on the forge and the same one on many a
 * machine, so nobody could say which one was approved.
 */
async function sameNameTwice(repo, tree, files) {
	const added = files.filter((f) => f.before === null).map((f) => f.path);
	if (added.length === 0) return;
	const lower = new Map(added.map((path) => [path.toLowerCase(), path]));
	const dirs = [...new Set(added.flatMap((path) => path.split("/").slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join("/"))))];
	const names = String(await repo.git(["ls-tree", "-r", "-t", "-z", "--name-only", tree])).split("\0").filter(Boolean);
	for (const name of names) {
		const twin = lower.get(name.toLowerCase());
		if (twin !== undefined && twin !== name) throw new PatchRefusal("case", `${JSON.stringify(twin)}: the branch holds ${JSON.stringify(name)}, the same name in other capitals. Change that file.`);
		if (dirs.some((dir) => dir !== name && dir.toLowerCase() === name.toLowerCase())) throw new PatchRefusal("case", `The branch holds ${JSON.stringify(name)}, a folder of the same name in other capitals. Use that one.`);
	}
}
