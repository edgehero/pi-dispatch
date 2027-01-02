/**
 * The run record's `artifacts` (issue #920, INT-RUN-HISTORY-FILE-CONTRACT): what a forge job's `/artifacts` folder left,
 * as numbers only, `{ kept, bytes, dropped }`. A LEAF, so the console reads the same shape without the collector.
 *
 * Numbers only, because the record holds no string an agent chose: the files' NAMES live in the run's own manifest in
 * the artifacts store (`INT-ARTIFACTS-STORE-CONTRACT`), which the console reads beside the record. `dropped` counts by
 * reason, each a closed token, only the reasons that happened.
 */
import { neededVersion } from "./store-version.mjs";

/** Why a file was not kept: its name, its type (a link, a folder, a device), its size, the count or total limit, a job
 * secret in a file that cannot be scrubbed, or a read that failed. */
export const ARTIFACT_DROP_REASONS = Object.freeze(["name", "type", "size", "count", "total", "secret", "unreadable"]);

/**
 * What each drop reason means, in the words the run page and the closing comment both use (issue #920), so the two say
 * the same of the same file. Fixed, and naming the setting a person can change where there is one.
 */
export const ARTIFACT_DROP_TEXT = Object.freeze({
	name: "its name was not letters, digits, dot, dash and underscore, at most 64",
	type: "it was not a plain file (a link, a folder or a device)",
	size: "it was larger than one file may be (PI_ARTIFACTS_MAX_FILE_MB)",
	count: "the run already kept as many files as it may (PI_ARTIFACTS_MAX_FILES)",
	total: "the run already kept as much as it may in all (PI_ARTIFACTS_MAX_RUN_MB)",
	secret: "it held one of the job's secrets and could not be cleaned",
	unreadable: "it could not be read",
});

/** A size as a person reads it: bytes, KB or MB, one decimal at most. */
export function artifactSizeText(bytes) {
	if (!Number.isSafeInteger(bytes) || bytes < 0) return "unknown size";
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${Math.round((bytes / 1024) * 10) / 10} KB`;
	return `${Math.round((bytes / (1024 * 1024)) * 10) / 10} MB`;
}

/** A kept file's name: a letter or digit first, then letters, digits, dot, dash and underscore, at most 64 in all. */
export const ARTIFACT_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
/** The types an image may be, by what its bytes are (issue #1405: the ones a request's detail may show). */
export const ARTIFACT_IMAGE_TYPES = Object.freeze(["image/png", "image/jpeg", "image/gif", "image/webp"]);
/** The served types, by what the bytes are. Only the first five are ever shown inline. */
export const ARTIFACT_TYPES = Object.freeze([...ARTIFACT_IMAGE_TYPES, "text/plain", "application/octet-stream"]);
/** The manifest's name in a run's folder, beside `files/`. */
export const ARTIFACTS_MANIFEST = "manifest.json";
export const ARTIFACTS_FILES_DIR = "files";
/** A file's fields in a run's manifest, and which of them need a version of it above 1 (`DES-STORE-VERSION-WHEN-NEEDED`). */
export const ARTIFACTS_MANIFEST_FILE_FIELDS = Object.freeze(["name", "size", "sha256", "type", "scrubbed", "request"]);
/**
 * `request: true` (issue #1405) marks a file the run's request named: an operator's alone, where every other kept file is
 * the reviewer's too. Version 2, because a reader of version 1 REBUILDS each entry from the fields it knows, so it would
 * drop the mark and serve the file to a viewer. That reader takes version 1 alone, so it refuses this manifest whole: it
 * shows none of that run's files, and serves none. A run whose request named no file still writes version 1.
 */
export const ARTIFACTS_MANIFEST_FIELD_VERSIONS = Object.freeze({ request: 2 });
/** The highest version this build reads. What it writes is `artifactsManifestVersionFor`'s. */
export const ARTIFACTS_MANIFEST_VERSION = 2;
/** The lowest version that says these files: 2 when one is marked, else 1. */
export const artifactsManifestVersionFor = (files) => neededVersion(new Set(files.flatMap((f) => Object.keys(f))), ARTIFACTS_MANIFEST_FIELD_VERSIONS);
/** The folder a run's files are kept in, under the store: the run's id, which the record's own file name uses too. */
export const ARTIFACT_RUN_DIR_RE = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,199}$/;
/** The largest manifest a reader takes: 200 files at most, each a short line. */
export const ARTIFACTS_MANIFEST_MAX_BYTES = 256 * 1024;

/** The run's folder name, or null for an id that cannot name one (`.` and `..` included). */
export function artifactRunDirOf(jobId) {
	if (typeof jobId !== "string") return null;
	const name = jobId.replace(/[^A-Za-z0-9._-]/g, "_");
	return ARTIFACT_RUN_DIR_RE.test(name) && name !== "." && name !== ".." ? name : null;
}

const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

/**
 * A run's `manifest.json` (INT-ARTIFACTS-STORE-CONTRACT) as its readers take it: the parsed text REBUILT to the shape of
 * its version, or null for anything else (a newer version, a field out of shape, a name outside the charset, a duplicate).
 * The one validator the console's run page and its file route read through, so a manifest the console lists is one whose
 * every name the route can serve.
 *
 * A file a request named keeps `request: true` (issue #1405), and every caller owes it the rule: an operator's alone. A
 * `request` that is anything but `true`, or one under version 1, refuses the manifest: what the mark says cannot be told,
 * so nobody is served by a guess. `requestUnread: true` says why every file is marked: the run's request could not be read.
 */
export function artifactsManifestOf(text) {
	let raw;
	try { raw = JSON.parse(text); } catch { return null; }
	if (raw === null || typeof raw !== "object" || !Number.isSafeInteger(raw.v) || raw.v < 1 || raw.v > ARTIFACTS_MANIFEST_VERSION || typeof raw.jobId !== "string") return null;
	if (typeof raw.createdAt !== "string" || !ISO_RE.test(raw.createdAt)) return null;
	if (raw.keepUntil !== null && (typeof raw.keepUntil !== "string" || !ISO_RE.test(raw.keepUntil))) return null;
	if (!Array.isArray(raw.files) || raw.files.length > 1000) return null;
	const seen = new Set();
	const files = [];
	for (const f of raw.files) {
		if (f === null || typeof f !== "object" || typeof f.name !== "string" || !ARTIFACT_NAME_RE.test(f.name) || seen.has(f.name)) return null;
		if (!Number.isSafeInteger(f.size) || f.size < 0 || typeof f.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(f.sha256)) return null;
		if (!ARTIFACT_TYPES.includes(f.type) || typeof f.scrubbed !== "boolean") return null;
		const marked = Object.hasOwn(f, "request");
		if (marked && (f.request !== true || raw.v < ARTIFACTS_MANIFEST_FIELD_VERSIONS.request)) return null;
		seen.add(f.name);
		files.push({ name: f.name, size: f.size, sha256: f.sha256, type: f.type, scrubbed: f.scrubbed, ...(marked ? { request: true } : {}) });
	}
	const unread = Object.hasOwn(raw, "requestUnread");
	if (unread && (raw.requestUnread !== true || files.length === 0 || files.some((f) => f.request !== true))) return null;
	const dropped = recordedArtifacts({ kept: files.length, bytes: 0, dropped: raw.dropped ?? {} });
	if (dropped === null && (files.length > 0 || Object.keys(raw.dropped ?? {}).length > 0)) return null;
	return { v: raw.v, jobId: raw.jobId, createdAt: raw.createdAt, keepUntil: raw.keepUntil, files, ...(unread ? { requestUnread: true } : {}), dropped: dropped?.dropped ?? {} };
}

/**
 * A manifest's files by who may see them (issue #1405): `files`, every one no request named, and `requestFiles`, the ones
 * one did, an operator's alone. Two lists and never one with a flag, so a reader that does not know the rule shows too
 * little and not too much. With `requestUnread` where they are marked because the run's request could not be read.
 */
export function artifactFilesOf(manifest) {
	const all = Array.isArray(manifest?.files) ? manifest.files : [];
	return { files: all.filter((f) => f.request !== true), requestFiles: all.filter((f) => f.request === true), ...(manifest?.requestUnread === true ? { requestUnread: true } : {}) };
}

/**
 * Why an image a request names is not shown (issue #1405), one closed word each, in the order they are judged: this worker
 * keeps no files (`off`), the attempt kept none of that name (`not-kept`), the file is an SVG (`svg`), which is a document
 * and no picture to a browser, its bytes are no image this console draws (`not-image`), or its name held one of the job's
 * secrets (`secret`: the one held back without its name). Of an always-on automation's alone (issue #1704): the file is larger than one may be
 * (`size`), its questions keep as much as they may in all (`full`), or its bytes hold one of the automation's secrets (`leaks`).
 */
export const REQUEST_IMAGE_HELD = Object.freeze(["off", "not-kept", "svg", "not-image", "secret", "size", "full", "leaks"]);

const MAX_FILES = 10_000;
const MAX_BYTES = 2 ** 40;

/** The record's `artifacts`, REBUILT from what the collector said: null for anything that is not that shape. */
export function recordedArtifacts(value) {
	if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
	const { kept, bytes, dropped } = value;
	if (!Number.isSafeInteger(kept) || kept < 0 || kept > MAX_FILES) return null;
	if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes > MAX_BYTES) return null;
	if (dropped === null || typeof dropped !== "object" || Array.isArray(dropped)) return null;
	const counts = {};
	for (const reason of ARTIFACT_DROP_REASONS) {
		const n = dropped[reason];
		if (n === undefined) continue;
		if (!Number.isSafeInteger(n) || n < 1 || n > MAX_FILES) return null;
		counts[reason] = n;
	}
	if (Object.keys(dropped).some((key) => !ARTIFACT_DROP_REASONS.includes(key))) return null;
	if (kept === 0 && Object.keys(counts).length === 0) return null;
	return { kept, bytes, dropped: counts };
}

// ── A resident's pages (issue #1162, INT-ARTIFACTS-STORE-CONTRACT, "A resident's pages") ────────────────────────────────

/**
 * The folder under the artifacts store that holds every resident's pages, one folder per resident. Its leading dot keeps
 * it out of the runs' own folders: no run id spells it (`artifactRunDirOf` refuses a leading dot), and every reaper of
 * runs, an older release's included, skips it, since `ARTIFACT_RUN_DIR_RE` does not match it.
 */
export const RESIDENT_PAGES_STORE = ".residents";
export const RESIDENT_PAGES_MANIFEST_VERSION = 1;
/** The one name in `/pages` that is never kept as a file: a resident's living page (issue #1164), read on its own. */
export const RESIDENT_PAGE_FILE = "page.json";
/** A resident's name, as the residents block admits it (`RESIDENT_NAME_RE`, container-names.mjs), for this leaf's readers. */
const RESIDENT_DIR_RE = /^[a-z][a-z0-9-]{0,22}[a-z0-9]$/;

/**
 * And what runs of folders' tasks changed, until a person applies or drops it (issue #1358, folder-change.mjs): one folder a task, read
 * by this host alone. Out of every reaper's way for the same reason, and never served as a run's files are.
 */
export const FOLDER_CHANGES_STORE = ".folder-changes";

/**
 * And the picture of each week of a project (issue #1668, progress-picture.mjs), kept a year where a run's own files go after days: one folder
 * a week, `<project>.<Monday>`, in the shape of a run's, its one file marked as an operator's alone. Out of the reaper's way as well.
 */
export const WEEK_PICTURES_STORE = ".weeks";
export const WEEK_PICTURE_RE = /^[a-z0-9][a-z0-9-]{0,31}\.20\d{2}-\d{2}-\d{2}$/;
export const weekPictureDirOf = (id) => (typeof id === "string" && WEEK_PICTURE_RE.test(id) ? `${WEEK_PICTURES_STORE}/${id}` : null);

/**
 * And the pictures an always-on automation showed with a question or a To do (issue #1704, resident-pictures.mjs), kept as long as the question
 * itself: one folder an ask, `<question id>.<start of the digest of what it asked>`, in the shape of a run's, every file marked as an operator's
 * alone. Out of the reaper's way as well.
 */
export const ASK_PICTURES_STORE = ".asks";
export const ASK_PICTURES_RE = /^[a-f0-9]{64}\.[a-f0-9]{16}$/;
/** The name an ask's pictures are kept and asked for by, from its record's `id` and `askedRunId`, or null for anything else. */
export const askPicturesIdOf = (id, digest) => (/^[a-f0-9]{64}$/.test(id ?? "") && /^[a-f0-9]{64}$/.test(digest ?? "") ? `${id}.${digest.slice(0, 16)}` : null);
export const askPicturesDirOf = (ask) => (typeof ask === "string" && ASK_PICTURES_RE.test(ask) ? `${ASK_PICTURES_STORE}/${ask}` : null);

/**
 * And what a person gave pi (issue #1895, given-files.mjs), kept as long as what it was given to: one folder a file, named by its id, in the shape
 * of a run's, its one file marked as an operator's alone. Kept nowhere else, so a backup of this machine takes it along (docs/backup.md).
 */
export const GIVEN_STORE = ".given";
/** Stands in it, so that the empty place of a disk that is not mounted is never taken for the store. */
export const GIVEN_STORE_MARK = ".store";
export const GIVEN_FILE_RE = /^[a-f0-9]{32}$/;
export const givenDirOf = (id) => (typeof id === "string" && GIVEN_FILE_RE.test(id) ? `${GIVEN_STORE}/${id}` : null);

/** The resident's folder under the store, relative (`.residents/<name>`), or null for a name that is no resident's. */
export function residentPagesDirOf(name) {
	return typeof name === "string" && RESIDENT_DIR_RE.test(name) && !name.includes("--") && !name.includes("pi-") ? `${RESIDENT_PAGES_STORE}/${name}` : null;
}

/**
 * A resident's pages `manifest.json` as its readers take it, REBUILT, or null for anything else: `{ v: 1, resident,
 * readAt, maxFiles, files, dropped }`, each file `{ name, size, sha256, type, scrubbed, changedAt, leftAt, keepUntil }`
 * (`changedAt` when this copy was read, `leftAt` when the resident's folder stopped holding the name, null while it holds
 * it, `keepUntil` when a name that left goes, null while it is held or with no retention). The one validator the console
 * and the channel read through, as `artifactsManifestOf` is a run's.
 */
export function residentPagesManifestOf(text) {
	let raw;
	try { raw = JSON.parse(text); } catch { return null; }
	if (raw === null || typeof raw !== "object" || raw.v !== RESIDENT_PAGES_MANIFEST_VERSION || residentPagesDirOf(raw.resident) === null) return null;
	if (typeof raw.readAt !== "string" || !ISO_RE.test(raw.readAt)) return null;
	if (!Number.isSafeInteger(raw.maxFiles) || raw.maxFiles < 0 || raw.maxFiles > 1000) return null;
	if (!Array.isArray(raw.files) || raw.files.length > 1000) return null;
	const time = (v) => v === null || (typeof v === "string" && ISO_RE.test(v));
	const seen = new Set();
	const files = [];
	for (const f of raw.files) {
		if (f === null || typeof f !== "object" || typeof f.name !== "string" || !ARTIFACT_NAME_RE.test(f.name) || f.name === RESIDENT_PAGE_FILE || seen.has(f.name)) return null;
		if (!Number.isSafeInteger(f.size) || f.size < 0 || typeof f.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(f.sha256)) return null;
		if (!ARTIFACT_TYPES.includes(f.type) || typeof f.scrubbed !== "boolean") return null;
		if (typeof f.changedAt !== "string" || !ISO_RE.test(f.changedAt) || !time(f.leftAt) || !time(f.keepUntil)) return null;
		seen.add(f.name);
		files.push({ name: f.name, size: f.size, sha256: f.sha256, type: f.type, scrubbed: f.scrubbed, changedAt: f.changedAt, leftAt: f.leftAt, keepUntil: f.keepUntil });
	}
	const dropped = {};
	if (raw.dropped === null || typeof raw.dropped !== "object" || Array.isArray(raw.dropped)) return null;
	for (const [reason, n] of Object.entries(raw.dropped)) {
		if (!ARTIFACT_DROP_REASONS.includes(reason) || !Number.isSafeInteger(n) || n < 1 || n > MAX_FILES) return null;
		dropped[reason] = n;
	}
	return { v: 1, resident: raw.resident, readAt: raw.readAt, maxFiles: raw.maxFiles, files, dropped };
}

/** The bytes after an optional UTF-8 byte order mark and ASCII whitespace that open an HTML document, any case. */
const HTML_DOCTYPE = Buffer.from("<!doctype html");

/**
 * Whether `bytes` (a whole file, or the first chunk of one) open an HTML document (issue #1162): an optional byte order
 * mark, ASCII whitespace, then `<!doctype html` in any case, followed by `>` or whitespace, so `<!doctype htmlx>` is not
 * one. The name plays no part, as in every other type judgement here.
 */
export function htmlDocument(bytes) {
	if (!Buffer.isBuffer(bytes)) return false;
	let at = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
	while (at < bytes.length && (bytes[at] === 0x20 || bytes[at] === 0x09 || bytes[at] === 0x0a || bytes[at] === 0x0c || bytes[at] === 0x0d)) at++;
	if (bytes.length < at + HTML_DOCTYPE.length + 1) return false;
	for (let i = 0; i < HTML_DOCTYPE.length; i++) {
		const b = bytes[at + i];
		if ((b >= 0x41 && b <= 0x5a ? b + 0x20 : b) !== HTML_DOCTYPE[i]) return false;
	}
	const next = bytes[at + HTML_DOCTYPE.length];
	return next === 0x3e || next === 0x20 || next === 0x09 || next === 0x0a || next === 0x0c || next === 0x0d;
}
