/**
 * A forge run's kept files read from the host that kept them (issue #942, `INT-ARTIFACTS-CHANNEL`): a console on another
 * host asks for a run's manifest and then a file a chunk at a time, over the deployment's own authenticated Valkey,
 * beside the history channel (`history-reader.mjs`). The worker subscribes to `artifacts:request:<host>` and answers on
 * `artifacts:reply:<nonce>`.
 *
 * PUB/SUB AND NOTHING ELSE: no key, no retained copy, no queued job and no listener on the host's network. The bytes go
 * a chunk at a time (`ARTIFACTS_CHUNK_BYTES`, one request per chunk, the reader asking for the next only once the last
 * answered), so no message carries more than one chunk and nothing stores a file. Retention stays with the host that
 * kept the files: a run its sweep removed is `missing`, and an earlier worker that does not subscribe never answers.
 *
 * WHAT A REQUEST CAN NAME: a run's id and a file's name, never a path. The folder is `artifactRunDirOf(run)` and the
 * file is the manifest's entry of that name, so a name the manifest does not list opens nothing under `files/`. The
 * run's folder and its `files/` are `lstat`ed and refused unless plain folders; the manifest and the file are opened
 * `O_NOFOLLOW` and held to plain files by `fstat`; the manifest is read bounded and must be this run's. Every chunk
 * request carries the digest its reader holds, and a file whose digest or size no longer matches the manifest is
 * `changed`. The reader holds the bytes to the manifest it validated; this side never vouches for a whole file.
 *
 * TWO DIFFERENCES FROM THE HISTORY CHANNEL, on purpose. Up to `ARTIFACTS_HOST_CONCURRENCY` requests at once rather
 * than one, with its own count, so a download never starves history browsing and two readers can share a host. And
 * stateless: the manifest is read again for every request and nothing stays open between requests, so there is no
 * cursor to expire and no handle to leak.
 *
 * A RESIDENT'S PAGES (issue #1162): a request names `resident` in place of `run`, and is answered from that resident's
 * folder of the same store (`.residents/<name>`, `residentPagesDirOf`) by the same rules, its manifest the pages one
 * (`residentPagesManifestOf`) and naming that resident. A host of an earlier release knows no `resident` and answers
 * `invalid-request`; the readers say so as `host-earlier`, since a request they built is one every host of this release
 * takes.
 *
 * A WEEK'S PICTURE (issue #1668): a request names `week`, `<project>.<Monday>`, and is answered from that picture's folder of the same store
 * (`.weeks/<project>.<Monday>`, `weekPictureDirOf`) by the rules of a run's files, its manifest naming it in the run's place. Every such file is
 * marked, so all below about a marked file holds for it. An earlier host answers `invalid-request` (`host-earlier`), and the list
 * leaves it out: a project's Progress page draws it.
 *
 * THE PICTURES OF AN AUTOMATION'S QUESTION (issue #1704): a request names `ask`, `<question id>.<start of its digest>`, and is answered from that
 * ask's folder of the same store (`.asks/`, `askPicturesDirOf`), as a week's picture is and with the same rules: every file of it is marked.
 *
 * A FILE A TASK WAS GIVEN (issue #1895): a request names `given`, the file's id, and is answered from its folder (`.given/`, `givenDirOf`) by the
 * same rules. A worker asks for one too, where a run of it needs a file that another machine keeps (given-files.mjs).
 *
 * A FILE A REQUEST NAMED (issue #1405) is an operator's. This host has no roles, so the console that asks keeps the rule,
 * and two things here hold it to that. The manifest goes out marked, as version 2, which a console of an earlier release
 * refuses whole, so it learns neither the name nor the digest a chunk is asked by. And a chunk of a marked file is sent
 * only to a request that says `operator: true`, so a reader that does not know the rule gets no byte of one. The key is
 * sent for a marked file alone: a host of an earlier release, which has none, refuses a request with a key it does not know.
 *
 * THE LIST (issue #1271): what this host keeps, newest first, a page of entries at a time, for the console's Kept pages. The
 * one request with no subject. The host names every folder itself, from its own store, and holds each to the rules above;
 * an entry says whose file it is, its name, size and type, when it was kept and until when, never a digest or a path. It is
 * bounded in names looked at and the time that takes, folders read, bytes read and entries sent. `cut` says which bound it
 * stopped at: `"older"` where it looked at every folder and read the newest, `"any"` where it did not look at them all, so the
 * newest can be missing too. `unread` says how many folders it could not take. A file a request named is left out whole
 * unless the request says `operator: true`, and nothing in the answer tells that one was. An earlier host answers
 * `invalid-request` (`host-earlier`).
 *
 * A LEAF: node builtins and `artifacts-record.mjs` only, so the console imports the readers without the worker.
 */
import { constants, promises as fsPromises } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { ARTIFACT_NAME_RE, ARTIFACT_RUN_DIR_RE, ARTIFACT_TYPES, ARTIFACTS_FILES_DIR, ARTIFACTS_MANIFEST, ARTIFACTS_MANIFEST_MAX_BYTES, ASK_PICTURES_STORE, GIVEN_STORE, GIVEN_STORE_MARK, RESIDENT_PAGES_STORE, WEEK_PICTURES_STORE, artifactRunDirOf, artifactsManifestOf, askPicturesDirOf, givenDirOf, residentPagesDirOf, residentPagesManifestOf, weekPictureDirOf } from "./artifacts-record.mjs";

/** The channel a host listens on (`<prefix><host>`) and the one a reader waits on (`<prefix><nonce>`). */
export const ARTIFACTS_REQUEST_PREFIX = "artifacts:request:";
export const ARTIFACTS_REPLY_PREFIX = "artifacts:reply:";
/** The largest request a host reads, in bytes of its JSON; a longer body is not parsed and gets no reply. */
export const ARTIFACTS_REQUEST_MAX = 1024;
/** Raw bytes per chunk: 256 KiB once base64, the history channel's largest message. */
export const ARTIFACTS_CHUNK_BYTES = 192 * 1024;
/** The largest reply a reader takes: a whole chunk in base64 and its few fields. */
export const ARTIFACTS_REPLY_MAX = 256 * 1024 + 1024;
/** Requests one host serves at once; the next is answered `host-busy`. */
export const ARTIFACTS_HOST_CONCURRENCY = 4;
/**
 * The list's bounds (issue #1271): entries a page, names looked at and for how long, folders read, bytes of manifests read,
 * lists at once. A look is a folder's name and its own time, no file opened: a list over 100000 took a second where measured.
 */
export const ARTIFACTS_LIST_MAX = 100;
export const ARTIFACTS_LIST_NAMES_MAX = 100_000;
export const ARTIFACTS_LIST_LOOK_MS = 2500;
export const ARTIFACTS_LIST_FOLDERS_MAX = 2000;
export const ARTIFACTS_LIST_BYTES_MAX = 32 * 1024 * 1024;
export const ARTIFACTS_LIST_CONCURRENCY = 1;
/**
 * Its times, from its start and inside the five seconds its reader waits (`ARTIFACTS_READ_MS`): past the first it reads no
 * further manifest, and at the second it answers with what it read, whatever the disk still owes it.
 */
export const ARTIFACTS_LIST_READ_MS = 4000;
export const ARTIFACTS_LIST_END_MS = 4500;
/** Disk calls that outlived their list before no further list is made: each holds one of the process's few file threads. */
export const ARTIFACTS_LIST_STUCK_MAX = 2;
/** How far past its reader's clock a kept time may be, as the console's ages take one ("now", when.mjs). Past it, it is not believed. */
export const ARTIFACTS_LIST_AHEAD_MS = 60_000;
/** Folders one list looks at, and manifests it reads, side by side. */
const ARTIFACTS_LIST_AT_ONCE = 16;
/** How long a reader waits for one reply unless told otherwise. */
export const ARTIFACTS_READ_MS = 5000;

const NONCE = /^[a-f0-9]{32}$/;
const HOST = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const RUN = /^[A-Za-z0-9._:-]{1,200}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const HOST_ERRORS = Object.freeze(["invalid-request", "artifacts-unreadable", "host-busy"]);
// Read only, never through a link, and without blocking: a FIFO in a file's place would otherwise hold the open, and with
// it one of the host's request slots, until something wrote to it. `fstat` then refuses it as no plain file.
const OPEN_FLAGS = constants.O_RDONLY | constants.O_NOFOLLOW | (constants.O_NONBLOCK ?? 0);
const token = () => randomBytes(16).toString("hex");
const objectOf = (v) => (v !== null && typeof v === "object" && !Array.isArray(v) ? v : null);
const keysAre = (m, keys) => Object.keys(m).length === keys.length && keys.every((k) => Object.hasOwn(m, k));
const isMissing = (e) => e?.code === "ENOENT";
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
const isTime = (v) => typeof v === "string" && ISO.test(v) && Number.isFinite(Date.parse(v));

/** Whose a list's entry is, as one word: `resident:<name>` or `run:<id>`, or null where it names neither or both. */
function whoseOf(e) {
	const run = Object.hasOwn(e, "run");
	if (run === Object.hasOwn(e, "resident")) return null;
	if (!run) return residentPagesDirOf(e.resident) === null ? null : `resident:${e.resident}`;
	return typeof e.run === "string" && RUN.test(e.run) && artifactRunDirOf(e.run) !== null ? `run:${e.run}` : null;
}

/** Whether a kept time (ISO, or millis) is later than the reader's clock `asOf` (millis) allows: a host's clock was ahead. */
export const keptAhead = (at, asOf) => (typeof at === "number" ? at : Date.parse(at)) > asOf + ARTIFACTS_LIST_AHEAD_MS;

/**
 * The list's order (issue #1271): the newest first, then whose, then the name. The console merges its hosts by it too. A time
 * that is still to come at `asOf`, the reader's clock, is no newest: such entries stand behind every other one.
 */
export function keptOrder(a, b, asOf = Infinity) {
	const letters = (x, y) => (x < y ? -1 : x > y ? 1 : 0);
	return keptAhead(a.at, asOf) - keptAhead(b.at, asOf) || Date.parse(b.at) - Date.parse(a.at) || letters(whoseOf(a), whoseOf(b)) || letters(a.name, b.name);
}

/** One entry of a list REBUILT from what a host sent, or null for anything out of shape. */
function keptEntryOf(raw) {
	const e = objectOf(raw);
	if (e === null) return null;
	const left = Object.hasOwn(e, "left");
	const request = Object.hasOwn(e, "request");
	const subject = Object.hasOwn(e, "run") ? "run" : "resident";
	if (whoseOf(e) === null || !keysAre(e, [subject, "name", "size", "type", "at", "until", ...(left ? ["left"] : []), ...(request ? ["request"] : [])])) return null;
	if ((left && (e.left !== true || subject !== "resident")) || (request && (e.request !== true || subject !== "run"))) return null;
	if (typeof e.name !== "string" || !ARTIFACT_NAME_RE.test(e.name) || !Number.isSafeInteger(e.size) || e.size < 0 || !ARTIFACT_TYPES.includes(e.type)) return null;
	if (!isTime(e.at) || (e.until !== null && !isTime(e.until))) return null;
	return { [subject]: e[subject], name: e.name, size: e.size, type: e.type, at: e.at, until: e.until, ...(left ? { left: true } : {}), ...(request ? { request: true } : {}) };
}

/** A list's request, or null: `limit`, its reader's clock (`asOf`), the last entry it holds (`after`) and whether an operator asks. */
function listRequestOf(m) {
	const paged = Object.hasOwn(m, "after");
	const operator = Object.hasOwn(m, "operator");
	if (!keysAre(m, ["id", "op", "limit", "asOf", ...(paged ? ["after"] : []), ...(operator ? ["operator"] : [])]) || (operator && m.operator !== true)) return null;
	if (!Number.isSafeInteger(m.limit) || m.limit < 1 || m.limit > ARTIFACTS_LIST_MAX || !isTime(m.asOf)) return null;
	let after = null;
	if (paged) {
		const a = objectOf(m.after);
		const whose = a === null ? null : whoseOf(a);
		if (whose === null || !keysAre(a, ["at", Object.hasOwn(a, "run") ? "run" : "resident", "name"]) || !isTime(a.at) || typeof a.name !== "string" || !ARTIFACT_NAME_RE.test(a.name)) return null;
		after = Object.hasOwn(a, "run") ? { at: a.at, run: a.run, name: a.name } : { at: a.at, resident: a.resident, name: a.name };
	}
	return { op: "list", limit: m.limit, asOf: Date.parse(m.asOf), after, operator };
}

/**
 * The request `m` as a host takes it, or null when it breaks a rule. Its `id` is the caller's to check. It names a run
 * (`run`), since issue #1162 a resident (`resident`), since issue #1668 a week's picture (`week`), since issue #1704 the pictures of a
 * question (`ask`), or since issue #1895 a file a task was given (`given`), exactly one of them, its key in the subject's place.
 */
function requestOf(m) {
	if (m.op === "list") return listRequestOf(m);
	const subject = ["resident", "week", "ask", "given"].find((key) => typeof m[key] === "string" && !Object.hasOwn(m, "run")) ?? "run";
	if (subject === "run" && (typeof m.run !== "string" || !RUN.test(m.run) || artifactRunDirOf(m.run) === null)) return null;
	if (subject === "resident" && residentPagesDirOf(m.resident) === null) return null;
	if (subject === "week" && weekPictureDirOf(m.week) === null) return null;
	if (subject === "ask" && askPicturesDirOf(m.ask) === null) return null;
	if (subject === "given" && givenDirOf(m.given) === null) return null;
	const of = { [subject]: m[subject] };
	if (m.op === "manifest") return keysAre(m, ["id", subject, "op"]) ? { op: "manifest", ...of } : null;
	const operator = Object.hasOwn(m, "operator");
	if (m.op !== "chunk" || !keysAre(m, ["id", subject, "op", "name", "sha256", "offset", ...(operator ? ["operator"] : [])]) || (operator && m.operator !== true)) return null;
	if (typeof m.name !== "string" || !ARTIFACT_NAME_RE.test(m.name) || typeof m.sha256 !== "string" || !SHA256.test(m.sha256)) return null;
	if (!Number.isSafeInteger(m.offset) || m.offset < 0 || m.offset % ARTIFACTS_CHUNK_BYTES !== 0) return null;
	return { op: "chunk", ...of, name: m.name, sha256: m.sha256, offset: m.offset, ...(operator ? { operator: true } : {}) };
}

/** Whether `path` is a plain folder: true, false for anything else (a link included), null when nothing is there. */
async function plainFolder(fs, path) {
	try {
		return (await fs.lstat(path)).isDirectory();
	} catch (e) {
		if (isMissing(e)) return null;
		throw e;
	}
}

async function plainFile(fs, path) {
	try {
		return (await fs.lstat(path)).isFile();
	} catch (e) {
		if (isMissing(e)) return false;
		throw e;
	}
}

/** Up to `length` bytes of `file` from `position`, fewer when it ends first. Positional, so nothing shares a cursor. */
async function readAt(file, length, position) {
	const buffer = Buffer.alloc(length);
	let got = 0;
	while (got < length) {
		const { bytesRead } = await file.read(buffer, got, length - got, position + got);
		if (bytesRead === 0) break;
		got += bytesRead;
	}
	return got === length ? buffer : buffer.subarray(0, got);
}

/**
 * The subject's manifest and folder, `{ missing }` when either is not there, or `{ error }`: a run's (`req.run`), or a
 * resident's pages (`req.resident`, issue #1162) a week's picture (`req.week`, issue #1668) a question's (`req.ask`, issue #1704) or a given file's (`req.given`, issue #1895), whose store folder must be a plain folder too. A list (issue #1271) names a
 * run by the folder it found (`req.folder`), which the manifest's own id must name, and spends from `budget`, the bytes it
 * may still read: `{ spent: true }` for a manifest past it.
 */
async function manifestOf(fs, storeDir, req, budget = null) {
	const inside = typeof req.resident === "string" ? RESIDENT_PAGES_STORE : typeof req.week === "string" ? WEEK_PICTURES_STORE : typeof req.ask === "string" ? ASK_PICTURES_STORE : typeof req.given === "string" ? GIVEN_STORE : null;
	if (inside !== null) {
		const store = await plainFolder(fs, join(storeDir, inside));
		// Issue #1895: a folder without the store's own mark is the place a disk was not mounted on. What is not there then is not gone.
		if (inside === GIVEN_STORE && (store === null || !await plainFile(fs, join(storeDir, GIVEN_STORE, GIVEN_STORE_MARK)))) return { error: "artifacts-unreadable" };
		if (store === null) return { missing: true };
		if (!store) return { error: "artifacts-unreadable" };
	}
	const runDir = join(storeDir, typeof req.resident === "string" ? residentPagesDirOf(req.resident) : typeof req.week === "string" ? weekPictureDirOf(req.week) : typeof req.ask === "string" ? askPicturesDirOf(req.ask) : typeof req.given === "string" ? givenDirOf(req.given) : req.folder ?? artifactRunDirOf(req.run));
	const folder = await plainFolder(fs, runDir);
	if (folder === null) return { missing: true };
	if (!folder) return { error: "artifacts-unreadable" };
	let file;
	try {
		file = await fs.open(join(runDir, ARTIFACTS_MANIFEST), OPEN_FLAGS);
		const st = await file.stat();
		if (!st.isFile() || st.size > ARTIFACTS_MANIFEST_MAX_BYTES) return { error: "artifacts-unreadable" };
		if (budget !== null && (budget.left -= st.size) < 0) return { spent: true };
		// One byte past what `fstat` said, so a manifest that grew since is caught at the bound rather than cut.
		const bytes = await readAt(file, st.size + 1, 0);
		if (bytes.length > ARTIFACTS_MANIFEST_MAX_BYTES) return { error: "artifacts-unreadable" };
		if (typeof req.resident === "string") {
			const manifest = residentPagesManifestOf(bytes.toString("utf8"));
			return manifest !== null && manifest.resident === req.resident ? { manifest, runDir } : { error: "artifacts-unreadable" };
		}
		const manifest = artifactsManifestOf(bytes.toString("utf8"));
		// Two job ids can share a folder (`a:b` and `a_b`), so the manifest must name this one.
		const named = typeof req.folder === "string" ? artifactRunDirOf(manifest?.jobId) === req.folder : manifest?.jobId === (req.week ?? req.ask ?? req.given ?? req.run);
		return manifest !== null && named ? { manifest, runDir } : { error: "artifacts-unreadable" };
	} catch (e) {
		return isMissing(e) ? { missing: true } : { error: "artifacts-unreadable" };
	} finally {
		await file?.close().catch(() => {});
	}
}

/**
 * What the store at `storeDir` keeps, newest first (issue #1271): `{ entries, more, cut, unread, ahead }`, at most `limit` entries
 * behind `after` (`keptOrder` at `asOf`, the reader's clock), the files a request named only for `operator`. `ahead` counts the
 * files whose time is still to come (`keptAhead`). The host's side of a list, and how a console reads the store on its own
 * machine, so the two are held to one set of rules. Throws where the store itself is no plain folder or cannot be listed.
 *
 * IT ENDS, WHATEVER THE DISK DOES. A slow disk is read until `ARTIFACTS_LIST_READ_MS`, and at `endMs` the list answers with what
 * it has. A disk call still open then cannot be taken back: it holds one of the process's file threads (four, unless its
 * environment says more) until the disk answers. So the caller keeps `stuck`, one Map for all its lists, and a list goes
 * past what an earlier one is still waiting for: a folder that hangs is counted `unread` and costs one thread, not one more
 * for every list, and a store that hangs is refused at once. With `ARTIFACTS_LIST_STUCK_MAX` open none is made. Each is
 * forgotten when the disk answers it.
 */
export async function listKeptFiles({ fs = fsPromises, storeDir, limit = ARTIFACTS_LIST_MAX, after = null, operator = false, asOf = Date.now(), stuck = new Map(), now = () => performance.now(), endMs = ARTIFACTS_LIST_END_MS }) {
	if (stuck.size >= ARTIFACTS_LIST_STUCK_MAX) throw new Error("the artifacts store has not answered an earlier list");
	const list = { open: new Set(), ended: false, answer: null };
	const work = readKeptFiles(list, { fs, storeDir, limit, after, operator, asOf, stuck, now });
	// Heard here, so a list that fails once nobody waits for it is no unhandled rejection.
	const done = work.then((value) => ({ value }), (error) => ({ error }));
	let timer;
	const late = new Promise((resolve) => { timer = setTimeout(() => resolve(null), endMs); });
	const got = await Promise.race([done, late]);
	clearTimeout(timer);
	if (got?.error) throw got.error;
	if (got) return got.value;
	list.ended = true;
	for (const path of list.open) stuck.set(path, list);
	if (list.answer === null) throw new Error("the artifacts store did not answer in time");
	return list.answer();
}

/**
 * `listKeptFiles`' reading. It fills `list` for the caller that may have to end it: `open`, the paths the disk was asked for and
 * has not answered, and `answer`, its result as far as it is, once every folder's time is known. With `ended` it asks no more.
 */
async function readKeptFiles(list, { fs, storeDir, limit, after, operator, asOf, stuck, now }) {
	const out = { entries: [], more: false, cut: false, unread: 0, ahead: 0 };
	const start = now();
	// One thing asked of the disk, known by its path while it is open; `HUNG` where an earlier list still waits for it.
	const HUNG = Symbol("hung");
	const asked = async (path, ask) => {
		if (list.ended) throw new Error("the list has ended");
		if (stuck.has(path)) return HUNG;
		list.open.add(path);
		try { return await ask(); } finally {
			list.open.delete(path);
			if (stuck.get(path) === list) stuck.delete(path);
		}
	};
	const needed = (got) => {
		if (got === HUNG) throw new Error("the artifacts store has not answered an earlier list");
		return got;
	};
	const root = needed(await asked(storeDir, () => plainFolder(fs, storeDir)));
	if (root === null) return out;
	if (!root) throw new Error("the artifacts store is no plain folder");
	const until = start + ARTIFACTS_LIST_LOOK_MS;
	let looked = 0;
	const foldersOf = async (at, subjectOfName) => {
		let dir;
		try { dir = needed(await asked(at, () => fs.opendir(at))); } catch (e) {
			if (isMissing(e)) return [];
			throw e;
		}
		const folders = [];
		let batch = [];
		const time = async () => {
			await Promise.all(batch.map(async ({ name, subject }) => {
				let st;
				const path = join(at, name);
				try { st = await asked(path, () => fs.lstat(path)); } catch (e) { if (!isMissing(e)) out.unread++; return; }
				if (st === HUNG) out.unread++;
				else if (st.isDirectory()) folders.push({ name, subject, mtimeMs: st.mtimeMs, ahead: keptAhead(st.mtimeMs, asOf) });
				else if (st.isSymbolicLink()) out.unread++;
			}));
			batch = [];
		};
		// Every folder's time before any manifest: a folder's names come in no order of time, so one not looked at can be the
		// newest. The names are taken one by one, so that a hung one of them is known by its own path and not by the store's.
		const names = dir[Symbol.asyncIterator]();
		try {
			for (;;) {
				const next = needed(await asked(at, () => names.next()));
				if (next.done) break;
				if (looked >= ARTIFACTS_LIST_NAMES_MAX || now() >= until) { out.cut = "any"; break; }
				looked++;
				const subject = subjectOfName(next.value.name);
				if (subject !== null && batch.push({ name: next.value.name, subject }) >= ARTIFACTS_LIST_AT_ONCE) await time();
			}
		} finally {
			// The iterator closes the folder it has begun, and `close` one it has not.
			await names.return?.();
			await dir.close?.().catch(() => {});
		}
		await time();
		// The newest folder first: its own time is when it was written, so a bound on what is read leaves the oldest out. One
		// whose time is still to come has none to go by, and is read after the rest.
		return folders.sort((a, b) => a.ahead - b.ahead || b.mtimeMs - a.mtimeMs || (a.name < b.name ? -1 : 1));
	};
	const kept = { entries: [], last: null };
	const order = (a, b) => keptOrder(a, b, asOf);
	// `kept.last` is the last entry of a page that was cut to its size: nothing behind it can be on the page, so nothing behind it is held.
	const trim = () => {
		kept.entries.sort(order);
		if (kept.entries.length <= limit) return;
		out.more = true;
		kept.entries = kept.entries.slice(0, limit);
		kept.last = kept.entries.at(-1);
	};
	const residentsDir = join(storeDir, RESIDENT_PAGES_STORE);
	const residents = await asked(residentsDir, () => plainFolder(fs, residentsDir));
	if (residents === false || residents === HUNG) out.unread++;
	const pages = residents === true ? await foldersOf(residentsDir, (name) => (residentPagesDirOf(name) === null ? null : { resident: name })) : [];
	const folders = [
		...pages,
		...await foldersOf(storeDir, (name) => (ARTIFACT_RUN_DIR_RE.test(name) ? { folder: name } : null)),
	];
	// Folder `n` was not read. Residents' folders stand first, so where no run's was read the newest can be missing, and so it can
	// where one left out has a time that says nothing.
	const leftOut = (n) => { if (out.cut !== "any") out.cut = n <= pages.length || folders.at(-1).ahead ? "any" : "older"; };
	if (folders.length > ARTIFACTS_LIST_FOLDERS_MAX) leftOut(ARTIFACTS_LIST_FOLDERS_MAX);
	const budget = { left: ARTIFACTS_LIST_BYTES_MAX };
	const read = folders.slice(0, ARTIFACTS_LIST_FOLDERS_MAX);
	let next = 0;
	list.answer = () => {
		if (next < read.length) leftOut(next);
		trim();
		return { ...out, entries: kept.entries };
	};
	for (; next < read.length && now() < start + ARTIFACTS_LIST_READ_MS; next += ARTIFACTS_LIST_AT_ONCE) {
		const batch = read.slice(next, next + ARTIFACTS_LIST_AT_ONCE);
		const found = await Promise.all(batch.map(({ name, subject }) => asked(join(typeof subject.resident === "string" ? residentsDir : storeDir, name), () => manifestOf(fs, storeDir, subject, budget))));
		if (list.ended) return out;
		for (const [n, got] of found.entries()) {
			const { subject } = batch[n];
			if (got === HUNG) { out.unread++; continue; }
			const { manifest, missing, spent } = got;
			if (spent) { leftOut(next + n); continue; }
			if (missing) continue;
			if (!manifest) { out.unread++; continue; }
			for (const f of manifest.files) {
				if (f.request === true && operator !== true) continue;
				const entry = keptEntryOf(typeof subject.resident === "string"
					? { resident: subject.resident, name: f.name, size: f.size, type: f.type, at: f.changedAt, until: f.keepUntil, ...(f.leftAt === null ? {} : { left: true }) }
					: { run: manifest.jobId, name: f.name, size: f.size, type: f.type, at: manifest.createdAt, until: manifest.keepUntil, ...(f.request === true ? { request: true } : {}) });
				// A manifest that passes and an entry that does not differ by a time no calendar has, or a run id no request takes.
				if (entry === null) { out.unread++; break; }
				if (keptAhead(entry.at, asOf)) out.ahead++;
				if (after !== null && order(after, entry) >= 0) continue;
				if (kept.last === null || order(kept.last, entry) > 0) kept.entries.push(entry);
			}
			if (kept.entries.length > 4 * ARTIFACTS_LIST_MAX) trim();
		}
		if (budget.left < 0) { next = read.length; break; }
	}
	return list.answer();
}

/** One chunk of a listed file, by the manifest's entry and never by the request's name. */
async function chunkOf(fs, storeDir, req) {
	const found = await manifestOf(fs, storeDir, req);
	if (!found.manifest) return found;
	const entry = found.manifest.files.find((f) => f.name === req.name);
	if (!entry) return { missing: true };
	if (entry.request === true && req.operator !== true) return { error: "artifacts-unreadable" };
	if (entry.sha256 !== req.sha256) return { changed: true };
	const filesDir = join(found.runDir, ARTIFACTS_FILES_DIR);
	const folder = await plainFolder(fs, filesDir);
	if (folder === null) return { missing: true };
	if (!folder) return { error: "artifacts-unreadable" };
	let file;
	try {
		file = await fs.open(join(filesDir, entry.name), OPEN_FLAGS);
		const st = await file.stat();
		if (!st.isFile() || st.size !== entry.size) return { changed: true };
		if (entry.size === 0 ? req.offset !== 0 : req.offset >= entry.size) return { error: "invalid-request" };
		const length = Math.min(ARTIFACTS_CHUNK_BYTES, entry.size - req.offset);
		const bytes = await readAt(file, length, req.offset);
		if (bytes.length !== length) return { changed: true };
		return { offset: req.offset, data: bytes.toString("base64"), last: req.offset + length === entry.size };
	} catch (e) {
		if (isMissing(e)) return { missing: true };
		// A link in the file's place: `O_NOFOLLOW` refuses it, and a link is no longer the plain file that was kept.
		return e?.code === "ELOOP" ? { changed: true } : { error: "artifacts-unreadable" };
	} finally {
		await file?.close().catch(() => {});
	}
}

/**
 * Serve this host's artifacts store on `artifacts:request:<host>`. Resolves to `{ close() }` once subscribed and rejects
 * when the subscription fails or takes longer than `timeoutMs`; the worker logs that and boots anyway. A request that
 * does not parse, or has no valid `id`, gets no reply; one that breaks another rule gets `invalid-request`.
 */
export async function serveArtifacts({ redis, host, storeDir, givenReady = async () => true, fs = fsPromises, timeoutMs = 5000, listEndMs = ARTIFACTS_LIST_END_MS }) {
	if (typeof host !== "string" || !HOST.test(host)) throw new TypeError("invalid artifacts host");
	if (typeof storeDir !== "string" || storeDir === "") throw new TypeError("invalid artifacts store");
	const sub = redis.duplicate();
	sub.on("error", () => {});
	const channel = ARTIFACTS_REQUEST_PREFIX + host;
	let active = 0;
	let listing = 0;
	const stuck = new Map();
	let closed = false;
	const receive = async (from, body) => {
		if (closed || from !== channel || typeof body !== "string" || body.length > ARTIFACTS_REQUEST_MAX || Buffer.byteLength(body) > ARTIFACTS_REQUEST_MAX) return;
		let m;
		try { m = objectOf(JSON.parse(body)); } catch { return; }
		if (m === null || typeof m.id !== "string" || !NONCE.test(m.id)) return;
		const req = requestOf(m);
		let result;
		if (req === null) result = { error: "invalid-request" };
		else if (active >= ARTIFACTS_HOST_CONCURRENCY || (req.op === "list" && listing >= ARTIFACTS_LIST_CONCURRENCY)) result = { error: "host-busy" };
		else {
			active++;
			if (req.op === "list") listing++;
			try {
				// Issue #1895: the store of given files can be away while the rest is there, and what is not read is then not gone.
				if (typeof req.given === "string" && await givenReady(req.given) !== true) result = { error: "artifacts-unreadable" };
				else if (req.op === "list") result = { list: await listKeptFiles({ fs, storeDir, limit: req.limit, after: req.after, operator: req.operator, asOf: req.asOf, stuck, endMs: listEndMs }) };
				else if (req.op === "chunk") result = await chunkOf(fs, storeDir, req);
				else {
					const found = await manifestOf(fs, storeDir, req);
					result = found.manifest ? { manifest: found.manifest } : found;
				}
			} catch {
				result = { error: "artifacts-unreadable" };
			} finally {
				active--;
				if (req.op === "list") listing--;
			}
		}
		let reply = JSON.stringify(result);
		// A reader drops a reply over its bound and would wait out its timeout; say unreadable instead.
		if (Buffer.byteLength(reply) > ARTIFACTS_REPLY_MAX) reply = JSON.stringify({ error: "artifacts-unreadable" });
		if (!closed) await redis.publish(ARTIFACTS_REPLY_PREFIX + m.id, reply);
	};
	const onMessage = (from, body) => { receive(from, body).catch(() => {}); };
	sub.on("message", onMessage);
	let timer;
	try {
		await Promise.race([sub.subscribe(channel), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("artifacts subscription timed out")), timeoutMs); })]);
	} catch (e) {
		sub.disconnect();
		throw e;
	} finally {
		clearTimeout(timer);
	}
	return {
		async close() {
			closed = true;
			sub.off("message", onMessage);
			sub.disconnect();
		},
	};
}

/** A reply body as an object, or null when it is over `ARTIFACTS_REPLY_MAX` or is not a JSON object. */
function replyOf(body) {
	if (typeof body !== "string" || body.length > ARTIFACTS_REPLY_MAX || Buffer.byteLength(body) > ARTIFACTS_REPLY_MAX) return null;
	try { return objectOf(JSON.parse(body)); } catch { return null; }
}

/** The answers both readers take alike: `missing`, and a host's closed error words. Null for anything else. */
function commonOf(r) {
	if (keysAre(r, ["missing"]) && r.missing === true) return { missing: true };
	if (keysAre(r, ["error"]) && HOST_ERRORS.includes(r.error)) return { error: r.error };
	return null;
}

/** The request's subject: `{ resident }` for a resident's pages (issue #1162), `{ week }` for a week's picture (issue #1668), `{ ask }` for the pictures of an automation's question (issue #1704), `{ given }` for a file a person gave pi (issue #1895), else `{ run }`. */
const subjectOf = ({ jobId, resident, week, ask, given }) => (typeof resident === "string" ? { resident } : typeof week === "string" ? { week } : typeof ask === "string" ? { ask } : typeof given === "string" ? { given } : { run: jobId });

/**
 * A host's `invalid-request` to a request this reader built and its own rule took: with a resident's request, the host
 * runs a release from before issue #1162, which knows no `resident` (`host-earlier`), and so with a week's, from before issue #1668, a question's, from before issue #1704, and a given file's, from before issue #1895; with a
 * run's, the word as it came.
 */
const hostAnswerOf = (common, subject) => (common?.error === "invalid-request" && !Object.hasOwn(subject, "run") ? { error: "host-earlier" } : common);

/**
 * Ask `host` for run `jobId`'s manifest, or with `resident` (issue #1162) for that resident's pages manifest. Resolves to
 * `{ manifest }` (rebuilt by `artifactsManifestOf` and naming `jobId`, or by `residentPagesManifestOf` and naming
 * `resident`, else `{ error: "artifacts-unreadable" }`), `{ missing: true }`, or `{ error }`: `host-unavailable` when no
 * answer comes within `timeoutMs` or the subscription fails, `host-earlier` for a resident's request a host of an earlier
 * release refused. A reply in no shape the contract names is ignored. Never throws, and closes its own subscription.
 */
export async function readHostArtifactsManifest({ redis, host, jobId, resident, week, ask, given, timeoutMs = ARTIFACTS_READ_MS, random = token } = {}) {
	if (!redis || typeof host !== "string" || !HOST.test(host)) return { error: "host-unavailable" };
	let sub;
	let timer;
	const subject = subjectOf({ jobId, resident, week, ask, given });
	try {
		const id = random();
		const request = { id, ...subject, op: "manifest" };
		if (requestOf(request) === null) return { error: "invalid-request" };
		const channel = ARTIFACTS_REPLY_PREFIX + id;
		sub = redis.duplicate();
		sub.on("error", () => {});
		return await new Promise((resolve) => {
			timer = setTimeout(() => resolve({ error: "host-unavailable" }), timeoutMs);
			sub.on("message", (from, body) => {
				if (from !== channel) return;
				const r = replyOf(body);
				if (r === null) return;
				const common = commonOf(r);
				if (common !== null) return resolve(hostAnswerOf(common, subject));
				if (!keysAre(r, ["manifest"])) return;
				const text = JSON.stringify(r.manifest) ?? "";
				const manifest = typeof subject.resident === "string" ? residentPagesManifestOf(text) : artifactsManifestOf(text);
				const named = manifest !== null && (typeof subject.resident === "string" ? manifest.resident === subject.resident : manifest.jobId === (subject.week ?? subject.ask ?? subject.given ?? jobId));
				resolve(named ? { manifest } : { error: "artifacts-unreadable" });
			});
			Promise.resolve()
				.then(() => sub.subscribe(channel))
				.then(() => redis.publish(ARTIFACTS_REQUEST_PREFIX + host, JSON.stringify(request)))
				.catch(() => resolve({ error: "host-unavailable" }));
		});
	} catch {
		return { error: "host-unavailable" };
	} finally {
		clearTimeout(timer);
		try { sub?.disconnect(); } catch {}
	}
}

/** A list a host sent as its reader takes it, or null for one that breaks any rule of it: the whole answer, never a part. */
function listOf(raw, { limit, asOf, after, operator }) {
	const l = objectOf(raw);
	if (l === null || !keysAre(l, ["entries", "more", "cut", "unread", "ahead"]) || !Array.isArray(l.entries) || l.entries.length > limit) return null;
	if (typeof l.more !== "boolean" || ![false, "older", "any"].includes(l.cut) || ![l.unread, l.ahead].every((n) => Number.isSafeInteger(n) && n >= 0)) return null;
	const entries = [];
	let last = after;
	for (const raw of l.entries) {
		const entry = keptEntryOf(raw);
		if (entry === null || (entry.request === true && !operator) || (last !== null && keptOrder(last, entry, asOf) >= 0)) return null;
		entries.push(entry);
		last = entry;
	}
	// `more` with nothing sent has no entry to ask behind, so a reader could never get past it.
	if (l.more && entries.length === 0) return null;
	return { entries, more: l.more, cut: l.cut, unread: l.unread, ahead: l.ahead };
}

/**
 * Ask `host` for a page of what it keeps (issue #1271): at most `limit` entries behind `after`, the last entry a reader
 * holds (`{ at, run | resident, name }`), in the order of the reader's clock `asOf` (millis), and the files a request named only where `operator` is true, which a caller passes
 * for an operator's page alone. Resolves to `{ list: { entries, more, cut, unread, ahead } }`, rebuilt and held to its order, or
 * `{ error }`: `artifacts-unreadable` for an answer that breaks a rule, `host-earlier` for a host from before the list,
 * `host-busy`, or `host-unavailable` for no answer. Never throws, and closes its own subscription.
 */
export async function readHostArtifactsList({ redis, host, limit = ARTIFACTS_LIST_MAX, after = null, operator = false, asOf = Date.now(), timeoutMs = ARTIFACTS_READ_MS, random = token } = {}) {
	if (!redis || typeof host !== "string" || !HOST.test(host)) return { error: "host-unavailable" };
	let sub;
	let timer;
	try {
		const id = random();
		const request = { id, op: "list", limit, asOf: Number.isFinite(asOf) ? new Date(asOf).toISOString() : null, ...(after === null ? {} : { after }), ...(operator === true ? { operator: true } : {}) };
		const asked = requestOf(request);
		if (asked === null) return { error: "invalid-request" };
		const channel = ARTIFACTS_REPLY_PREFIX + id;
		sub = redis.duplicate();
		sub.on("error", () => {});
		return await new Promise((resolve) => {
			timer = setTimeout(() => resolve({ error: "host-unavailable" }), timeoutMs);
			sub.on("message", (from, body) => {
				if (from !== channel) return;
				const r = replyOf(body);
				if (r === null) return;
				const common = commonOf(r);
				// A list has no subject to be missing, so that word answers another question.
				if (common?.missing) return;
				if (common !== null) return resolve(common.error === "invalid-request" ? { error: "host-earlier" } : common);
				if (!keysAre(r, ["list"])) return;
				const list = listOf(r.list, asked);
				resolve(list === null ? { error: "artifacts-unreadable" } : { list });
			});
			Promise.resolve()
				.then(() => sub.subscribe(channel))
				.then(() => redis.publish(ARTIFACTS_REQUEST_PREFIX + host, JSON.stringify(request)))
				.catch(() => resolve({ error: "host-unavailable" }));
		});
	} catch {
		return { error: "host-unavailable" };
	} finally {
		clearTimeout(timer);
		try { sub?.disconnect(); } catch {}
	}
}

/**
 * One file's transfer from `host`: ONE reply subscription for its life, and requests sent one at a time. Resolves to
 * `{ chunk, close }`, or `{ error: "host-unavailable" }` when the subscription fails or takes longer than `timeoutMs`.
 *
 * `chunk({ name, sha256, offset, operator, timeoutMs })` (`operator` true only for a file the manifest marks, issue #1405,
 * and only where an operator asked) resolves to `{ offset, data, last }` (`data` a Buffer) only for a reply
 * whose `offset` is the request's, whose `data` is strict base64 of at most `ARTIFACTS_CHUNK_BYTES` bytes and whose
 * `last` is a boolean; or `{ missing: true }`, `{ changed: true }` or `{ error }`. A reply over `ARTIFACTS_REPLY_MAX`, for
 * another offset or in no shape the contract names is ignored, and the wait then ends as `host-unavailable`. It never
 * throws. The caller holds each chunk's length and the whole file's digest to the manifest IT validated: this reader
 * does not know the size. With `resident` (issue #1162) in place of `jobId`, the file is one of that resident's pages, with `week` (issue
 * #1668) a week's picture, with `ask` (issue #1704) a picture of an automation's question, with `given` (issue #1895) a file a task was given,
 * and a host of an earlier release answers `host-earlier`.
 */
export async function openHostArtifactTransfer({ redis, host, jobId, resident, week, ask, given, random = token, timeoutMs = ARTIFACTS_READ_MS } = {}) {
	if (!redis || typeof host !== "string" || !HOST.test(host)) return { error: "host-unavailable" };
	const subject = subjectOf({ jobId, resident, week, ask, given });
	let sub;
	let id;
	let waiting = null;
	let closed = false;
	const settle = (value) => {
		const w = waiting;
		waiting = null;
		w?.resolve(value);
	};
	try {
		id = random();
		const channel = ARTIFACTS_REPLY_PREFIX + id;
		sub = redis.duplicate();
		sub.on("error", () => {});
		sub.on("message", (from, body) => {
			if (from !== channel || waiting === null) return;
			const r = replyOf(body);
			if (r === null) return;
			const common = commonOf(r) ?? (keysAre(r, ["changed"]) && r.changed === true ? { changed: true } : null);
			if (common !== null) return settle(hostAnswerOf(common, subject));
			if (!keysAre(r, ["offset", "data", "last"]) || r.offset !== waiting.offset || typeof r.last !== "boolean" || typeof r.data !== "string") return;
			// Strict: Buffer's decoder skips what is not base64, so only a string that encodes back to itself is taken.
			const data = Buffer.from(r.data, "base64");
			if (data.length > ARTIFACTS_CHUNK_BYTES || data.toString("base64") !== r.data) return;
			settle({ offset: r.offset, data, last: r.last });
		});
		let timer;
		try {
			await Promise.race([Promise.resolve().then(() => sub.subscribe(channel)), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("artifacts reply subscription timed out")), timeoutMs); })]);
		} finally {
			clearTimeout(timer);
		}
	} catch {
		try { sub?.disconnect(); } catch {}
		return { error: "host-unavailable" };
	}
	const one = async (args) => {
		const { name, sha256, offset, operator = false, timeoutMs: wait = ARTIFACTS_READ_MS } = objectOf(args) ?? {};
		if (closed) return { error: "host-unavailable" };
		const request = { id, ...subject, op: "chunk", name, sha256, offset, ...(operator === true ? { operator: true } : {}) };
		if (requestOf(request) === null) return { error: "invalid-request" };
		let timer;
		try {
			return await new Promise((resolve) => {
				waiting = { offset, resolve };
				timer = setTimeout(() => settle({ error: "host-unavailable" }), wait);
				Promise.resolve()
					.then(() => redis.publish(ARTIFACTS_REQUEST_PREFIX + host, JSON.stringify(request)))
					.catch(() => settle({ error: "host-unavailable" }));
			});
		} finally {
			clearTimeout(timer);
		}
	};
	let queue = Promise.resolve();
	return {
		chunk(args) {
			const next = queue.then(() => one(args)).catch(() => ({ error: "host-unavailable" }));
			queue = next;
			return next;
		},
		close() {
			if (closed) return;
			closed = true;
			settle({ error: "host-unavailable" });
			try { sub.disconnect(); } catch {}
		},
	};
}
