/**
 * Where a command in a To do's step comes from (issue #1743): whether the same lines stand in a file of the commit its run began with. pi
 * cannot say so of itself, so this host looks, and a console says "the same as" a file only for what was found here.
 *
 * THE COMMIT IS READ FROM THE FORGE, never from the run's own copy: an agent can write to that one, its git folder included, and a line it
 * put there would then read as the project's own. One shallow fetch of that one commit into a scratch folder this removes, with every bound
 * of a repository's Skills read (`repository-skills.mjs`, whose words say what a repository could do to this host and what holds it). A
 * folder on this host is asked for its own commit, as a standing answer's source is (`knowledge-git.mjs`), and never for a file as it
 * stands there.
 *
 * WHAT COUNTS AS THE SAME: every line of the command, in order and one after another, each equal to the file's to its last character. The
 * one difference allowed is the indentation all of them share, since a command in a list of a page of text stands further in. A file a
 * person reads (a page of text, a script) and a file no person opens count alike: the page names it with its lines, and a person looks.
 *
 * Three answers, and no answer is one of them: a commit that could not be read says nothing about where a command came from, and a page
 * that then said pi wrote it would be wrong half the time. The same where more files hold its longest line than this looks into, one of them
 * is past the bound or has a name no page can say, or the fetch left out a file past the bound that could hold it.
 *
 * A FOLDER'S OBJECTS ARE HELD TO THEIR IDS (`makeCommitGit`). A run in a person's own folder can write in its git folder, and an object put
 * there under another's id would have this say that a project's file holds a line it never held.
 */
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { plainFilesOf } from "./commit-files.mjs";
import { askFolder } from "./folder-git.mjs";
import { createAskpassHelper, hardenedCloneArgs, hostCloneEnvironment } from "./host-clone.mjs";
import { makeCommitGit } from "./git-hardening.mjs";
import { boundedGit, fetchFault, READ_FLAGS, removeScratch, REPOSITORY_SKILLS_LIMITS, SCRATCH, sweepScratch } from "./repository-skills.mjs";

const COMMIT_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
/** The files looked into for one command, and the largest a file may be: a command of a page stands in a page. */
export const COMMAND_FILES_MAX = 20;
export const COMMAND_FILE_BYTES = 1 << 20;
/** The longest path a page can name. */
const PATH_MAX = 200;
/** What a path may hold to be named to a person: nothing nobody sees. */
const PATH_RE = /^[^\p{C}\p{Zl}\p{Zp}]+$/u;

/** The lines of `command` in `text`: `{ from, to }`, counted from 1, or null. */
export function linesIn(text, command) {
	const wanted = command.split("\n");
	const lines = String(text).split(/\r?\n/);
	for (let at = 0; at + wanted.length <= lines.length; at += 1) {
		const indent = /^[ \t]*/.exec(lines[at])[0];
		const own = /^[ \t]*/.exec(wanted[0])[0];
		if (!indent.endsWith(own)) continue;
		const shared = indent.slice(0, indent.length - own.length);
		if (wanted.every((line, i) => lines[at + i] === (line === "" ? "" : `${shared}${line}`) || (line === "" && lines[at + i].trim() === ""))) return { from: at + 1, to: at + wanted.length };
	}
	return null;
}

/** The longest line of a command, by which git finds the files that could hold it. */
const tellingLine = (command) => command.split("\n").map((line) => line.trim()).reduce((longest, line) => (line.length > longest.length ? line : longest), "");

/** A file past its bound, however the git that read it says so. */
const pastBound = (error) => error?.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER";

/**
 * Each command's file in `commit`: a Map from the command to `{ path, from, to }`, null where no file has it, and nothing at all where that was
 * not looked at to the end. `find(text, command)` says where a file has it. `ask(args)` lists by what a line holds; `read(args, options)` says what the commit holds there.
 */
async function sourcesAt(ask, read, commit, commands, { find = linesIn, cut = async () => false } = {}) {
	const out = new Map();
	let missed = null;
	for (const command of commands) {
		// No file has it is an answer of git's own: it ends with 1 and says nothing.
		const listed = await ask(["grep", "-l", "-z", "-I", "-F", "--full-name", "-e", tellingLine(command), commit, "--"]).catch((error) => {
			if (error?.code === 1 && error.killed !== true) return "";
			throw error;
		});
		const named = String(listed).split("\0").map((name) => name.slice(commit.length + 1)).filter((path) => path !== "");
		const paths = named.filter((path) => path.length <= PATH_MAX && PATH_RE.test(path));
		// A page of text first: it is the one a person can read around the command.
		paths.sort((a, b) => Number(/\.(?:md|mdx|txt|rst|adoc)$/i.test(b)) - Number(/\.(?:md|mdx|txt|rst|adoc)$/i.test(a)) || a.localeCompare(b, "en"));
		const some = paths.slice(0, COMMAND_FILES_MAX);
		let whole = named.length === some.length;
		const files = some.length === 0 ? new Map() : plainFilesOf(await read(["ls-tree", "-z", commit, "--", ...some]));
		let found = null;
		for (const path of some) {
			const oid = files.get(path);
			if (oid === undefined) continue;
			const text = await read(["cat-file", "blob", oid], { maxBuffer: COMMAND_FILE_BYTES }).catch((error) => { if (pastBound(error)) return null; throw error; });
			if (text === null) { whole = false; continue; }
			const at = find(text, command);
			if (at === null) continue;
			found = { path, ...at };
			break;
		}
		// A file the fetch left out was in no list either: where one could hold a command, no file having it is not known.
		if (found === null && whole) whole = !(missed ??= await cut());
		if (found !== null || whole) out.set(command, found);
	}
	return out;
}

/** A file that is a picture, a sound, a font, a packed or a generated one by its name: no command stands in it. */
const NO_TEXT_RE = /\.(?:png|jpe?g|gif|webp|avif|ico|icns|bmp|tiff?|heic|psd|mp[34]|m4[av]|mov|webm|avi|mkv|wav|ogg|flac|woff2?|ttf|otf|eot|pdf|zip|t?gz|bz2|xz|zst|7z|rar|jar|war|whl|dmg|iso|exe|dll|so|dylib|wasm|bin|dat|db|sqlite3?|pack|onnx|safetensors|parquet|lock|map|svg|min\.(?:js|css))$|(?:^|[\t/])(?:package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|go\.sum)$/i;
/** The most git may say of a commit's files here: some 700,000 of them. */
const TREE_BYTES = 64 << 20;

/** Whether the fetch left out a file of `commit` that could hold a command: one past the bound, by the ids its trees name. More than can be listed counts as yes. */
async function leftOut(read, commit) {
	try {
		const absent = new Set(String(await read(["rev-list", "--objects", "--missing=print", "--no-object-names", commit], { maxBuffer: TREE_BYTES })).split("\n").filter((line) => line.startsWith("?")).map((line) => line.slice(1).trim()));
		if (absent.size === 0) return false;
		return String(await read(["ls-tree", "-r", "-z", commit], { maxBuffer: TREE_BYTES })).split("\0").some((row) => absent.has(/^\S+ blob ([0-9a-f]+)\t/.exec(row)?.[1]) && !NO_TEXT_RE.test(row));
	} catch (error) {
		if (pastBound(error)) return true;
		throw error;
	}
}

/**
 * The commands of one repository's `commit`, or of its default branch as it is now for `HEAD`: a Map as `sourcesAt` makes it, or null where the commit
 * could not be read. Never throws.
 */
export async function readRepositoryCommands({ remoteUrl, token = null, commit, commands, find = linesIn, git = boundedGit, askpass = createAskpassHelper, env = process.env, platform = process.platform, tmp = tmpdir(), limits = REPOSITORY_SKILLS_LIMITS, signal, now = Date.now, log = () => {} }) {
	if (commit !== "HEAD" && !COMMIT_RE.test(commit ?? "")) return null;
	let dir = null;
	const ended = AbortSignal.timeout(limits.totalMs);
	const stop = signal ? AbortSignal.any([signal, ended]) : ended;
	try {
		const url = new URL(remoteUrl);
		if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) return null;
		sweepScratch(tmp, now);
		dir = mkdtempSync(join(tmp, SCRATCH));
		const helper = askpass(dir);
		const home = join(dir, "home");
		mkdirSync(home, { mode: 0o700 });
		// env-internal PATH: the worker's own search path, so the scratch git finds its helpers (`git-remote-https`).
		const clean = { ...hostCloneEnvironment({ home, path: env.PATH, platform }), GIT_ALLOC_LIMIT: String(limits.allocBytes) };
		// env-internal GIT_SSL_CAINFO: an operator's private CA trust input, as the sandbox's clone passes it on.
		if (typeof env.GIT_SSL_CAINFO === "string") clean.GIT_SSL_CAINFO = env.GIT_SSL_CAINFO;
		const run = (cwd, args, over = {}) => git(cwd, hardenedCloneArgs([...READ_FLAGS, "--literal-pathspecs", ...args]), { env: clean, timeout: limits.commandMs, signal: stop, platform, ...over });
		const gitDir = join(dir, "repo.git");
		await run(dir, ["init", "--bare", "-q", "repo.git"]);
		await run(gitDir, ["remote", "add", "origin", remoteUrl]);
		// The files too, since what they say is what is asked, but none a person would not read a command in.
		await run(gitDir, ["fetch", "--no-tags", "--no-recurse-submodules", "--no-write-fetch-head", `--filter=blob:limit=${COMMAND_FILE_BYTES}`, "--depth=1", "origin", commit === "HEAD" ? "+HEAD:refs/heads/pi-dispatch-read" : commit], { env: token === null ? clean : { ...clean, GIT_ASKPASS: helper.path, GIT_ASKPASS_TOKEN: token }, fileBytes: limits.treeBytes });
		// A file past the filter is one this host has not: asked for, git would fetch it by itself with the token's helper gone.
		for (const key of ["promisor", "partialclonefilter"]) await run(gitDir, ["config", "--unset-all", `remote.origin.${key}`]).catch(() => {});
		const ask = (args, over) => run(gitDir, args, over);
		const at = commit === "HEAD" ? String(await ask(["rev-parse", "--verify", "refs/heads/pi-dispatch-read^{commit}"])).trim() : commit;
		return COMMIT_RE.test(at) ? await sourcesAt(ask, ask, at, commands, { find, cut: () => leftOut(ask, at) }) : null;
	} catch (error) {
		log("command_source_unread", { why: ended.aborted ? "timeout" : fetchFault(error) });
		return null;
	} finally {
		if (dir !== null) removeScratch(dir);
	}
}

/** The same of a folder on this host, at the commit its run began with. Never throws. */
export async function readFolderCommands({ folder, commit, commands, ask = askFolder, git = makeCommitGit(), log = () => {} }) {
	if (typeof folder !== "string" || !COMMIT_RE.test(commit ?? "")) return null;
	try {
		return await sourcesAt((args) => ask(folder, args), (args, options) => git(folder, args, options), commit, commands);
	} catch (error) {
		log("command_source_unread", { why: error?.killed === true ? "timeout" : "failed" });
		return null;
	}
}

/** Every command of a request's To do that a person can copy, each once. */
export const commandsOf = (request) => [...new Set((Array.isArray(request?.todo?.steps) ? request.todo.steps : []).filter((step) => typeof step?.command === "string" && step.lost === undefined).map((step) => step.command))];

/**
 * `request` with what was found of each command: `source` `{ path, from, to, commit }` for the same lines in a file of `commit`, `source: "pi"`
 * where the commit was read and holds them nowhere, and none where it could not be read (`found` null) or not to the end.
 */
export function withCommandSources(request, found, commit = null) {
	if (found === null || commandsOf(request).length === 0) return request;
	return { ...request, todo: { ...request.todo, steps: request.todo.steps.map((step) => (typeof step?.command === "string" && step.lost === undefined && found.has(step.command) ? { ...step, source: found.get(step.command) === null ? "pi" : { ...found.get(step.command), ...(COMMIT_RE.test(commit ?? "") ? { commit } : {}) } } : step)) } };
}
