/**
 * The skills on a repository's default branch, read by this host with no job and no model (issue #1355, `DES-SKILLS-PAGE`):
 * one shallow `git fetch`, which serves all four forges alike, of as little of the repository as names its skills, into a
 * scratch folder this removes.
 *
 * WHAT THE REPOSITORY CAN DO TO THIS HOST is the risk here, since its files are its authors'. The read is the merge gate's
 * change set read (`readChangeSet`) with tighter bounds:
 *
 *   no code    a bare scratch repository, no checkout, no hook, filter, submodule or `ext::` transport, an environment made
 *              from nothing. Files are written out by `materializePiDir`, by object id to paths rebuilt from checked parts, and
 *              each is then read and named as a job's are (`skillsIn`), never run
 *   bytes      the server is asked for no file at all (`--filter=blob:none`), then for the skills' alone. A server that
 *              ignores the filter sends every file, and one that lies sends anything: so each file git writes is held to
 *              `treeBytes` or `blobBytes` by the kernel (`ulimit -f`), not by what the server says. A blob is streamed past
 *              1 MiB, and no one allocation passes `allocBytes`, so a small pack cannot unpack into this host's memory
 *   count      at most `entries` files are asked for, and the materialiser's caps decide the rest: a repository past them has
 *              its jobs refused, and the read says which
 *   time       each command and the whole read have a limit, and a command is ended with its whole process group: git's
 *              `git-remote-https` outlives a git that is killed, with the token in its environment. One that outlives this
 *              worker ends itself where the forge sends less than 1000 bytes a second for 20 seconds
 *
 * THE CREDENTIAL is the read token a job's clone of the repository takes. It reaches git through the askpass helper's
 * environment alone, in no argument, URL or file, and only for the commands that go to the forge. Redirects are not followed:
 * the helper answers whoever asks, so one would hand the token to the host it names. No answer and no log line holds git's
 * own words, which can name the URL. The scratch folder and the helper in it are removed after the read, and what a worker
 * that was killed left of them by the first read an hour later.
 *
 * WHAT IT READS is the tip of the branch the forge calls HEAD, so what the next job would pin, and not what any job has.
 */
import { accessSync, chmodSync, constants, lstatSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { createAskpassHelper, hardenedCloneArgs, hostCloneEnvironment } from "./host-clone.mjs";
import { materializePiDir, PI_ALLOWED_PATHS, PI_LIMITS } from "./materialize.mjs";
import { escapeControls } from "./projects.mjs";
import { readingTime } from "./skill-file.mjs";
import { listedFacts, listSkills, SKILL_LIST_LIMITS } from "./skill-listing.mjs";
import { skillsIn } from "./skill-steps-read.mjs";
import { execFile, spawn } from "node:child_process";

/** The read's bounds, above. `treeBytes` is the commit's folders, of a whole repository, and `blobBytes` its skills' files. */
export const REPOSITORY_SKILLS_LIMITS = Object.freeze({ entries: 1024, treeBytes: 64 << 20, blobBytes: 16 << 20, allocBytes: 128 << 20, outputBytes: 1 << 20, commandMs: 20_000, totalMs: 45_000 });

/** The scratch folder's name, the read's own, and how old one is before it is nobody's any more. */
export const SCRATCH = "pi-dispatch-skills-";
const SCRATCH_OLD_MS = 60 * 60_000;
const SHA_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const BRANCH_RE = /^[A-Za-z0-9][A-Za-z0-9._/+@-]{0,99}$/;
/** The flags of every command here, beside the host clone's: keep a pack as it came, stream a large blob, follow no redirect, give up on a server that drips, fork no upkeep. */
export const READ_FLAGS = Object.freeze(["-c", "fetch.unpackLimit=1", "-c", "core.bigFileThreshold=1m", "-c", "http.followRedirects=false", "-c", "http.lowSpeedLimit=1000", "-c", "http.lowSpeedTime=20", "-c", "gc.auto=0", "-c", "maintenance.auto=false"]);

/** A limit already below the one asked for holds as it is; no limit at all is no read. Ending a process over it leaves no core file, which would hold the token. */
const HELD_TO_FILE_SIZE = 'ulimit -c 0 2>/dev/null; { ulimit -f "$1" 2>/dev/null || [ "$(ulimit -f)" != unlimited ]; } && shift && exec "$@"';

const isProgram = (path) => {
	try {
		accessSync(path, constants.X_OK);
		return true;
	} catch {
		return false;
	}
};
/**
 * The git to run. On a Mac `/usr/bin/git` is not git but Apple's `xcrun`, which finds it and keeps where, in one file, for every home
 * folder it was asked from. Each read here has a new one, so each made that file longer, and under the limit above, meant for git, a write of the
 * whole file ended the command: a repository of one file was `too-large` (issue #1812: the file was 42 MB). So `xcrun` is asked once, by every read
 * that starts meanwhile together, from this process's own home and with no limit, and git itself is run. It is asked again where that git is gone
 * (an Xcode that moved) or it had no answer, and then `git` is run, as before.
 */
export function makeGitProgram({ platform = process.platform, apples = "/usr/bin/git", ask = askXcrun } = {}) {
	let found = null;
	let asking = null;
	return async (path) => {
		if (platform !== "darwin") return "git";
		if (String(path ?? "").split(":").filter(Boolean).map((dir) => join(dir, "git")).find(isProgram) !== apples) return "git";
		if (found !== null && isProgram(found)) return found;
		asking ??= ask().finally(() => (asking = null));
		const said = await asking;
		found = isAbsolute(said) && said !== apples && isProgram(said) ? said : null;
		return found ?? "git";
	};
}
/** From the worker's own home, the key of `xcrun`'s list, so that asking adds one line to it for good. */
export const askXcrun = ({ run = execFile, home = homedir() } = {}) => new Promise((resolve) => run("/usr/bin/xcrun", ["--find", "git"], { env: { PATH: "/usr/bin:/bin", HOME: home }, timeout: REPOSITORY_SKILLS_LIMITS.commandMs, encoding: "utf8" }, (error, stdout) => resolve(error ? "" : stdout.trim())));
const gitProgram = makeGitProgram();

const notStarted = () => Object.assign(new Error("git was not started"), { name: "AbortError" });
/** `promise`, or the stop where that comes first: which git to run is asked outside the command's own time. */
const orStop = (promise, signal) => new Promise((resolve, reject) => {
	const stop = () => reject(notStarted());
	signal?.addEventListener("abort", stop, { once: true });
	promise.then(resolve, reject).finally(() => signal?.removeEventListener("abort", stop));
});

/** How much of git's own words is kept, for `fetchFault` to read. */
const STDERR_KEEP = 64 * 1024;

/**
 * One git command with each file it writes held to `fileBytes`. `ulimit -f` counts blocks of 512 bytes in POSIX `sh`, and a
 * process that writes past it is ended by the kernel, helpers included. Windows has no such limit: the time is what holds
 * there. In a process group of its own, which is ended with it: at its time, at the read's, past `maxBuffer`, and as git
 * exits, for a helper that did not. Rejects with `{ code, signal, killed, stderr }`, as `execFile` does.
 */
export async function boundedGit(cwd, args, { env, timeout, signal, fileBytes, raw = false, maxBuffer = REPOSITORY_SKILLS_LIMITS.outputBytes, platform = process.platform, program: find = gitProgram }) {
	if (signal?.aborted) throw notStarted();
	const program = await orStop(find(env?.PATH), signal);
	const [file, argv] = platform === "win32" || !fileBytes ? [program, args] : ["/bin/sh", ["-c", HELD_TO_FILE_SIZE, "sh", String(Math.ceil(fileBytes / 512)), program, ...args]];
	return new Promise((resolve, reject) => {
		if (signal?.aborted) return reject(notStarted());
		const grouped = platform !== "win32";
		const child = spawn(file, argv, { cwd, env, stdio: ["ignore", "pipe", "pipe"], detached: grouped });
		const chunks = [];
		let size = 0;
		let stderr = "";
		let ended = null;
		const endAll = () => {
			if (child.pid === undefined) return;
			try {
				if (grouped) process.kill(-child.pid, "SIGKILL");
				else child.kill("SIGKILL");
			} catch {} // nobody is left in it
		};
		const end = (why) => {
			ended ??= why;
			endAll();
		};
		const timer = setTimeout(() => end({ killed: true }), timeout);
		const onAbort = () => end({ name: "AbortError" });
		signal?.addEventListener("abort", onAbort, { once: true });
		child.stdout.on("data", (chunk) => {
			size += chunk.length;
			if (size > maxBuffer) end({ code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" });
			else chunks.push(chunk);
		});
		child.stderr.on("data", (chunk) => (stderr = (stderr + chunk).slice(0, STDERR_KEEP)));
		child.on("error", (error) => (ended ??= { code: error.code }));
		child.on("exit", endAll);
		child.on("close", (code, by) => {
			clearTimeout(timer);
			signal?.removeEventListener("abort", onAbort);
			if (ended === null && code === 0) return resolve(raw ? Buffer.concat(chunks) : Buffer.concat(chunks).toString("utf8"));
			reject(Object.assign(new Error("git ended without an answer"), { code, signal: by, killed: false, stderr, ...ended }));
		});
	});
}

/** The closed word for a command that failed, from git's exit and its message in the C locale. */
export function fetchFault(error) {
	if (error?.name === "AbortError" || error?.killed === true) return "timeout";
	// Its own words alone, on standard error.
	const text = String(error?.stderr ?? "");
	if (error?.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" || error?.signal === "SIGXFSZ" || /attempting to allocate .* over limit/.test(text)) return "too-large";
	// The kernel ends git's helper where it writes past the limit, so git has nothing to say but that the helper ended; a pack
	// that broke on the way has the helper's own line beside it.
	const said = text.split("\n").filter((line) => /^(?:fatal|error): /.test(line));
	if (said.length > 0 && said.every((line) => /died of signal (?:25|31)\b|invalid index-pack output|unpack-objects failed/.test(line))) return "too-large";
	if (/returned error: 30\d|redirect/i.test(text)) return "redirected";
	if (/Authentication failed|could not read (?:Username|Password)|returned error: 40[13]|HTTP Basic: Access denied/i.test(text)) return "refused";
	if (/returned error: 404|repository '[^']*' not found|Repository not found/i.test(text)) return "not-found";
	if (/Could not resolve host|Failed to connect|Connection (?:refused|reset|timed out)|Operation timed out|returned error: 5\d\d|unexpected disconnect|early EOF|the remote end hung up/i.test(text)) return "no-answer";
	return "failed";
}

/** The object id of one `ls-tree -z` record, `<mode> <type> <oid>\t<path>`. */
export const oidOf = (record) => record.slice(0, record.indexOf("\t")).split(" ")[2];

/** The commit and the branch HEAD names, from `git ls-remote --symref <url> HEAD`, which may list other refs of that name. */
export function remoteHeadOf(output) {
	let commit = null;
	let branch = null;
	for (const line of String(output).split("\n")) {
		const [value, name] = line.split("\t");
		if (name !== "HEAD") continue;
		if (value.startsWith("ref: refs/heads/")) branch = BRANCH_RE.test(value.slice(16)) ? value.slice(16) : null;
		else if (SHA_RE.test(value)) commit = value;
	}
	return { commit, branch };
}

/**
 * The tip of a repository's default branch, with the files under `paths` and nothing else: the fetch above, with every bound
 * of it. `remoteUrl` is its tokenless http(s) clone URL and `token` the read credential, or null where the forge needs none.
 * `known`, a commit already read, is not read again. `take({ run, gitDir, dir, at, listed })` answers what the caller makes of the
 * files, `at` the commit and its branch, `listed` the `ls-tree -z` records of the blobs under `paths`, `run` git in the scratch
 * repository; `past(at)` is the answer for more files than `limits.entries`. Answers, never throws, one of the callers' own or:
 *
 *   { state: "same", commit, branch? }   HEAD is still `known`
 *   { state: "empty" }                   the repository has no commit
 *   { state: "unread", why }             a word of `REPOSITORY_SKILLS_WHY`
 */
export async function readRepositoryHead({ remoteUrl, token = null, known = null, paths, take, past, git = boundedGit, askpass = createAskpassHelper, env = process.env, platform = process.platform, tmp = tmpdir(), limits = REPOSITORY_SKILLS_LIMITS, signal, now = Date.now }) {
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
		const run = (cwd, args, over = {}) => git(cwd, hardenedCloneArgs([...READ_FLAGS, ...args]), { env: clean, timeout: limits.commandMs, signal: stop, platform, ...over });
		const gitDir = join(dir, "repo.git");
		await run(dir, ["init", "--bare", "-q", "repo.git"]);
		await run(gitDir, ["remote", "add", "origin", remoteUrl]);
		const { commit, branch } = remoteHeadOf(await run(gitDir, ["ls-remote", "--symref", "origin", "HEAD"], { env: netEnv }));
		if (commit === null) return { state: "empty" };
		const at = { commit, ...(branch === null ? {} : { branch }) };
		if (commit === known) return { state: "same", ...at };
		const fetch = (args, over) => run(gitDir, ["fetch", "--no-tags", "--no-recurse-submodules", "--no-write-fetch-head", "--filter=blob:none", ...args], { env: netEnv, fileBytes: limits.blobBytes, ...over });
		// After a fetch with a filter git asks the forge by itself for each file it lacks, on a command that names one. Without
		// its promisor a missing file is an error, so every request here is one this makes. Either key makes one of the remote.
		const forget = async () => {
			for (const key of ["promisor", "partialclonefilter"]) await run(gitDir, ["config", "--unset-all", `remote.origin.${key}`]);
		};
		await fetch(["--depth=1", "origin", commit], { fileBytes: limits.treeBytes });
		// Names and object ids alone: a size is asked of the file, which is not here yet.
		const listed = String(await run(gitDir, ["ls-tree", "-r", "-z", commit, ...paths])).split("\0").filter((record) => / blob /.test(record.slice(0, 13)));
		if (listed.length > limits.entries) return past(at);
		const oids = [...new Set(listed.map(oidOf))].filter((oid) => SHA_RE.test(oid));
		await forget();
		// A server that ignored the filter has sent every file already, and may refuse to be asked for one by its id.
		if (oids.length > 0 && !(await run(gitDir, ["cat-file", "-e", oids[0]]).then(() => true, () => false))) {
			await fetch(["origin", ...oids]);
			await forget();
		}
		return await take({ run, gitDir, dir, at, listed });
	} catch (error) {
		return { state: "unread", why: ended.aborted ? "timeout" : fetchFault(error) };
	} finally {
		if (dir !== null) removeScratch(dir);
	}
}

/**
 * Read one repository: `remoteUrl` its tokenless http(s) clone URL and `token` the read credential, or null where the forge
 * needs none. `known`, a commit already read, is not read again. Answers, never throws:
 *
 *   { state: "read", commit, branch?, author?, committedAt?, skills, more, unnamed, unknown? }   skill-listing.mjs's list
 *   { state: "same", commit, branch? }       HEAD is still `known`
 *   { state: "empty" }                       the repository has no commit
 *   { state: "over", commit, branch?, reason }   its `.pi/` is past the materialiser's caps, so its jobs are refused for `reason`
 *   { state: "unread", why }                 a word of `REPOSITORY_SKILLS_WHY`
 */
export async function readRepositorySkills({ limits = REPOSITORY_SKILLS_LIMITS, ...given } = {}) {
	return readRepositoryHead({ ...given, limits, paths: PI_ALLOWED_PATHS, past: (at) => ({ state: "over", ...at, reason: "pi-too-many-files" }), take: async ({ run, gitDir, dir, at, listed }) => {
		const jobDir = join(dir, "job");
		mkdirSync(jobDir);
		// The list needs every file's name and size, which the caps are judged by, and the bytes of a SKILL.md alone: any other
		// is written out empty, so a skill with fifty references costs no fifty processes.
		const wanted = new Set(listed.filter((record) => record.endsWith("/SKILL.md")).map(oidOf));
		const read = (cwd, args, { raw = false, maxBuffer = limits.outputBytes } = {}) => (args[0] === "cat-file" && !wanted.has(args[2]) ? Buffer.alloc(0) : run(cwd, args, { raw, maxBuffer: Math.max(maxBuffer, PI_LIMITS.maxFileBytes + 1) }));
		const got = await materializePiDir({ gitDir, sha: at.commit, destDir: jobDir, git: read });
		if (got.outcome === "policy") return { state: "over", ...at, reason: got.reason };
		const skills = join(jobDir, "pi", "skills");
		const within = readingTime();
		const list = await listSkills(await skillsIn({ mount: jobDir, roots: [skills], base: skills }, { max: SKILL_LIST_LIMITS.skills, within, look: listedFacts }), { within });
		return { state: "read", ...at, ...(await commitFacts(run, gitDir, at.commit)), ...list };
	} });
}

/** Who wrote the commit and when it was made, from the commit the fetch brought, so at the cost of no other request. */
export async function commitFacts(run, gitDir, commit) {
	const [name = "", seconds = ""] = String(await run(gitDir, ["log", "-1", "--no-show-signature", "--format=%an%x00%ct", commit]).catch(() => "")).replace(/\n$/, "").split("\0");
	const author = escapeControls([...name.slice(0, 200)].slice(0, 64).join("").toWellFormed()).trim();
	const at = /^[0-9]{1,12}$/.test(seconds) ? Number(seconds) * 1000 : NaN;
	return { ...(author === "" ? {} : { author }), ...(Number.isSafeInteger(at) && at > 0 && at < 8.64e15 ? { committedAt: new Date(at).toISOString() } : {}) };
}

/** What a worker that was killed in the middle of a read left behind, an hour old at least, so never another worker's read under way. */
export function sweepScratch(tmp, now) {
	try {
		for (const name of readdirSync(tmp)) {
			if (!name.startsWith(SCRATCH)) continue;
			const path = join(tmp, name);
			const stat = lstatSync(path);
			if (stat.isDirectory() && stat.uid === (process.getuid?.() ?? stat.uid) && now() - stat.mtimeMs > SCRATCH_OLD_MS) removeScratch(path);
		}
	} catch {} // a folder that does not list, or one that went in between, is no reason not to read
}

/** The scratch folder gone, its read-only files and all. A folder that stays is this host's disk, never the read's answer. */
export function removeScratch(dir) {
	try {
		rmSync(dir, { recursive: true, force: true, maxRetries: 2 });
	} catch {
		try {
			chmodSync(dir, 0o700);
			rmSync(dir, { recursive: true, force: true });
		} catch {}
	}
}
