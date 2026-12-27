/**
 * How a project looked in a week (issue #1668, `INT-ARTIFACTS-STORE-CONTRACT`, "A week's picture"): one image a week, beside the runs' own
 * files on the disk of the machine that made it, and kept for a year.
 *
 * WHERE IT COMES FROM. A test of main keeps files as any job does, and when it said its result the machine it ran on copies one of them
 * here: the image named `screen`, else the first by name. Or a person adds a photo, for hardware and for anything without a screen;
 * the console cleaned it and left it in Valkey, and the first machine that keeps files takes it. The newest of a week stands.
 *
 * ON DISK AND NOT IN VALKEY: a year of pictures is up to 53 MB a project, and Valkey's memory is every queue's. So a week's picture is
 * gone with its machine, and the page says so.
 *
 * It is an agent's file. Its one copy is marked as an operator's alone, so no reader shows it to a viewer, whichever release that reader is.
 */
import { createHash, randomBytes } from "node:crypto";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { ARTIFACT_IMAGE_TYPES, ARTIFACTS_FILES_DIR, ARTIFACTS_MANIFEST, WEEK_PICTURES_STORE, WEEK_PICTURE_RE, artifactRunDirOf, artifactsManifestOf, artifactsManifestVersionFor, weekPictureDirOf } from "./artifacts-record.mjs";
import { artifactTypeOf } from "./artifacts.mjs";
import { pictureEnding } from "./progress-store.mjs";
import { isZone, weekAt } from "./week-record.mjs";

export const WEEK_PICTURE_MAX_BYTES = 1024 * 1024;
/** A year of weeks and one more, so a picture outlives the week's own record by no day that matters. */
export const WEEK_PICTURE_KEPT_MS = 372 * 86_400_000;
const LEFTOVER_MS = 3_600_000;

/** Which of a run's kept files is the picture: the image named `screen`, else the first by name, of those that fit. Null for none. */
export function pictureOf(files) {
	const fits = files.filter((f) => ARTIFACT_IMAGE_TYPES.includes(f.type) && f.size > 0 && f.size <= WEEK_PICTURE_MAX_BYTES).sort((a, b) => (a.name < b.name ? -1 : 1));
	return fits.find((f) => /^screen\.[a-z]+$/i.test(f.name)) ?? fits[0] ?? null;
}

/** Whether a run kept an image that was too large to be the picture, which the log says and no page can guess. */
const tooLarge = (files) => files.some((f) => ARTIFACT_IMAGE_TYPES.includes(f.type) && f.size > WEEK_PICTURE_MAX_BYTES);

/** `storeDir` the files store of this machine or null where it keeps none, `host` its name, `store` `makeProgressStore`, `zone()` the console's. */
export function makeWeekPictures({ storeDir, host, store, zone, now = Date.now, log = () => {}, fs = nodeFs }) {
	const on = typeof storeDir === "string" && storeDir !== "" && typeof host === "string";

	/** One picture as this project's of the week `at` is in: written beside, renamed into place, then said. */
	async function keep(project, bytes, { at, type, ...from }) {
		const said = await zone();
		const { week } = weekAt(at, isZone(said) ? said : "UTC");
		const id = `${project}.${week}`;
		const name = `screen.${pictureEnding(type)}`;
		const picture = { host, name, type, size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"), at, ...from };
		// Another machine's, or an older try of this one's, that is newer stands: nothing is written over it.
		const [stands] = await store.pictures(project, [week]);
		if (stands !== null && stands.at > at) return false;
		const files = [{ name, size: picture.size, sha256: picture.sha256, type, scrubbed: false, request: true }];
		const manifest = { v: artifactsManifestVersionFor(files), jobId: id, createdAt: new Date(at).toISOString(), keepUntil: new Date(at + WEEK_PICTURE_KEPT_MS).toISOString(), files, dropped: {} };
		const root = join(storeDir, WEEK_PICTURES_STORE);
		const aside = (word) => join(root, `.${word}-${id}-${randomBytes(6).toString("hex")}`);
		const staging = aside("tmp");
		fs.mkdirSync(join(staging, ARTIFACTS_FILES_DIR), { recursive: true, mode: 0o700 });
		fs.writeFileSync(join(staging, ARTIFACTS_FILES_DIR, name), bytes, { mode: 0o600, flag: "wx" });
		fs.writeFileSync(join(staging, ARTIFACTS_MANIFEST), `${JSON.stringify(manifest)}\n`, { mode: 0o600, flag: "wx" });
		const old = aside("reap");
		try { fs.renameSync(join(storeDir, weekPictureDirOf(id)), old); } catch (error) { if (error?.code !== "ENOENT") throw error; }
		fs.renameSync(staging, join(storeDir, weekPictureDirOf(id)));
		fs.rmSync(old, { recursive: true, force: true });
		return store.keepPicture(project, week, picture);
	}

	const failed = (event, project, error) => { log(event, { project, code: typeof error?.code === "string" && /^[A-Z0-9_]{1,32}$/.test(error.code) ? error.code : "error" }); return false; };
	return {
		on,
		/** The picture a test of main left among what its run `jobId` kept, `what` its automation's name. Never throws. */
		async fromRun({ project, jobId, files, what = null, at = now() }) {
			try {
				if (!on) return false;
				const file = pictureOf(files);
				if (file === null) {
					if (tooLarge(files)) log("week_picture_too_large", { project });
					return false;
				}
				// From the copy that was kept, whose bytes were read once, held to the job's secrets and are nobody's to change any more.
				const bytes = fs.readFileSync(join(storeDir, artifactRunDirOf(jobId), ARTIFACTS_FILES_DIR, file.name));
				if (bytes.length !== file.size || artifactTypeOf(bytes) !== file.type) return false;
				return await keep(project, bytes, { at, type: file.type, run: jobId, ...(what !== null && { what }) });
			} catch (error) { return failed("week_picture_not_kept", project, error); }
		},
		/** The photo that waits for this project, where one does. Never throws: one that could not be written waits for the next look. */
		async takePhoto(project) {
			try {
				if (!on) return false;
				const waits = await store.photo(project);
				if (waits === null) return false;
				const { data, type, at, by } = waits.photo ?? {};
				const bytes = Buffer.from(typeof data === "string" ? data : "", "base64");
				if (bytes.length > 0 && bytes.length <= WEEK_PICTURE_MAX_BYTES && artifactTypeOf(bytes) === type && Number.isSafeInteger(at)) await keep(project, bytes, { at, type, by });
				await waits.kept();
				return true;
			} catch (error) { return failed("week_photo_not_kept", project, error); }
		},
		/** What is past its year goes, and what a stopped write left behind. Never throws. */
		sweep() {
			if (!on) return 0;
			const root = join(storeDir, WEEK_PICTURES_STORE);
			let names;
			try { names = fs.readdirSync(root); } catch { return 0; }
			let removed = 0;
			for (const name of names) {
				try {
					const path = join(root, name);
					const st = fs.lstatSync(path);
					let due = null;
					if (/^\.(?:tmp|reap)-/.test(name)) due = st.mtimeMs + LEFTOVER_MS;
					else if (WEEK_PICTURE_RE.test(name)) {
						let manifest = null;
						try { manifest = artifactsManifestOf(fs.readFileSync(join(path, ARTIFACTS_MANIFEST), "utf8")); } catch {}
						due = Date.parse(manifest?.keepUntil ?? "") || st.mtimeMs + WEEK_PICTURE_KEPT_MS;
					}
					if (due === null || due > now()) continue;
					fs.rmSync(path, { recursive: true, force: true });
					removed += 1;
				} catch (error) { failed("week_picture_not_removed", null, error); }
			}
			return removed;
		},
	};
}
