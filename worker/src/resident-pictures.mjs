/**
 * The pictures an always-on automation shows with a question or a To do (issue #1704, `INT-RESIDENT-RUNTIME-CONTRACT` "Its questions",
 * `INT-ARTIFACTS-STORE-CONTRACT` "The pictures of an automation's question"): a detail of a page's question names files at the top of `/pages`,
 * and the resident's holder copies them when it asks the question.
 *
 * WHY A COPY. The automation runs on and writes its files again, while a person may look at the question days later: what they decide on is the
 * picture as it was when it was asked. And a file of `/pages` is a page, which a viewer may open, where a picture of a question is an
 * operator's alone, as a run's is (request-images.mjs): nobody took a secret out of its pixels.
 *
 * WHERE. `<PI_ARTIFACTS_DIR>/.asks/<question id>.<start of its digest>/`, in the shape of a run's folder (artifacts.mjs), its manifest naming
 * that id in the run's place and every file marked `request`. A question asked again with other words is another folder. It is copied BEFORE the
 * question is published, so a question never names a picture that is still to come, and it goes with the question: when its block leaves the
 * page, when it is asked anew, and by the sweep, which reads the records themselves, for all that ended elsewhere.
 *
 * LIMITS. One file is at most what one of its pages may be (`residentPagesLimits`), and the pictures of all its questions together at most
 * what this host keeps of one run (`PI_ARTIFACTS_MAX_RUN_MB`). What is not shown says why in a closed word (`REQUEST_IMAGE_HELD`), and its
 * question is asked all the same: a person can still answer it.
 */
import { createHash, randomBytes } from "node:crypto";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { ARTIFACT_IMAGE_TYPES, ARTIFACTS_FILES_DIR, ARTIFACTS_MANIFEST, ASK_PICTURES_RE, ASK_PICTURES_STORE, artifactsManifestOf, artifactsManifestVersionFor, askPicturesIdOf } from "./artifacts-record.mjs";
import { artifactSvg, artifactTypeOf } from "./artifacts.mjs";
import { requestDetailsOf } from "./request-contract.mjs";
import { settleRequestImages } from "./request-images.mjs";
import { RESIDENT_PAGE_QUESTIONS_MAX } from "./resident-page.mjs";
import { readResidentFile, residentPagesLimits } from "./resident-pages.mjs";
import { residentPaths } from "./residents.mjs";

/** How many reads in a row a question waits for a file that is being written, a read a minute, before it is asked without it. */
export const ASK_PICTURE_WAITS = 5;
/** How old a folder must be before the sweep judges it: its question may be on its way to the store. */
export const ASK_PICTURES_SETTLE_MS = 3600 * 1000;
/** How many questions are read at once: a store reads the first 1,000 of a list (`readMany`), and one it left out would look gone. */
const CLEAR_AT_ONCE = 200;
/** The states of a question whose pictures stay. */
const STANDS = Object.freeze(["open", "answered", "claimed"]);

const codeOf = (error) => (typeof error?.code === "string" && /^[A-Z0-9_]{1,32}$/.test(error.code) ? error.code : "error");
const imagesOf = (request) => requestDetailsOf(request).flatMap((detail) => (Array.isArray(detail?.images) ? detail.images : []));
/** How many pictures a request names, and the bytes of the ones a settled request shows. */
export const askPictureCount = (request) => imagesOf(request).length;
export const askPictureBytes = (request) => imagesOf(request).reduce((sum, image) => sum + (Number.isSafeInteger(image.size) ? image.size : 0), 0);

/** `limits` this host's artifacts settings (`{ maxFiles, maxFileMb, maxRunMb }`), `host` its worker's name. */
export function makeResidentPictures({ residentsDir, storeDir, limits = {}, host, now = Date.now, fs = nodeFs, log = () => {} } = {}) {
	const on = typeof storeDir === "string" && storeDir !== "" && typeof residentsDir === "string" && residentsDir !== "" && limits.maxFiles > 0;
	const root = on ? join(storeDir, ASK_PICTURES_STORE) : null;
	/** Resident -> the asks that wait for a file being written, each with how many reads it waited. */
	const waiting = new Map();
	const aside = (word, ask) => join(root, `.${word}-${ask}-${randomBytes(6).toString("hex")}`);
	const remove = (ask) => {
		const old = aside("reap", ask);
		try {
			fs.renameSync(join(root, ask), old);
			fs.rmSync(old, { recursive: true, force: true });
			return true;
		} catch (error) {
			if (error?.code !== "ENOENT") log("resident_pictures_unremoved", { code: codeOf(error) });
			return false;
		}
	};
	/** What an ask that stands kept, as `settleRequestImages` takes it, from its own folder. */
	const keptOf = (ask) => {
		let manifest = null;
		try {
			manifest = artifactsManifestOf(fs.readFileSync(join(root, ask, ARTIFACTS_MANIFEST), "utf8"));
		} catch {}
		return { files: (manifest?.jobId === ask ? manifest.files : []).map((f) => ({ name: f.name, size: f.size, type: f.type, svg: false, requested: true })) };
	};
	const write = (ask, files) => {
		const at = new Date(Number(now())).toISOString();
		const entries = files.map((f) => ({ name: f.name, size: f.size, sha256: createHash("sha256").update(f.bytes).digest("hex"), type: f.type, scrubbed: false, request: true }));
		const manifest = { v: artifactsManifestVersionFor(entries), jobId: ask, createdAt: at, keepUntil: null, files: entries, dropped: {} };
		const staging = aside("tmp", ask);
		try {
			fs.mkdirSync(join(staging, ARTIFACTS_FILES_DIR), { recursive: true, mode: 0o700 });
			for (const f of files) fs.writeFileSync(join(staging, ARTIFACTS_FILES_DIR, f.name), f.bytes, { mode: 0o600, flag: "wx" });
			fs.writeFileSync(join(staging, ARTIFACTS_MANIFEST), `${JSON.stringify(manifest)}\n`, { mode: 0o600, flag: "wx" });
			remove(ask);
			fs.renameSync(staging, join(root, ask));
		} catch (error) {
			// Half a copy on a disk that is full would stay there until a sweep, and take the room of the next one.
			try { fs.rmSync(staging, { recursive: true, force: true }); } catch {}
			throw error;
		}
	};
	/** The folders `asks` whose question does not stand, by `records(ids)` (`readMany`), go: `{ removed }`, with `unread` where it did not answer. One that a newer release wrote stands. */
	const clear = async (asks, records, stopped = () => false) => {
		let removed = 0;
		for (let i = 0; i < asks.length && !stopped(); i += CLEAR_AT_ONCE) {
			const some = asks.slice(i, i + CLEAR_AT_ONCE);
			const got = await records(some.map((ask) => ask.slice(0, 64)));
			if (!got?.ok) return { removed, unread: true };
			removed += some.filter((ask) => {
				const record = got.records.get(ask.slice(0, 64)) ?? null;
				const stands = record !== null && (record.newer === true || (STANDS.includes(record.state) && askPicturesIdOf(record.id, record.askedRunId) === ask));
				return !stands && remove(ask);
			}).length;
		}
		return { removed };
	};

	return {
		on,
		/**
		 * The scrubbed `request` of the ask `{ id, digest }` with its pictures settled: `{ request }`, or `{ changing: true }` while a file it
		 * names is being written, and then the ask waits for the next read. `standing` says that this very ask has a record, whose pictures are the
		 * ones it was asked with, and `taken` is the bytes the resident's other questions keep. `copied` beside it says that nothing of this ask was
		 * there before, so whoever learns that it was not taken may take the copy away. Never throws.
		 */
		settle({ name, pages, id, digest, request, secretValues = [], standing = false, taken = 0 }) {
			const images = imagesOf(request);
			const ask = askPicturesIdOf(id, digest);
			if (images.length === 0 || ask === null) return { request };
			if (!on) return { request: settleRequestImages(request, { kept: null }) };
			// An ask that stands, or one copied before that could not be published yet: what was copied then.
			const had = keptOf(ask);
			// A folder of this very ask is what a person saw when it was asked, whole or not, and also where a later release wrote its list: never written over.
			if (standing || fs.existsSync(join(root, ask))) return { request: settleRequestImages(request, { kept: had, host }) };
			const most = residentPagesLimits(pages, limits);
			const secrets = secretValues.filter((v) => typeof v === "string" && v.length >= 8).map((v) => Buffer.from(v));
			const why = new Map();
			const files = [];
			let room = most.maxTotalBytes - taken;
			const waits = waiting.get(name) ?? new Map();
			waiting.set(name, waits);
			// A page that names new keys on every read leaves its earlier asks here: past a page's worth they are forgotten.
			if (waits.size > RESIDENT_PAGE_QUESTIONS_MAX) waits.clear();
			for (const file of new Set(images.map((image) => image.file))) {
				const read = readResidentFile(join(residentPaths(residentsDir, name).pages, file), { fs, maxBytes: most.maxFileBytes });
				if (read.changing && (waits.get(ask) ?? 0) < ASK_PICTURE_WAITS) {
					waits.set(ask, (waits.get(ask) ?? 0) + 1);
					return { changing: true };
				}
				if (read.bytes === undefined) { why.set(file, read.tooBig ? "size" : "not-kept"); continue; }
				const type = artifactTypeOf(read.bytes);
				if (artifactSvg({ name: file, type, bytes: read.bytes })) why.set(file, "svg");
				else if (!ARTIFACT_IMAGE_TYPES.includes(type)) why.set(file, "not-image");
				else if (secrets.some((secret) => read.bytes.includes(secret))) why.set(file, "leaks");
				else if (read.bytes.length > room) why.set(file, "full");
				else {
					room -= read.bytes.length;
					files.push({ name: file, bytes: read.bytes, size: read.bytes.length, type, svg: false, requested: true });
				}
			}
			waits.delete(ask);
			try {
				if (files.length > 0) write(ask, files);
				return { request: settleRequestImages(request, { kept: { files, why }, host }), ...(files.length > 0 ? { copied: true } : {}) };
			} catch (error) {
				log("resident_pictures_not_kept", { name, code: codeOf(error) });
				return { request: settleRequestImages(request, { kept: { files: [] }, host }) };
			}
		},
		/** The pictures of the one ask `{ id, digest }` go: its question was not taken. Never throws. */
		forget(id, digest) {
			const ask = on ? askPicturesIdOf(id, digest) : null;
			return ask !== null && remove(ask);
		},
		/** The asks `[{ id, digest }]` of which nobody knows whether they were taken: the ones whose question does not stand go. Whether `records` answered. Never throws. */
		async recheck(asks, records) {
			const names = on ? asks.map(({ id, digest }) => askPicturesIdOf(id, digest)).filter((ask) => ask !== null) : [];
			try { return (await clear(names, records)).unread !== true; } catch { return false; }
		},
		/** The pictures of question `id` go, but for the ones of its ask `digest` where that is given. Never throws. */
		drop(id, digest = null) {
			if (!on) return 0;
			let names;
			try { names = fs.readdirSync(root); } catch { return 0; }
			const stays = digest === null ? null : askPicturesIdOf(id, digest);
			return names.filter((ask) => ASK_PICTURES_RE.test(ask) && ask.startsWith(`${id}.`) && ask !== stays && remove(ask)).length;
		},
		/**
		 * The sweep (start.mjs puts it on the retention timer): a folder whose question ended, asks for something else by now or is gone, and what
		 * a stopped write left behind. `records(ids)` reads the questions (`readMany`); where it does not answer, every folder stays. Never throws.
		 */
		async sweep({ records, stopped = () => false } = {}) {
			if (!on) return { removed: 0 };
			let names;
			try { names = fs.readdirSync(root); } catch { return { removed: 0 }; }
			const old = names.filter((name) => {
				try { return fs.lstatSync(join(root, name)).mtimeMs + ASK_PICTURES_SETTLE_MS <= Number(now()); } catch { return false; }
			});
			let removed = 0;
			for (const name of old.filter((left) => /^\.(?:tmp|reap)-/.test(left))) {
				try {
					fs.rmSync(join(root, name), { recursive: true, force: true });
					removed += 1;
				} catch (error) { log("resident_pictures_unremoved", { code: codeOf(error) }); }
			}
			removed += (await clear(old.filter((name) => ASK_PICTURES_RE.test(name)), records, stopped)).removed;
			if (removed > 0) log("resident_pictures_removed", { removed });
			return { removed };
		},
	};
}
