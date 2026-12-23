/**
 * What the disk cleaning would remove, in which order, and why the rest stays (issue #1422, DES-DISK-CLEANS-ONLY-ITS-OWN).
 * Pure: it is handed what was read and removes nothing. Doctor lists it, a host request binds it, and the cleaning makes a
 * fresh one before every few removals and removes only what is still in it.
 *
 * An image goes only when ALL of this holds: its id is in this machine's record (`image-record.mjs`: pulled by pi-dispatch
 * or ticked by a person), it has no name pi-dispatch or that person does not know, nothing names it, no container uses it,
 * and it is not the newest version before the one in use. Everything else has one reason to stay.
 */
import { isOfficialRef } from "./image-record.mjs";

/** The order things go in, and the rows of the split a person reads. */
export const DISK_STEPS = Object.freeze(["sandboxes", "run-files", "images", "build-cache"]);
const LOCAL_OFFICIAL_TAG = /^pi-job:(?:latest|\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?|sha-[0-9a-f]{7,40})$/;

/** Each image the deployment names, once, with what names it: `[{ ref, by: { what, name } }]`, in order. */
export function namedImages({ jobImage, triggers = [], residents = {}, sandboxes = [], queued = [], questions = [], tasks = [] }) {
	const out = [];
	const seen = new Set();
	const add = (ref, what, name) => {
		if (typeof ref !== "string" || ref === "" || seen.has(ref)) return;
		seen.add(ref);
		out.push({ ref, by: { what, name } });
	};
	add(jobImage, "default", null);
	// One that is switched off keeps its line as written, and a person can switch it on again (triggers.mjs `OFF_TYPE`).
	for (const t of triggers) for (const as of [t, t?.written]) add(as?.run?.image, "trigger", typeof as?.on?.id === "string" ? as.on.id : null);
	for (const [name, entry] of Object.entries(residents ?? {})) add(entry?.image, "resident", name);
	for (const s of sandboxes) add(s?.image, "sandbox", s?.jobId ?? null);
	for (const j of queued) add(j?.image, "queued", j?.id ?? null);
	for (const q of questions) add(q?.image, "question", q?.id ?? null);
	for (const t of tasks) add(t?.image, "task", t?.id ?? null);
	return out;
}

/**
 * `images` the machine's listing, `record` the ids that may go, `named` the ids something names (`[{ id, by }]`), `used`
 * the ids a container uses, `others` the ids another deployment on this daemon names or pulled. Answers `{ remove, keep }`: `remove` without a name first and then superseded, each oldest first.
 */
export function planImages({ images, record, named, used, others = new Set() }) {
	const by = new Map(named.map((n) => [n.id, n.by]));
	const rows = images.map((image) => ({ ...image, mark: record[image.id] ?? null }));
	const families = new Map();
	for (const row of rows) {
		if (row.mark?.family) families.set(row.mark.family, [...(families.get(row.mark.family) ?? []), row]);
	}
	// The newest version before the one in use, a family: kept whatever else would keep it, so it is counted once.
	const top = new Map(), previous = new Map();
	for (const [family, all] of families) {
		const inUse = all.filter((r) => by.has(r.id)).map((r) => r.created);
		const newest = inUse.length > 0 ? Math.max(...inUse) : Infinity;
		top.set(family, newest);
		const older = all.filter((r) => !by.has(r.id) && r.created > 0 && r.created <= newest).sort((a, b) => b.created - a.created);
		if (older.length > 0) previous.set(family, older[0].id);
	}
	const reason = (row) => {
		if (by.has(row.id)) return "named";
		if (used.has(row.id)) return "in-use";
		if (row.mark === null) return "not-marked";
		if (others.has(row.id)) return "other-deployment";
		const known = row.mark.by === "adopted" ? (t) => row.mark.tags.includes(t) : (t) => isOfficialRef(t) || LOCAL_OFFICIAL_TAG.test(t);
		if (!row.tags.every(known)) return "other-name";
		if (!(row.created > 0)) return "undated";
		if (row.mark.family === null) return null;
		if (row.created > top.get(row.mark.family)) return "newer";
		return previous.get(row.mark.family) === row.id ? "previous" : null;
	};
	const remove = [], keep = [];
	for (const { mark, ...row } of rows) {
		const why = reason({ ...row, mark });
		const said = { id: row.id, tags: row.tags, family: mark?.family ?? null, release: mark?.release ?? row.release ?? null, created: row.created, size: row.size };
		if (why === null) remove.push({ ...said, why: row.tags.length === 0 ? "dangling" : "superseded" });
		else keep.push({ ...said, reason: why, ...(why === "named" ? { by: by.get(row.id) } : {}) });
	}
	remove.sort((a, b) => (a.why === b.why ? a.created - b.created || (a.id < b.id ? -1 : 1) : a.why === "dangling" ? -1 : 1));
	return { remove, keep };
}

/**
 * The plan from what this machine and deployment say now, or `{ unread: <what> }`: with one part not read, no image goes,
 * since the part not read may be the one that names it. `readers`: `record()`, `references()` (the parts of
 * `namedImages`, or null), `docker` (disk-docker.mjs), and `deployment`, `{ by, list }`: who this one is on that daemon.
 */
export async function readImagePlan({ docker, record, references, deployment }) {
	const marks = record();
	if (!marks.ok) return { unread: "image-record", why: marks.reason };
	const images = await docker.images();
	if (images === null) return { unread: "docker" };
	// The names AFTER the listing, so an image named meanwhile is named here too.
	const refs = await references();
	if (refs === null || refs?.unread) return { unread: refs?.unread ?? "references" };
	const named = [];
	for (const { ref, by } of namedImages(refs)) {
		const id = await docker.resolve(ref);
		if (id === null) return { unread: "docker" };
		if (typeof id === "string" && !named.some((n) => n.id === id)) named.push({ id, by });
	}
	const present = new Set(images.map((i) => i.id));
	const others = await docker.exchange({ ...deployment, named: named.map((n) => n.id), recorded: Object.keys(marks.images).filter((id) => present.has(id)) });
	if (others === null) return { unread: "deployments" };
	const used = await docker.usedImages();
	if (used === null) return { unread: "docker" };
	return { ...planImages({ images, record: marks.images, named, used, others }), present, marks: marks.images };
}

const NAMED_WORDS = Object.freeze({ default: "PI_JOB_IMAGE names it", trigger: "an automation names it", resident: "a resident names it", sandbox: "a kept sandbox was run on it", queued: "a job in line names it", question: "an open question's run names it", task: "a task that waits names it" });
const KEPT_WORDS = Object.freeze({
	"not-marked": "pi-dispatch did not pull it and nobody ticked it", "other-name": "it has a name pi-dispatch does not know", "in-use": "a container uses it",
	newer: "it is newer than the one in use", previous: "it is the version before", undated: "it does not say when it was made",
	"other-deployment": "another pi-dispatch on this Docker names it or pulled it",
});
/** Why an image stays, in words. */
export const keptWords = (row) => (row.reason === "named" ? NAMED_WORDS[row.by?.what] ?? "it is named" : KEPT_WORDS[row.reason] ?? "it is kept");
/** What a person calls an image: its first name, or the start of its id. */
export const imageName = (row) => row.tags[0] ?? row.id.slice(7, 19);
