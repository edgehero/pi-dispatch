/**
 * What git says a source file is now (issue #1317): its blob id at the tip of a repository's default branch, or at a folder's
 * HEAD. Never a file's bytes, and never the folder as it stands: what is not committed is not a source.
 *
 * A REPOSITORY is read as a project's Skills page reads one (`repository-skills.mjs`, whose words say what a repository could do
 * to this host and what holds it): one shallow fetch of the tip's folders alone, with the read token a job's clone takes,
 * for all of its sources at once, and none at all while the tip is the commit the last look read. REJECTED: each forge's own
 * contents request. GitHub's follows a symlink and answers with the file behind it, GitLab's names no mode, and four answers would
 * have to agree with what `git` says of the same commit where a job proposes a note.
 *
 * A SYMLINK IS NO SOURCE, nor is a folder or a submodule: a tree entry counts only as a plain file (mode 100644 or 100755), and a
 * path through a symlink has no entry at all. So a source cannot lead out of its repository or its folder.
 */
import { lstat } from "node:fs/promises";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAskpassHelper, hardenedCloneArgs, hostCloneEnvironment } from "./host-clone.mjs";
import { askFolder, headOf } from "./folder-git.mjs";
import { boundedGit, fetchFault, READ_FLAGS, remoteHeadOf, removeScratch, REPOSITORY_SKILLS_LIMITS, SCRATCH, sweepScratch } from "./repository-skills.mjs";

/** Paths asked for in one command: 100 of 512 bytes are far within any system's argument limit. */
const PATHS_AT_ONCE = 100;
const PLAIN = new Set(["100644", "100755"]);

/** The plain files of an `ls-tree -z` answer, path to blob id. */
export function plainFilesOf(output) {
	const out = new Map();
	for (const record of String(output).split("\0")) {
		const tab = record.indexOf("\t");
		if (tab === -1) continue;
		const [mode, type, oid] = record.slice(0, tab).split(" ");
		if (type === "blob" && PLAIN.has(mode)) out.set(record.slice(tab + 1), oid);
	}
	return out;
}

/** `paths` at one commit, each to its blob id or null where there is no such plain file, over `ask(args)`. */
async function filesAt(ask, commit, paths) {
	const files = new Map();
	for (let i = 0; i < paths.length; i += PATHS_AT_ONCE) {
		const some = paths.slice(i, i + PATHS_AT_ONCE);
		const found = plainFilesOf(await ask(["ls-tree", "-z", commit, "--", ...some]));
		for (const path of some) files.set(path, found.get(path) ?? null);
	}
	return files;
}

/**
 * Read `paths` of one repository. `known` is the commit the last look read, whose files need no second read. Answers, never throws:
 * `{ state: "read", commit, files }`, `{ state: "same", commit }`, or `{ state: "unread", why }`. A repository with no commit has no file.
 */
export async function readRepositoryFiles({ remoteUrl, token = null, paths, known = null, git = boundedGit, askpass = createAskpassHelper, env = process.env, platform = process.platform, tmp = tmpdir(), limits = REPOSITORY_SKILLS_LIMITS, signal, now = Date.now }) {
	let dir = null;
	const ended = AbortSignal.timeout(limits.totalMs);
	const stop = signal ? AbortSignal.any([signal, ended]) : ended;
	try {
		const url = new URL(remoteUrl);
		if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) return { state: "unread", why: "failed" };
		sweepScratch(tmp, now);
		dir = mkdtempSync(join(tmp, SCRATCH));
		const helper = askpass(dir);
		const home = join(dir, "home");
		mkdirSync(home, { mode: 0o700 });
		// env-internal PATH: the worker's own search path, so the scratch git finds its helpers (`git-remote-https`).
		const clean = { ...hostCloneEnvironment({ home, path: env.PATH, platform }), GIT_ALLOC_LIMIT: String(limits.allocBytes) };
		// env-internal GIT_SSL_CAINFO: an operator's private CA trust input, as the sandbox's clone passes it on.
		if (typeof env.GIT_SSL_CAINFO === "string") clean.GIT_SSL_CAINFO = env.GIT_SSL_CAINFO;
		const netEnv = token === null ? clean : { ...clean, GIT_ASKPASS: helper.path, GIT_ASKPASS_TOKEN: token };
		const run = (cwd, args, over = {}) => git(cwd, hardenedCloneArgs([...READ_FLAGS, "--literal-pathspecs", ...args]), { env: clean, timeout: limits.commandMs, signal: stop, platform, ...over });
		const gitDir = join(dir, "repo.git");
		await run(dir, ["init", "--bare", "-q", "repo.git"]);
		await run(gitDir, ["remote", "add", "origin", remoteUrl]);
		const { commit } = remoteHeadOf(await run(gitDir, ["ls-remote", "--symref", "origin", "HEAD"], { env: netEnv }));
		if (commit === null) return { state: "read", commit: null, files: new Map(paths.map((path) => [path, null])) };
		if (commit === known) return { state: "same", commit };
		await run(gitDir, ["fetch", "--no-tags", "--no-recurse-submodules", "--no-write-fetch-head", "--filter=blob:none", "--depth=1", "origin", commit], { env: netEnv, fileBytes: limits.treeBytes });
		// A folder's list needs no file, so nothing is asked of the forge again: without its promisor a missing object is an error.
		for (const key of ["promisor", "partialclonefilter"]) await run(gitDir, ["config", "--unset-all", `remote.origin.${key}`]).catch(() => {});
		return { state: "read", commit, files: await filesAt((args) => run(gitDir, args), commit, paths) };
	} catch (error) {
		return { state: "unread", why: ended.aborted ? "timeout" : fetchFault(error) };
	} finally {
		if (dir !== null) removeScratch(dir);
	}
}

/** Whether this host has the folder at all: one that has not says nothing about it, so a host that has it is heard. */
export const hasFolder = (folder, { stat = lstat } = {}) => stat(folder).then((s) => s.isDirectory() || s.isSymbolicLink(), () => false);

/** The same of a folder on this host, at its HEAD: `{ state: "read", commit, files }` or `{ state: "unread", why }`. */
export async function readFolderFiles({ folder, paths, stat = lstat, ask = askFolder, head = headOf }) {
	try {
		// The folder a project names is the folder: a link there could be pointed at another after the project was written.
		if (!(await stat(folder)).isDirectory()) return { state: "unread", why: "link" };
		const commit = await head(folder);
		if (commit === null) return { state: "unread", why: "no-commit" };
		return { state: "read", commit, files: await filesAt((args) => ask(folder, args), commit, paths) };
	} catch (error) {
		return { state: "unread", why: error?.killed === true ? "timeout" : "failed" };
	}
}
