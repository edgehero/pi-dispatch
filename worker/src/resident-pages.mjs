/**
 * A resident's pages (issue #1162, `INT-RESIDENT-RUNTIME-CONTRACT` "Mounts", `INT-ARTIFACTS-STORE-CONTRACT` "A resident's
 * pages"): the files a resident writes into its `/pages` folder for a person to read (an overview page, a report), kept
 * by the worker under the artifacts rules in a store of their own, `<PI_ARTIFACTS_DIR>/.residents/<name>/`.
 *
 * WHEN AND HOW THEY ARE READ. A resident never exits to let its files be read once, as a job does, so the worker reads
 * the folder on a cadence while the container runs (`RESIDENT_PAGES_READ_MS`, beside the egress check) and once more at
 * each segment end, after the container has stopped. Top level only, each entry `lstat`ed and opened `O_NOFOLLOW`, the
 * open file held to what was checked (a regular file, the same inode and size), as a job's artifacts are read
 * (artifacts.mjs). The writer is alive while it is read, so two more rules:
 *   - a name with a leading dot is skipped, unsaid: the resident writes a temporary name and renames it into place, and
 *     the charset (`ARTIFACT_NAME_RE`) admits no leading dot anyway;
 *   - a file whose size or modification time changed between the check and the end of the read is not kept from that
 *     read: its earlier copy stays and it is read again at the next pass (`changed`).
 * A file whose source is unchanged since the last good read (its inode, size and time) is not read again: its stored
 * copy is kept as it is, so a quiet resident costs a directory listing a minute.
 *
 * WHAT IS KEPT. The type by content (`artifactTypeOf`), never by name: an HTML page is kept as text, and the console
 * decides at serve time whether to render it. Text is cleaned of the resident's own secret values (`makeRedactor`, the
 * values its container was handed: its provider keys, a writer's tokens and file secrets); a binary file that holds one
 * literally is dropped (`secret`). The limits are the smaller of the entry's `pages` and this host's artifacts settings
 * (`residentPagesLimits`), the total being `PI_ARTIFACTS_MAX_RUN_MB`; `PI_ARTIFACTS_MAX_FILES=0` keeps no file at all.
 * `page.json` is reserved (`RESIDENT_PAGE_FILE`): never kept as a file, since it is the resident's living page (#1164);
 * so are `pins.json` (#1192), `roadmap.json` (#1254) and `outbox.json` (#1266), each a resident's ask of its worker. Nor is a picture
 * whose name starts with `ask-` (`residentAskPicture`, #1704): it goes with a question, for an operator alone, also while its entry asks none.
 *
 * THE STORE keeps the latest copy of every name the folder holds, and a name the resident no longer keeps for
 * `PI_ARTIFACTS_RETENTION_DAYS` after it left (0 keeps it), within the count and total: what the folder holds first, then
 * what left, the most recently left first. A pass that changes a file builds the folder beside it and renames it over
 * the old one, so a reader sees one pass or the next, whole; a pass that changes nothing rewrites the manifest alone.
 * Its own reaper (`makeResidentPagesReaper`) takes what left past its time, a resident this host no longer keeps pages
 * for past the retention after its last read, and the half-written folders a crash left. No reaper of runs ever touches
 * the store: its folder's leading dot fails `ARTIFACT_RUN_DIR_RE`.
 *
 * Never throws: a pass that fails is logged (`resident_pages_not_kept`, a closed code) and the store stays as it was.
 */
import { createHash, randomBytes } from "node:crypto";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { ARTIFACT_IMAGE_TYPES, ARTIFACT_NAME_RE, ARTIFACTS_FILES_DIR, ARTIFACTS_MANIFEST, ARTIFACTS_MANIFEST_MAX_BYTES, RESIDENT_PAGE_FILE, RESIDENT_PAGES_MANIFEST_VERSION, RESIDENT_PAGES_STORE, residentPagesDirOf, residentPagesManifestOf } from "./artifacts-record.mjs";
import { artifactSvg, artifactTypeOf } from "./artifacts.mjs";
import { RESIDENT_PAGE_MAX_BYTES, residentPageMaxBytes } from "./resident-page.mjs";
import { RESIDENT_OUTBOX_FILE } from "./resident-message-flow.mjs";
import { RESIDENT_NOTES_FILE, readResidentNotesFile } from "./resident-notes-file.mjs";
import { RESIDENT_PINS_FILE, readResidentPinsFile } from "./resident-pins.mjs";
import { RESIDENT_ROADMAP_FILE, readResidentRoadmapFile } from "./resident-roadmap.mjs";
import { RESIDENT_VIEWS_FILE, readResidentViewsFile } from "./resident-views.mjs";
import { makeRedactor } from "./redact-secrets.mjs";
import { residentPaths } from "./residents.mjs";

export { RESIDENT_PAGE_FILE, RESIDENT_PAGES_STORE };

/** How the name of a picture starts that goes with a question and is no page (issue #1704). */
export const RESIDENT_ASK_PREFIX = "ask-";
const PICTURE_NAME_RE = /\.(?:png|jpe?g|gif|webp|svg)$/i;
/**
 * Whether file `name` is a picture for a question, by its name or by what it holds (`type`, and `bytes` where they are read). Whatever its entry
 * says today: one that stops asking for a while must not show a viewer what it made for an operator.
 */
export const residentAskPicture = ({ name, type = null, bytes = null }) =>
	name.startsWith(RESIDENT_ASK_PREFIX) && (PICTURE_NAME_RE.test(name) || ARTIFACT_IMAGE_TYPES.includes(type) || (bytes !== null && artifactSvg({ name, type, bytes })));
/** How often a running resident's pages are read: once a minute, and once more at each segment end. */
export const RESIDENT_PAGES_READ_MS = 60_000;
/** How long a half-written or half-removed folder (`.tmp-`, `.reap-`) under the store may sit before the reaper takes it. */
export const RESIDENT_PAGES_LEFTOVER_MS = 3600 * 1000;

const MiB = 1024 * 1024;
const DAY_MS = 24 * 3600 * 1000;
const iso = (ms) => new Date(ms).toISOString();
const codeOf = (error) => (typeof error?.code === "string" && /^[A-Z0-9_]{1,32}$/.test(error.code) ? error.code : "error");

/** `<artifactsDir>/.residents/<name>`, or null for a name that is no resident's. */
export function residentPagesStoreOf(artifactsDir, name) {
	const rel = residentPagesDirOf(name);
	return typeof artifactsDir === "string" && artifactsDir !== "" && rel !== null ? join(artifactsDir, RESIDENT_PAGES_STORE, name) : null;
}

/**
 * The limits one resident's pages are kept under, in bytes: the smaller of the entry's `pages` (`maxFiles`, `maxFileMb`,
 * each null for the host's) and this host's artifacts settings, the total being the host's per-run total. A host whose
 * `maxFiles` is 0 keeps no file of any resident.
 */
export function residentPagesLimits(pages, { maxFiles = 0, maxFileMb = 0, maxRunMb = 0 } = {}) {
	const files = Math.min(maxFiles, pages?.maxFiles ?? maxFiles);
	const fileMb = Math.min(maxFileMb, maxRunMb, pages?.maxFileMb ?? maxFileMb);
	return { maxFiles: files, maxFileBytes: fileMb * MiB, maxTotalBytes: maxRunMb * MiB };
}

/**
 * The store's manifest of `name` from this host's disk: `{ manifest }`, `{ absent: true }` when there is none, or
 * `{ unreadable: code }`. Read bounded, never through a link, and validated (`residentPagesManifestOf`), naming `name`.
 */
export function readResidentPagesManifest(artifactsDir, name, { fs = nodeFs } = {}) {
	const store = residentPagesStoreOf(artifactsDir, name);
	if (store === null) return { unreadable: "invalid" };
	let fd = null;
	try {
		for (const dir of [join(artifactsDir, RESIDENT_PAGES_STORE), store]) {
			if (!fs.lstatSync(dir).isDirectory()) return { unreadable: "not-a-folder" };
		}
		fd = fs.openSync(join(store, ARTIFACTS_MANIFEST), nodeFs.constants.O_RDONLY | nodeFs.constants.O_NOFOLLOW);
		const st = fs.fstatSync(fd);
		if (!st.isFile() || st.size > ARTIFACTS_MANIFEST_MAX_BYTES) return { unreadable: "not-a-manifest" };
		const bytes = Buffer.alloc(st.size);
		let read = 0;
		while (read < bytes.length) {
			const n = fs.readSync(fd, bytes, read, bytes.length - read, read);
			if (n === 0) break;
			read += n;
		}
		const manifest = residentPagesManifestOf(bytes.subarray(0, read).toString("utf8"));
		return manifest !== null && manifest.resident === name ? { manifest } : { unreadable: "not-a-manifest" };
	} catch (error) {
		return error?.code === "ENOENT" ? { absent: true } : { unreadable: codeOf(error) };
	} finally {
		if (fd !== null) try { fs.closeSync(fd); } catch {}
	}
}

/**
 * The living page's bytes (issue #1164): `page.json` at the top of `dir`, read by the same rules as every other file (a
 * plain file, never through a link, the open file the checked one), whatever the file limits say, since the page is
 * not a kept file. `{ bytes }`, `{ tooBig: true }` past `maxBytes` (not read: `RESIDENT_PAGE_MAX_BYTES`, or for an entry
 * that asks questions `residentPageMaxBytes`'s larger bound, issue #1166), `{ absent: true }`, `{ changing: true }` when it
 * changed while it was read (the next pass reads it again), or `{ unreadable: code }`.
 */
export function readResidentPageFile(dir, { fs = nodeFs, maxBytes = RESIDENT_PAGE_MAX_BYTES } = {}) {
	return readResidentFile(join(dir, RESIDENT_PAGE_FILE), { fs, maxBytes });
}

/** Any one file of a resident's `/pages` by the rules above, at `path`: its page, or a picture its question names (issue #1704). */
export function readResidentFile(path, { fs = nodeFs, maxBytes }) {
	let st;
	try {
		st = fs.lstatSync(path);
	} catch (error) {
		return error?.code === "ENOENT" ? { absent: true } : { unreadable: codeOf(error) };
	}
	if (!st.isFile() || st.isSymbolicLink()) return { unreadable: "not-a-file" };
	if (st.size > maxBytes) return { tooBig: true };
	let fd = null;
	try {
		fd = fs.openSync(path, nodeFs.constants.O_RDONLY | nodeFs.constants.O_NOFOLLOW | (nodeFs.constants.O_NONBLOCK ?? 0));
		const open = fs.fstatSync(fd);
		if (!open.isFile()) return { unreadable: "not-a-file" };
		if (open.ino !== st.ino || open.size !== st.size) return { changing: true };
		const bytes = Buffer.alloc(open.size);
		let read = 0;
		while (read < bytes.length) {
			const n = fs.readSync(fd, bytes, read, bytes.length - read, read);
			if (n === 0) break;
			read += n;
		}
		const after = fs.fstatSync(fd);
		if (read !== bytes.length || after.size !== st.size || after.mtimeMs !== st.mtimeMs) return { changing: true };
		return { bytes };
	} catch (error) {
		return { unreadable: codeOf(error) };
	} finally {
		if (fd !== null) try { fs.closeSync(fd); } catch {}
	}
}

/** Whether two source facts of one name are the same file, unchanged: its inode, size and modification time. */
const sameSource = (a, b) => a !== undefined && b !== undefined && a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs;

/**
 * Read `name`'s folder (`dir`, its `/pages`) into its store under `artifactsDir` (`residentPagesStoreOf`). `seen` is the caller's
 * map of name -> the source facts of each file's last good read, which this updates, so an unchanged file is not read
 * again: a read is remembered only once the store holds what it read, so a pass whose write failed reads the file
 * again next time rather than keeping the store's older copy as if it were the file's. Answers `{ kept, left, bytes,
 * dropped, changed, wrote }` (`kept` the folder's files kept, `left` the names kept that it no longer holds, `dropped` a
 * count per reason, `changed` the files that changed while being read, `wrote` whether the files were written anew), or
 * null when the pass failed (logged). Never throws.
 */
export function keepResidentPages({ dir, artifactsDir, name, limits, secretValues = [], retentionDays = 0, seen = new Map(), views = false, now = Date.now, fs = nodeFs, log = () => {} }) {
	try {
		const storeDir = residentPagesStoreOf(artifactsDir, name);
		if (typeof dir !== "string" || storeDir === null) return null;
		const at = Number(now());
		const root = join(artifactsDir, RESIDENT_PAGES_STORE);
		const previous = readResidentPagesManifest(artifactsDir, name, { fs }).manifest ?? null;
		const prior = new Map((previous?.files ?? []).map((f) => [f.name, f]));
		let names;
		try {
			names = fs.readdirSync(dir);
		} catch (error) {
			if (error?.code !== "ENOENT") throw error;
			names = [];
		}
		const maxFiles = Number.isSafeInteger(limits?.maxFiles) && limits.maxFiles > 0 ? limits.maxFiles : 0;
		const redact = makeRedactor({ values: secretValues });
		const secrets = secretValues.filter((v) => typeof v === "string" && v.length >= 8).map((v) => Buffer.from(v));
		const dropped = {};
		const drop = (reason) => { dropped[reason] = (dropped[reason] ?? 0) + 1; };
		/** Each file kept: its manifest entry, and its bytes, or `copy: true` for the store's own copy, kept as it is. */
		const files = [];
		const held = new Set();
		let total = 0;
		let changed = 0;
		/** The source facts of this pass's reads, for `seen` once the store holds them. */
		const fresh = new Map();
		const keepPrior = (entry) => {
			if (entry === undefined || entry.leftAt !== null) return;
			if (total + entry.size > limits.maxTotalBytes) return;
			files.push({ entry: { ...entry }, copy: true });
			total += entry.size;
		};
		for (const file of maxFiles === 0 ? [] : [...names].sort()) {
			// A temporary name (written, then renamed into place), the living page, its pins (issue #1192), its roadmap ask
			// (issue #1254), its outbox (issue #1266) and its notes (issue #1317) and, of a project alone, the views it proposes (issue #1328) are never this pass's files.
			if (file.startsWith(".") || file === RESIDENT_PAGE_FILE || file === RESIDENT_PINS_FILE || file === RESIDENT_ROADMAP_FILE || file === RESIDENT_OUTBOX_FILE || file === RESIDENT_NOTES_FILE || (views && file === RESIDENT_VIEWS_FILE)) continue;
			// Issue #1704: a picture it calls `ask-` and more goes with a question, which an operator alone reads, so it is no page a viewer may open.
			if (residentAskPicture({ name: file })) continue;
			if (!ARTIFACT_NAME_RE.test(file)) { drop("name"); continue; }
			held.add(file);
			if (secrets.some((s) => file.includes(s.toString()))) { drop("secret"); continue; }
			const path = join(dir, file);
			let st;
			try { st = fs.lstatSync(path); } catch { drop("unreadable"); continue; }
			if (!st.isFile() || st.isSymbolicLink()) { drop("type"); continue; }
			if (files.length >= maxFiles) { drop("count"); continue; }
			if (st.size > limits.maxFileBytes) { drop("size"); continue; }
			const source = { ino: st.ino, size: st.size, mtimeMs: st.mtimeMs };
			const before = prior.get(file);
			if (before !== undefined && before.leftAt === null && sameSource(seen.get(file), source)) {
				// Unchanged since its last good read: the stored copy is kept as it is, unread.
				if (total + before.size > limits.maxTotalBytes) drop("total");
				else keepPrior(before);
				continue;
			}
			let bytes;
			let fd = null;
			let moved = false;
			try {
				fd = fs.openSync(path, nodeFs.constants.O_RDONLY | nodeFs.constants.O_NOFOLLOW | (nodeFs.constants.O_NONBLOCK ?? 0));
				const open = fs.fstatSync(fd);
				if (!open.isFile()) { drop("type"); continue; }
				if (open.ino !== st.ino || open.size !== st.size) moved = true;
				else {
					bytes = Buffer.alloc(open.size);
					let read = 0;
					while (read < bytes.length) {
						const n = fs.readSync(fd, bytes, read, bytes.length - read, read);
						if (n === 0) break;
						read += n;
					}
					const after = fs.fstatSync(fd);
					if (read !== bytes.length || after.size !== st.size || after.mtimeMs !== st.mtimeMs) moved = true;
				}
			} catch {
				drop("unreadable");
				continue;
			} finally {
				if (fd !== null) try { fs.closeSync(fd); } catch {}
			}
			if (moved) {
				// Written while it was read: the earlier copy stays, and the next pass reads it again.
				changed++;
				seen.delete(file);
				keepPrior(before);
				continue;
			}
			const type = artifactTypeOf(bytes);
			if (residentAskPicture({ name: file, type, bytes })) continue;
			let kept = bytes;
			let scrubbed = false;
			if (type === "text/plain") {
				const text = bytes.toString("utf8");
				const clean = redact(text);
				scrubbed = clean !== text;
				kept = Buffer.from(clean, "utf8");
			} else if (secrets.some((s) => bytes.includes(s))) {
				drop("secret");
				continue;
			}
			if (total + kept.length > limits.maxTotalBytes) { drop("total"); continue; }
			const sha256 = createHash("sha256").update(kept).digest("hex");
			// The time a person reads is when the content changed, not when the worker last looked.
			const changedAt = before !== undefined && before.sha256 === sha256 ? before.changedAt : iso(at);
			files.push({ entry: { name: file, size: kept.length, sha256, type, scrubbed, changedAt, leftAt: null, keepUntil: null }, bytes: kept });
			total += kept.length;
			fresh.set(file, source);
		}
		const present = files.length;
		// What left: a name the folder no longer holds, kept until its time, the most recently left first, within the limits.
		const gone = [...prior.values()]
			.filter((f) => !held.has(f.name) && !residentAskPicture(f))
			.map((f) => {
				const leftAt = f.leftAt ?? iso(at);
				const keepUntil = retentionDays > 0 ? iso(Date.parse(leftAt) + retentionDays * DAY_MS) : null;
				return { ...f, leftAt, keepUntil };
			})
			.filter((f) => f.keepUntil === null || Date.parse(f.keepUntil) > at)
			.sort((a, b) => (a.leftAt === b.leftAt ? a.name.localeCompare(b.name) : a.leftAt < b.leftAt ? 1 : -1));
		for (const f of gone) {
			if (files.length >= maxFiles || total + f.size > limits.maxTotalBytes) break;
			files.push({ entry: f, copy: true });
			total += f.size;
		}
		for (const file of [...seen.keys()]) if (!files.some((f) => f.entry.name === file && f.entry.leftAt === null)) seen.delete(file);
		const manifest = { v: RESIDENT_PAGES_MANIFEST_VERSION, resident: name, readAt: iso(at), maxFiles, files: files.map((f) => f.entry), dropped };
		const sameFiles = previous !== null && JSON.stringify(previous.files.map(({ name: n, sha256 }) => [n, sha256])) === JSON.stringify(manifest.files.map(({ name: n, sha256 }) => [n, sha256]));
		writeStore(fs, root, storeDir, name, manifest, files, { manifestOnly: sameFiles });
		for (const [file, source] of fresh) seen.set(file, source);
		return { kept: present, left: files.length - present, bytes: total, dropped, changed, wrote: !sameFiles };
	} catch (error) {
		log("resident_pages_not_kept", { name, code: codeOf(error) });
		return null;
	}
}

/**
 * Write the store of `name`: with `manifestOnly` the manifest alone, by a temporary name and a rename inside the folder
 * (the files are the ones it lists already); otherwise a whole folder built beside it (`.tmp-`), each kept copy taken
 * from the folder it replaces, and renamed over it, the old one renamed aside first and removed after.
 */
function writeStore(fs, root, storeDir, name, manifest, files, { manifestOnly }) {
	const text = `${JSON.stringify(manifest)}\n`;
	if (manifestOnly) {
		const tmp = join(storeDir, `.${ARTIFACTS_MANIFEST}.${randomBytes(6).toString("hex")}`);
		fs.writeFileSync(tmp, text, { mode: 0o600, flag: "wx" });
		fs.renameSync(tmp, join(storeDir, ARTIFACTS_MANIFEST));
		return;
	}
	fs.mkdirSync(root, { recursive: true, mode: 0o700 });
	const staging = join(root, `.tmp-${name}-${randomBytes(6).toString("hex")}`);
	fs.mkdirSync(join(staging, ARTIFACTS_FILES_DIR), { recursive: true, mode: 0o700 });
	for (const f of files) {
		const target = join(staging, ARTIFACTS_FILES_DIR, f.entry.name);
		if (f.copy) fs.copyFileSync(join(storeDir, ARTIFACTS_FILES_DIR, f.entry.name), target, nodeFs.constants.COPYFILE_EXCL);
		else fs.writeFileSync(target, f.bytes, { mode: 0o600, flag: "wx" });
	}
	fs.writeFileSync(join(staging, ARTIFACTS_MANIFEST), text, { mode: 0o600, flag: "wx" });
	const old = join(root, `.reap-${name}-${randomBytes(6).toString("hex")}`);
	let replaced = false;
	try {
		fs.renameSync(storeDir, old);
		replaced = true;
	} catch (error) {
		if (error?.code !== "ENOENT") throw error;
	}
	fs.renameSync(staging, storeDir);
	if (replaced) fs.rmSync(old, { recursive: true, force: true });
}

/**
 * The worker's pages runtime (start.mjs wires it; the supervisor asks it): `read(entry, { secretValues })` keeps what the
 * resident's `/pages` holds now (`keepResidentPages`), under `residentPagesLimits(entry.pages, limits)`, with the source
 * facts of each resident's last good reads kept in memory, and answers its counts with `page`, the living page's bytes
 * (`readResidentPageFile`, issue #1164), or `{ failed: true, page }` where the files could not be kept; `forget(name)`
 * drops what it remembers. An entry without `pages`, or a runtime without a store, reads nothing. Never throws.
 */
export function makeResidentPagesRuntime({ residentsDir, storeDir, limits = {}, retentionDays = 0, now = Date.now, fs = nodeFs, log = () => {} } = {}) {
	const seenOf = new Map();
	const on = typeof storeDir === "string" && storeDir !== "" && typeof residentsDir === "string" && residentsDir !== "";
	return {
		on,
		read(entry, { secretValues = [] } = {}) {
			if (!on || !entry?.pages) return null;
			let dir;
			try {
				dir = residentPaths(residentsDir, entry.name).pages;
			} catch {
				return null;
			}
			if (!seenOf.has(entry.name)) seenOf.set(entry.name, new Map());
			const kept = keepResidentPages({ dir, artifactsDir: storeDir, name: entry.name, limits: residentPagesLimits(entry.pages, limits), secretValues, retentionDays, seen: seenOf.get(entry.name), views: Boolean(entry.project), now, fs, log });
			// Issue #1164: the living page beside them, read whatever the store kept, `PI_ARTIFACTS_MAX_FILES=0` included.
			// Issue #1192: its pins file, and the pages its store holds in its folder now, which a pin may name.
			const manifest = readResidentPagesManifest(storeDir, entry.name, { fs }).manifest;
			const held = manifest ? manifest.files.filter((f) => f.leftAt === null).map((f) => ({ name: f.name, type: f.type })) : [];
			return { ...(kept ?? { failed: true }), page: readResidentPageFile(dir, { fs, maxBytes: residentPageMaxBytes({ questions: entry.pages?.questions === true }) }), pinsFile: readResidentPinsFile(dir, { fs }), ...(entry.project ? { roadmapFile: readResidentRoadmapFile(dir, { fs }), viewsFile: readResidentViewsFile(dir, { fs }) } : {}), ...(entry.proposeNotes === true ? { notesFile: readResidentNotesFile(dir, { fs }) } : {}), kept: held };
		},
		forget(name) {
			seenOf.delete(name);
		},
	};
}

/**
 * The store's reaper (start.mjs puts it on the retention timer beside the runs' artifacts sweep). Under
 * `<storeDir>/.residents/`: a leftover `.tmp-` or `.reap-` folder goes after an hour; a resident `served()` no longer
 * names (this host keeps no pages for it now: its entry is gone, moved or without `pages`) goes
 * `retentionDays` after its last read (0 keeps it); and in a resident's folder, a name that left goes at its
 * `keepUntil`. `served` answers the names, or null when the entries could not be read, and then no resident's folder is
 * removed. It yields between entries and stops when the sweep closes (`stopped`), as every reaper does. Never throws.
 */
export function makeResidentPagesReaper({ storeDir, retentionDays = 0, served = () => null, now = Date.now, fs = nodeFs, log = () => {} } = {}) {
	return async function reapResidentPages({ stopped = () => false } = {}) {
		if (typeof storeDir !== "string" || storeDir === "") return { removed: 0 };
		const root = join(storeDir, RESIDENT_PAGES_STORE);
		let names;
		try {
			if (!fs.lstatSync(root).isDirectory()) return { removed: 0 };
			names = fs.readdirSync(root);
		} catch (error) {
			if (error?.code !== "ENOENT") log("resident_pages_reaper_skipped", { code: codeOf(error) });
			return { removed: 0 };
		}
		let keep = null;
		try {
			const list = served();
			keep = Array.isArray(list) || list instanceof Set ? new Set(list) : null;
		} catch {
			keep = null;
		}
		const at = Number(now());
		let removed = 0;
		for (const name of names) {
			await new Promise((resolve) => setImmediate(resolve));
			if (stopped()) break;
			const path = join(root, name);
			try {
				const st = fs.lstatSync(path);
				if (!st.isDirectory()) continue;
				if (name.startsWith(".tmp-") || name.startsWith(".reap-")) {
					if (st.mtimeMs + RESIDENT_PAGES_LEFTOVER_MS > at) continue;
					fs.rmSync(path, { recursive: true, force: true });
					removed++;
					continue;
				}
				if (residentPagesDirOf(name) === null) continue;
				const got = readResidentPagesManifest(storeDir, name, { fs });
				if (keep !== null && !keep.has(name)) {
					if (retentionDays === 0) continue;
					const last = got.manifest ? Date.parse(got.manifest.readAt) : st.mtimeMs;
					if (last + retentionDays * DAY_MS > at) continue;
					const aside = join(root, `.reap-${name}-${randomBytes(6).toString("hex")}`);
					fs.renameSync(path, aside);
					fs.rmSync(aside, { recursive: true, force: true });
					removed++;
					continue;
				}
				// A resident this host still keeps pages for: only the names that left and are past their time go.
				const manifest = got.manifest;
				if (!manifest) continue;
				const due = manifest.files.filter((f) => f.keepUntil !== null && Date.parse(f.keepUntil) <= at);
				if (due.length === 0) continue;
				const left = manifest.files.filter((f) => !due.includes(f));
				writeStore(fs, root, path, name, { ...manifest, files: left }, left.map((entry) => ({ entry, copy: true })), { manifestOnly: false });
				removed += due.length;
			} catch (error) {
				log("resident_pages_not_reaped", { code: codeOf(error) });
			}
		}
		if (removed > 0) log("resident_pages_reaped", { removed });
		return { removed };
	};
}
