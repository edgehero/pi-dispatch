import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { lstatSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";

/**
 * The `-c` pairs that stop a hostile repository config executing code on the worker HOST, outside any
 * container. `materialize.mjs` states the intent in one line and it is the whole of it: no hooks, no
 * external filters, no pager.
 *
 * A LEAF that imports nothing of ours, on `container-spec.mjs`'s precedent and for its reason. `materialize.mjs`
 * is the file three "keep in sync" comments already named as canonical, but it imports `flow-gate.mjs`
 * and `flow-gate.mjs` needs these flags too, so canonical-by-comment could not become
 * canonical-by-import without a cycle. The array moves here and the comments become imports.
 *
 * Seven sites carried this by hand and one of them -- `prepare-local.mjs` -- was missing
 * `core.fsmonitor`. Nothing was exploitable: its only command is `git rev-parse HEAD`, which does not
 * refresh the index, so the fsmonitor hook is never invoked, and the `.pi/` materialisation beside it
 * uses materialize's own hardened git. That is exactly the shape of a drift that survives review --
 * harmless in the copy that has it wrong, load-bearing in the six that have it right -- and it is why
 * this file exists rather than an eighth careful copy.
 *
 * `core.fsmonitor` is the one worth naming: it makes git run an operator-supplied command on any
 * index-refreshing read, and a local-folder job's agent can write `.git/config` inside `/workspace`, so
 * the value is attacker-controlled by construction on exactly the path that reads it.
 */
export const GIT_SAFE_CONFIG = Object.freeze(["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false"]);

/**
 * The whole prefix for a READ that must run no repository-supplied code. `-C <dir>` follows at the call
 * site, because two callers pass a `-C` and one (doctor's probe) supplies its own directory handling.
 *
 * Two constants rather than one: `prepare-github.mjs` INTERLEAVES its clone-specific locks
 * (`protocol.ext.allow`, an empty `credential.helper`) between the fsmonitor pair and `--no-pager`, so a
 * single flat prefix would not compose there and would force that file's argv to be reordered for the
 * convenience of this one.
 */
export const GIT_READ_FLAGS = Object.freeze([...GIT_SAFE_CONFIG, "--no-pager"]);

/** What a read has of transports: a name that is none. */
const NO_TRANSPORT = `none-${randomBytes(16).toString("hex")}`;

/** The most git may take of this machine's memory in one piece for a read (`GIT_ALLOC_LIMIT`). */
const ALLOC_MAX_BYTES = 256 * 1024 * 1024;

/**
 * The environment beside `GIT_READ_FLAGS`, for EVERY git that only reads a repository pi-dispatch did not just make itself: an
 * operator's folder, or a workspace a job wrote in. Such a read answers from what the repository holds.
 *
 * - `GIT_NO_LAZY_FETCH`: an object the repository does not hold is missing.
 * - `GIT_ALLOW_PROTOCOL`: no transport.
 * - `GIT_NO_REPLACE_OBJECTS`: the commit asked for is the commit read.
 * - `GIT_ALLOC_LIMIT`: a bound on what one read takes of this machine's memory.
 *
 * A missing object then ends the read as it does in any damaged repository, so each caller's own answer for that stands. A git
 * that fetches, and one over a repository pi-dispatch just made (`storeGitEnv`, host-clone.mjs), keeps its own environment.
 */
// env-internal: the worker's own environment, as each of these reads had it.
export function gitReadEnv(env = process.env) {
	return { ...env, GIT_ALLOW_PROTOCOL: NO_TRANSPORT, GIT_NO_LAZY_FETCH: "1", GIT_NO_REPLACE_OBJECTS: "1", GIT_ALLOC_LIMIT: String(ALLOC_MAX_BYTES) };
}

/** Where git stops looking up from `dir` for a repository: `dir` itself, and nothing above it. */
function nothingAbove(dir) {
	let real = dir;
	try { real = realpathSync.native(dir); } catch { /* not there: git says so */ }
	return { GIT_CEILING_DIRECTORIES: dirname(real) };
}

/** The environment without what says where a repository is: the folder that is named is the one that is read, wherever the worker was started. */
const PLACE_KEYS = ["GIT_DIR", "GIT_COMMON_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_NAMESPACE", "GIT_PREFIX"];
const withoutPlace = (env) => Object.fromEntries(Object.entries(env).filter(([key]) => !PLACE_KEYS.includes(key)));

/**
 * The environment of a read of `folder`, by what was asked: a folder with a `.git` is a repository of its own, so git looks there and
 * not in a repository above it. A folder without one is read as git reads it, as a part of the repository it lies in, where the caller
 * takes that at all.
 */
// env-internal: the worker's own environment, as each of these reads had it.
export function gitFolderEnv(folder, env = process.env) {
	let own = true;
	try { lstatSync(join(folder, ".git")); } catch { own = false; }
	return { ...gitReadEnv(withoutPlace(env)), ...(own && nothingAbove(folder)) };
}

/** The options every git that only reads is started with beside its environment: a time, after which it is ended and not asked to end. */
export const gitReadLimits = (timeoutMs = 60_000) => ({ timeout: timeoutMs, killSignal: "SIGKILL" });

const OID_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
/** The code of a reading that did not come to what the commit names. */
export const OBJECT_ALTERED = "GIT_OBJECT_ALTERED";
/** The code of an object that the repository names and does not hold. */
export const OBJECT_MISSING = "GIT_OBJECT_MISSING";
/** The code `execFile` gives a child that wrote more than its bound: what a listing or an object past its bound throws here too. */
const PAST_BOUND = "ERR_CHILD_PROCESS_STDIO_MAXBUFFER";
/** What one listing goes through: the bytes of its commit and of its folders all together, each counted as often as it is gone through, and how many folders. */
const LISTING_MAX_BYTES = 16 * 1024 * 1024;
const TREES_MAX = 10_000;
const coded = (message, code) => Object.assign(new Error(`git: ${message}`), { code });

/**
 * One git that is asked for objects by their ids, one after another, for as long as a reading lasts. `read` answers the object that was
 * asked for, or throws.
 */
function openObjects(start) {
	const child = start(["cat-file", "--batch"]);
	const closed = new Promise((resolve) => child.on("close", (code) => resolve({ code })));
	let broken = null;
	child.on("error", (error) => { broken ??= error; });
	child.stdin.on("error", () => {});
	const out = child.stdout[Symbol.asyncIterator]();
	let held = Buffer.alloc(0);
	async function more() {
		const { value, done } = await out.next();
		if (!done) return value;
		const { code } = await closed;
		throw broken ?? coded("the reading ended", code ?? null);
	}
	async function line() {
		let text = "";
		for (;;) {
			if (held.length === 0) held = await more();
			const end = held.indexOf(0x0a);
			text += held.toString("latin1", 0, end === -1 ? held.length : end);
			held = held.subarray(end === -1 ? held.length : end + 1);
			if (text.length > 256) throw coded("an answer does not read as one", 128);
			if (end !== -1) return text;
		}
	}
	async function take(length) {
		const parts = [];
		for (let left = length; left > 0;) {
			if (held.length === 0) held = await more();
			const part = held.subarray(0, left);
			parts.push(part);
			left -= part.length;
			held = held.subarray(part.length);
		}
		return Buffer.concat(parts, length);
	}
	return {
		async read(type, oid, maxBytes) {
			if (!OID_RE.test(oid)) throw coded("an object is asked by its whole id", 128);
			child.stdin.write(`${oid}\n`);
			const [id, kind, size] = (await line()).split(" ");
			if (id === oid && kind === "missing") throw coded(`a ${type} is not here`, OBJECT_MISSING);
			if (id !== oid || !/^\d{1,15}$/.test(size ?? "")) throw coded("an answer does not read as one", 128);
			if (kind !== type) throw coded(`a ${type} is not the one that was asked for`, OBJECT_ALTERED);
			if (Number(size) > maxBytes) throw coded(`a ${type} is past its bound`, PAST_BOUND);
			const bytes = await take(Number(size));
			await take(1);
			const is = createHash(oid.length === 40 ? "sha1" : "sha256").update(`${type} ${bytes.length}\0`).update(bytes).digest("hex");
			if (is !== oid) throw coded(`a ${type} is not the one that was asked for`, OBJECT_ALTERED);
			return bytes;
		},
	};
}

/** A folder's entries in their own order, one at a time: `<mode> <name>\0<id>`, the mode as git prints it and the id as long as the commit's. */
function* entriesOf(tree, idBytes) {
	for (let i = 0; i < tree.length; ) {
		const space = tree.indexOf(0x20, i);
		const end = space === -1 ? -1 : tree.indexOf(0, space + 1);
		const mode = space === -1 ? "" : tree.toString("latin1", i, space);
		if (end === -1 || end + 1 + idBytes > tree.length || !/^[0-7]{5,6}$/.test(mode)) throw coded("a folder does not read as one", 128);
		const name = tree.toString("utf8", space + 1, end);
		// No checkout makes such a name: it would be another place than the folder it stands in.
		if (name === "" || name === "." || name === ".." || name.includes("/") || name.toLowerCase() === ".git") throw coded("a folder holds a name that is none", 128);
		const bits = Number.parseInt(mode, 8);
		const kind = bits & 0o170000;
		const [type, shown] = kind === 0o100000 ? ["blob", bits & 0o100 ? "100755" : "100644"] : kind === 0o120000 ? ["blob", "120000"] : kind === 0o040000 ? ["tree", "040000"] : ["commit", "160000"];
		yield { mode: shown, type, name, oid: tree.toString("hex", end + 1, end + 1 + idBytes) };
		i = end + 1 + idBytes;
	}
}

/**
 * THE GIT OF A READ THAT DECIDES SOMETHING by what a pinned commit holds: whether a flow may start another, what becomes a job's
 * instructions, what a recovered folder is put back to. What it answers is what that commit names, from the commit down to the file, or
 * the reading ends (`OBJECT_ALTERED`).
 *
 * Answers the two reads those callers make, in git's own words and exit codes, so that they ask it as they ask git:
 *
 *   `ls-tree [-r] [-l] [-z] <commit> [--] [<path> ...]`   built from the folders read here, never from git's listing; a path as
 *                                                         git takes it, whole names alone, with a slash after it for what is in it
 *   `cat-file blob <id>`                                  a file's bytes
 *
 * `-l`'s sizes are the one thing taken on trust, since a caller judges them before it reads a file: the file it then reads may be no
 * longer than it said (`materialize.mjs` compares).
 *
 * ONE GIT FOR A READING. `git.reading(dir, run)` gives `run` a git over one process, for as many reads as it makes, ended with it; a read
 * on its own is a reading of one. `timeoutMs` is the time of the whole reading. The repository is the one at `dir`, never one above it.
 */
// env-internal: the worker's own environment, read at each reading, as each of these reads had it.
export function makeCommitGit({ at = (dir) => ["-C", dir], env = () => process.env, timeoutMs = 60_000 } = {}) {
	async function reading(dir, run) {
		const started = new Set();
		let late = false;
		const start = (args) => {
			const child = spawn("git", [...GIT_READ_FLAGS, ...at(dir), ...args], { env: { ...gitReadEnv(withoutPlace(env())), ...nothingAbove(dir) }, stdio: ["pipe", "pipe", "ignore"] });
			started.add(child);
			return child;
		};
		const timer = setTimeout(() => {
			late = true;
			for (const child of started) child.kill("SIGKILL");
		}, timeoutMs);
		let objects = null;
		const read = (...asked) => (objects ??= openObjects(start)).read(...asked);
		// One after another: they share the one process.
		let turn = Promise.resolve();
		const git = (_dir, args, options) => {
			const answer = turn.then(() => answerOf(args, options, { read, start }));
			turn = answer.catch(() => {});
			return answer;
		};
		try {
			return await run(git);
		} catch (error) {
			throw late ? coded("the reading took longer than its time", "ETIMEDOUT") : error;
		} finally {
			clearTimeout(timer);
			for (const child of started) child.kill("SIGKILL");
		}
	}
	const git = (dir, args, options) => reading(dir, (one) => one(dir, args, options));
	git.reading = reading;
	return git;
}

/** `run` over one reading of `git` where it has them (`makeCommitGit`), else over `git` as it is: a test's own. */
export const overOneReading = (git, dir, run) => (typeof git.reading === "function" ? git.reading(dir, run) : run(git));

async function answerOf(args, { raw = false, maxBuffer = 16 * 1024 * 1024 } = {}, { read, start }) {
	const [command, ...rest] = args.every((arg) => typeof arg === "string") ? args : [];
	let out = null;
	if (command === "cat-file" && rest.length === 2 && rest[0] === "blob") out = await read("blob", rest[1], maxBuffer);
	else if (command === "ls-tree") {
		const at = rest.findIndex((arg) => !["-z", "-r", "-l"].includes(arg));
		const flags = rest.slice(0, at);
		const [commit, ...named] = rest.slice(flags.length);
		const paths = named[0] === "--" ? named.slice(1) : named;
		if (at > 0 && flags.includes("-z")) out = Buffer.from(await listingOf({ commit, recursive: flags.includes("-r"), sizes: flags.includes("-l"), paths, maxBuffer }, { read, start }), "utf8");
	}
	if (out === null) throw coded("this read is not one of the two", 129);
	return raw ? out : out.toString("utf8");
}

async function listingOf({ commit, recursive, sizes, paths, maxBuffer }, { read, start }) {
	let bytes = 0;
	let visited = 0;
	const through = (length) => {
		bytes += length;
		visited += 1;
		if (bytes > LISTING_MAX_BYTES || visited > TREES_MAX) throw coded("a listing goes through too much", PAST_BOUND);
	};
	// A commit or a folder past its bound is no listing of too many files: it is one nobody reads.
	const node = (type, oid) => read(type, oid, LISTING_MAX_BYTES).catch((error) => { throw error?.code === PAST_BOUND ? coded(`a ${type} is too large to read`, 128) : error; });
	const text = await node("commit", commit);
	through(text.length);
	const root = /^tree ([0-9a-f]+)\n/.exec(text.toString("latin1", 0, 80))?.[1];
	if (root?.length !== commit.length) throw coded("a commit does not read as one", 128);
	// The folders as they were read, for one that stands in several places: never their entries, which take many times the room.
	const trees = new Map();
	const children = async (oid) => {
		if (!trees.has(oid)) trees.set(oid, await node("tree", oid));
		through(trees.get(oid).length);
		return entriesOf(trees.get(oid), commit.length / 2);
	};
	const records = [];
	let length = 0;
	const say = (entry, path) => {
		records.push({ ...entry, path });
		length += entry.oid.length + path.length + 24;
		if (length > maxBuffer) throw coded("a listing is past its bound", PAST_BOUND);
	};
	const below = async (oid, base) => {
		for (const entry of await children(oid)) {
			if (recursive && entry.type === "tree") await below(entry.oid, `${base}${entry.name}/`);
			else say(entry, `${base}${entry.name}`);
		}
	};
	// Down the names of `path` from the root: every entry of that name, as git lists them where a folder holds one twice.
	const along = async (oid, base, names, inside) => {
		for (const entry of await children(oid)) {
			if (entry.name !== names[0]) continue;
			const path = `${base}${entry.name}`;
			if (names.length > 1) { if (entry.type === "tree") await along(entry.oid, `${path}/`, names.slice(1), inside); }
			else if (entry.type === "tree" && (recursive || inside)) await below(entry.oid, `${path}/`);
			else if (!inside) say(entry, path);
		}
	};
	if (paths.length === 0) await below(root, "");
	for (const path of paths) await along(root, "", path.replace(/\/$/, "").split("/"), path.endsWith("/"));
	const size = sizes ? await sizesOf([...new Set(records.filter((r) => r.type === "blob").map((r) => r.oid))], start) : null;
	return records.map((r) => `${r.mode} ${r.type} ${r.oid}${size === null ? "" : ` ${(size.get(r.oid) ?? "-").padStart(7)}`}\t${r.path}\0`).join("");
}

/** What the repository says each file's length is, `BAD` for one it does not hold, as `ls-tree -l` does. */
async function sizesOf(oids, start) {
	const size = new Map();
	if (oids.length === 0) return size;
	const child = start(["cat-file", "--batch-check=%(objectname) %(objecttype) %(objectsize)"]);
	let broken = null;
	const closed = new Promise((resolve) => child.on("close", (code) => resolve(code)));
	child.on("error", (error) => { broken ??= error; });
	child.stdin.on("error", () => {});
	child.stdin.end(`${oids.join("\n")}\n`);
	let text = "";
	for await (const part of child.stdout) {
		text += part.toString("latin1");
		if (text.length > oids.length * 128) throw coded("an answer does not read as one", 128);
	}
	const code = await closed;
	if (broken !== null || code !== 0) throw broken ?? coded("the sizes were not read", code);
	const lines = text.split("\n").slice(0, -1);
	if (lines.length !== oids.length) throw coded("an answer does not read as one", 128);
	for (const [i, line] of lines.entries()) {
		const [oid, type, bytes] = line.split(" ");
		if (oid !== oids[i]) throw coded("an answer does not read as one", 128);
		if (type === "missing") size.set(oid, "BAD");
		else if (type !== "blob") throw coded("a blob is not the one that was asked for", OBJECT_ALTERED);
		else size.set(oid, bytes);
	}
	return size;
}

/**
 * The flags for every git spawned against the WORKSPACE CHECKPOINT STORE (issue #645). Unlike the two
 * constants above, which guard a read of a repository the worker cloned, the store is written while a
 * paid job is paused, from a tree the agent fully controls, so the prefix pins every knob that could make
 * git run a program, sign, prompt, or do background work in the middle of that window:
 *
 * - `protocol.ext.allow=never` and an empty `credential.helper`: the store only ever talks `file://`, and
 *   nothing it does may reach a helper or an `ext::` command.
 * - `commit.gpgSign`/`tag.gpgSign=false`: `gpg.program` is a command, and a signing default in some
 *   config would run it on the host.
 * - `gc.auto=0`, `maintenance.auto=false`: an auto-gc forked mid-snapshot holds the store's packs while
 *   the checkpointer repacks on its own schedule; two writers on one object store is the race to avoid.
 * - `core.protectNTFS`/`core.protectHFS=true`: git's own dotgit folding, on whatever the host is, so the
 *   store refuses the same names `checkpoint-paths.mjs` does.
 * - `transfer.fsckObjects`/`fetch.fsckObjects=true`: the base fetch is the one place objects arrive from
 *   outside; a malformed tree there (a `..` entry, a `.GIT`) is refused before it is ever stored.
 * - `core.untrackedCache=false`: the untracked cache is written into the index of whatever work tree git
 *   was pointed at; the one command given a work tree (`check-ignore`) must write nothing there.
 */
export const STORE_GIT_FLAGS = Object.freeze([
	...GIT_SAFE_CONFIG,
	"-c",
	"protocol.ext.allow=never",
	"-c",
	"credential.helper=",
	"-c",
	"commit.gpgSign=false",
	"-c",
	"tag.gpgSign=false",
	"-c",
	"gc.auto=0",
	"-c",
	"maintenance.auto=false",
	"-c",
	"core.protectNTFS=true",
	"-c",
	"core.protectHFS=true",
	"-c",
	"transfer.fsckObjects=true",
	"-c",
	"fetch.fsckObjects=true",
	"-c",
	"core.untrackedCache=false",
	"--no-pager",
]);

/**
 * Beside the store's environment, for every git of it: it asks no remote for what it lacks, and the one transport it has is a file on this
 * machine, which the base is taken over by. What that fetch starts on the other side is given the same.
 */
export const STORE_STAYS_HERE = Object.freeze({ GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "file" });

/**
 * The environment for a store git, built FROM NOTHING rather than from `process.env`. A spread would carry
 * whatever the worker's own environment holds into git: `GIT_DIR`/`GIT_WORK_TREE` from a developer shell,
 * `GIT_SSH_COMMAND`, `GIT_EXTERNAL_DIFF`, `GIT_CONFIG_PARAMETERS` (every one of them a way to run a
 * program or read another repository), plus every secret the worker holds. A deny list would have to name
 * all of those and every one git adds later; an allow list of exactly what git needs cannot drift that way.
 *
 * `HOME` and `XDG_CONFIG_HOME` both point at an empty per-run directory, so neither `~/.gitconfig` nor
 * `$XDG_CONFIG_HOME/git/{config,attributes,ignore}` can exist; `GIT_CONFIG_GLOBAL=/dev/null` says the same
 * for the global file, and the two NOSYSTEM switches for the system ones. `GIT_OPTIONAL_LOCKS=0` keeps a
 * status-like read from writing an index; `GIT_NO_REPLACE_OBJECTS` stops a `refs/replace` ref swapping the
 * object a commit names; `GIT_PROTOCOL_FROM_USER=0` turns every "user"-policy protocol off by default (the
 * two `file://` fetches re-enable `file` explicitly, at their call sites). `LC_ALL=C` keeps any message we
 * match on in one language.
 */
// env-internal PATH: the worker's own search path, passed through so the store git finds its helpers (`git-upload-pack`).
export function storeGitEnv({ gitDir, home, path = process.env.PATH }) {
	// Empty and relative PATH entries are dropped: both resolve against the CWD, so a `git-upload-pack`
	// (or any helper git execs) found there would be whatever the directory git runs in happens to hold.
	const safePath = String(path ?? "")
		.split(":")
		.filter((entry) => entry.startsWith("/"))
		.join(":");
	return {
		PATH: safePath || "/usr/bin:/bin",
		HOME: home,
		XDG_CONFIG_HOME: home,
		GIT_DIR: gitDir,
		GIT_CONFIG_NOSYSTEM: "1",
		GIT_CONFIG_GLOBAL: "/dev/null",
		GIT_ATTR_NOSYSTEM: "1",
		GIT_TERMINAL_PROMPT: "0",
		GIT_OPTIONAL_LOCKS: "0",
		GIT_NO_REPLACE_OBJECTS: "1",
		GIT_PROTOCOL_FROM_USER: "0",
		LC_ALL: "C",
	};
}
