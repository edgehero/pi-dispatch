/**
 * Which images on this machine pi-dispatch may remove (issue #1422, DES-DISK-CLEANS-ONLY-ITS-OWN): the ones it pulled itself
 * and the ones a person ticked, each by its id, in one file beside the deployment's `.env`. Every other image is never
 * touched, whatever its name, labels or digests say.
 *
 * WHY A RECORD AND NOT WHAT THE IMAGE SAYS (measured, docker 27.4 and 27.5):
 *   - a label is inherited: an image a person builds FROM ours carries every label ours has;
 *   - a name is anyone's: `docker tag` puts ours on any image;
 *   - a registry digest is no proof either. On the containerd image store, which new Docker installs use, an image built
 *     here and named `ghcr.io/edgehero/pi-job:x` has the digest `ghcr.io/edgehero/pi-job@sha256:...` with no pull at all.
 * An id is none of these: a derived image has its own. So an image is ours when its id is in this file.
 *
 * WHO WRITES IT: `pi-dispatch up` and doctor's own fix, right after their own `docker pull` of the official image
 * (`recordPulled`, which also reads the family label and refuses an image without one of pi-dispatch's), and the host
 * operation `image-adopt`, which only a person asks for. A file that does not read, or that a newer release wrote, means
 * nothing is ours: no image goes, and no writer replaces it.
 */
import { randomBytes } from "node:crypto";
import { chmodSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const IMAGE_RECORD_FILE = ".pi-dispatch-images.json";
export const IMAGE_RECORD_VERSION = 1;
/** Past this many entries nothing more is written: a machine holds tens of images. */
export const IMAGE_RECORD_MAX = 500;
export const IMAGE_ID_RE = /^sha256:[0-9a-f]{64}$/;
/** The label that names the family in our own image (image/Dockerfile); the release is the image workflow's own label. */
export const FAMILY_LABEL = "dev.pi-dispatch.family";
export const RELEASE_LABEL = "org.opencontainers.image.version";
/** An image of a release from before the family label says it is ours by this one. */
const PI_VERSION_LABEL = "dev.pi-dispatch.pi-version";
export const OFFICIAL_REPOSITORY = "ghcr.io/edgehero/pi-job";
export const OFFICIAL_FAMILY = "pi-job";
const FAMILY_RE = /^[a-z0-9][a-z0-9._/:-]{0,127}$/;
const RELEASE_RE = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/;
const TAG_RE = /^[a-z0-9][A-Za-z0-9._/:-]{0,254}$/;
const defaultFs = { readFileSync, writeFileSync, renameSync, rmSync, chmodSync };
const object = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** Whether `ref` names an image in the official repository, by tag or by digest. */
export const isOfficialRef = (ref) => typeof ref === "string" && (ref === OFFICIAL_REPOSITORY || ref.startsWith(`${OFFICIAL_REPOSITORY}:`) || ref.startsWith(`${OFFICIAL_REPOSITORY}@`));

/**
 * The family of an image a person ticked, from the name it has: its repository and what its tag says before a version, so
 * `pi-job:acme-5.8.0` and `pi-job:acme-5.7.1` are one family and `pi-job:5.8.0` another. Null for an image with no name.
 * Never from its label, which an image built from ours has inherited.
 */
export function familyOfTag(tag) {
	if (typeof tag !== "string" || !TAG_RE.test(tag)) return null;
	const at = tag.lastIndexOf(":");
	const split = at > tag.lastIndexOf("/");
	const repository = split ? tag.slice(0, at) : tag;
	const word = (split ? tag.slice(at + 1) : "").replace(/(?:^|[-_.])v?\d+(?:\.\d+)*(?:[-+._][A-Za-z0-9.+_-]*)?$/, "").replace(/^latest$/, "");
	const family = word === "" ? repository : `${repository}:${word.toLowerCase()}`;
	return FAMILY_RE.test(family) ? family : null;
}

/** One entry through its closed shape, or null. */
function entryOf(v) {
	if (!object(v) || !["pulled", "adopted"].includes(v.by) || !Number.isSafeInteger(v.at) || v.at < 0) return null;
	const family = v.family === null ? null : typeof v.family === "string" && FAMILY_RE.test(v.family) ? v.family : undefined;
	const release = v.release === null || v.release === undefined ? null : typeof v.release === "string" && RELEASE_RE.test(v.release) ? v.release : undefined;
	const tags = v.tags === undefined ? [] : Array.isArray(v.tags) && v.tags.length <= 20 && v.tags.every((t) => typeof t === "string" && TAG_RE.test(t)) ? v.tags : undefined;
	if (family === undefined || release === undefined || tags === undefined) return null;
	return { by: v.by, family, release, at: v.at, tags };
}

/**
 * The record as it stands: `{ ok: true, images }`, `images` an object by id (empty where there is no file), or
 * `{ ok: false, reason }` for a file that is there and does not read (`unread`, `invalid`, `newer`).
 */
export function readImageRecord(dir, { fs = defaultFs } = {}) {
	let text;
	try {
		text = fs.readFileSync(join(dir, IMAGE_RECORD_FILE), "utf8");
	} catch (error) {
		return error?.code === "ENOENT" ? { ok: true, images: Object.create(null) } : { ok: false, reason: "unread" };
	}
	let v;
	try { v = JSON.parse(text); } catch { return { ok: false, reason: "invalid" }; }
	if (!object(v) || !Number.isSafeInteger(v.version)) return { ok: false, reason: "invalid" };
	if (v.version > IMAGE_RECORD_VERSION) return { ok: false, reason: "newer" };
	if (v.version !== IMAGE_RECORD_VERSION || !object(v.images) || Object.keys(v.images).length > IMAGE_RECORD_MAX) return { ok: false, reason: "invalid" };
	const images = Object.create(null);
	for (const [id, raw] of Object.entries(v.images)) {
		const entry = IMAGE_ID_RE.test(id) ? entryOf(raw) : null;
		// One entry that does not read refuses the file: a hand edit is said, never half believed.
		if (entry === null) return { ok: false, reason: "invalid" };
		images[id] = entry;
	}
	return { ok: true, images };
}

/** Rewrite the record through `change(images)`, whole or not at all: a temporary file of 0600 beside it, then one rename. */
function rewrite(dir, change, { fs = defaultFs } = {}) {
	const got = readImageRecord(dir, { fs });
	if (!got.ok) return got;
	const images = change({ ...got.images });
	if (Object.keys(images).length > IMAGE_RECORD_MAX) return { ok: false, reason: "full" };
	const path = join(dir, IMAGE_RECORD_FILE);
	const tmp = `${path}.${process.pid}-${randomBytes(4).toString("hex")}.tmp`;
	try {
		fs.writeFileSync(tmp, `${JSON.stringify({ version: IMAGE_RECORD_VERSION, images }, null, 2)}\n`, { mode: 0o600, flag: "wx" });
		fs.renameSync(tmp, path);
	} catch (error) {
		try { fs.rmSync(tmp, { force: true }); } catch { /* the write's own error is the one that counts */ }
		return { ok: false, reason: error?.code === "ENOSPC" ? "disk-full" : "unwritable" };
	}
	return { ok: true, images };
}

/**
 * Record the image this process has JUST pulled as `ref`: read by that name, and only from the official repository, with one
 * of pi-dispatch's own labels on it. `inspect(ref)` answers `{ id, labels }` or null. Never throws; the answer says why
 * nothing was recorded, which costs no more than that this image is never cleaned up by itself.
 */
export async function recordPulled({ dir, ref, inspect, now = () => Date.now(), fs = defaultFs }) {
	if (!isOfficialRef(ref)) return { ok: false, reason: "not-official" };
	let seen = null;
	try { seen = await inspect(ref); } catch { /* said below */ }
	if (!seen || !IMAGE_ID_RE.test(seen.id ?? "")) return { ok: false, reason: "not-read" };
	const labels = object(seen.labels) ? seen.labels : {};
	if (labels[FAMILY_LABEL] !== OFFICIAL_FAMILY && typeof labels[PI_VERSION_LABEL] !== "string") return { ok: false, reason: "no-label" };
	const release = RELEASE_RE.test(labels[RELEASE_LABEL] ?? "") ? labels[RELEASE_LABEL] : null;
	return rewrite(dir, (images) => ({ ...images, [seen.id]: { by: "pulled", family: OFFICIAL_FAMILY, release, at: now(), tags: [] } }), { fs });
}

/**
 * A person's ticks: `rows` (`{ id, tags }`, as the machine lists them now) join the adoption list, or leave it. An image
 * pi-dispatch pulled itself stays recorded as pulled either way. The tags it had are kept with it: a name it gets later
 * is one the person never saw, and holds it (disk-plan.mjs).
 */
export function adoptImages({ dir, rows, adopted, now = () => Date.now(), fs = defaultFs }) {
	return rewrite(dir, (images) => {
		for (const { id, tags } of rows) {
			if (images[id]?.by === "pulled") continue;
			if (!adopted) { delete images[id]; continue; }
			const named = tags.filter((t) => TAG_RE.test(t)).slice(0, 20);
			images[id] = { by: "adopted", family: familyOfTag(named[0]), release: null, at: now(), tags: named };
		}
		return images;
	}, { fs });
}

/** Drop entries whose image is gone, so the file never grows: `present` is a complete listing. */
export function forgetImages({ dir, gone, fs = defaultFs }) {
	if (gone.length === 0) return { ok: true };
	return rewrite(dir, (images) => {
		for (const id of gone) delete images[id];
		return images;
	}, { fs });
}
