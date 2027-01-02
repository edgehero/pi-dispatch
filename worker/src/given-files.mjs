/**
 * The files a person gave pi, on the disk of the machine that keeps them (issue #1895, `DES-GIVEN-THINGS`). given.mjs has the record; this is the
 * worker's half: take a file off Valkey, keep it, hand it to a run here or on another machine, and remove it once it is nobody's.
 *
 *   <artifacts>/.given/.store                               says that this is the store, and not the place its disk was not mounted on
 *   <artifacts>/.given/<id>/manifest.json, files/<name>     one folder a file, in the shape of a run's
 *   <artifacts>/.given/.tmp-<id>/part                       one that is coming in
 *
 * COMING IN. A piece is written at its own place, and only then does Valkey let it go. So a worker that stops halfway goes on where it was, and a
 * piece written twice is the same piece. Before the first one, the disk must have room for the whole file and still start a job after it.
 *
 * WHAT IS KEPT is what this machine read back from its disk: that digest stands in the record, and every later reader is held to it. A picture is
 * written anew without what a camera adds (todo-photo.mjs). Any other file is kept as it came, its own hidden data included, and a text with a key
 * or a password in it is not kept at all.
 *
 * A DISK THAT IS NOT MOUNTED HAS LOST NOTHING. A store without its mark, while a task has a file on this machine, is not this machine's store: nothing is
 * written there, nothing is called gone, and the machine says that it keeps no files, which the task's page shows. Where no task has one there is
 * nothing to lose, so the store is made.
 *
 * REMOVED as soon as a person takes it away, and by a sweep where nobody has had it for a day. A Valkey that does not answer removes nothing.
 */
import { createHash, randomBytes } from "node:crypto";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { ARTIFACTS_CHUNK_BYTES, openHostArtifactTransfer } from "./artifacts-channel.mjs";
import { ARTIFACTS_FILES_DIR, ARTIFACTS_MANIFEST, GIVEN_FILE_RE, GIVEN_STORE, GIVEN_STORE_MARK, artifactsManifestOf, artifactsManifestVersionFor, givenDirOf } from "./artifacts-record.mjs";
import { artifactTypeOf } from "./artifacts.mjs";
import { DISK_CRITICAL_GB, DISK_CRITICAL_PERCENT, DISK_LOW_GB, DISK_LOW_PERCENT, diskMarks } from "./disk-marks.mjs";
import { readDiskSpace } from "./disk-space.mjs";
import { GIVEN_LOOSE_MS, GIVEN_PIECE_BYTES } from "./given.mjs";
import { cleanGivenText, givenFileSecret, givenSafeName, givenWriter } from "./given-text.mjs";
import { TODO_PHOTO_TYPES, readTodoPhoto } from "./todo-photo.mjs";

/** How often a machine looks for a file on its way to it, and how soon it looks again while one is. */
export const GIVEN_LOOK_MS = 1000;
export const GIVEN_LOOK_BUSY_MS = 50;
/** How long a file that a thing had is nobody's before it goes. A Valkey put back from a backup has a day to say otherwise. */
export const GIVEN_NOBODYS_MS = 24 * 60 * 60_000;
const LEFTOVER_MS = 2 * 60 * 60_000;
const MARK = "nobodys";
/** Stands beside a file that no thing has had yet. Such a file goes within the hour, and no backup can know it. */
const LOOSE = "loose";
const LOOSE_LOOK_MS = 5 * 60_000;
/** How often a machine looks whether its store is still there, for the row that says so. */
const STORE_LOOK_MS = 30_000;
const TEND_MS = 60 * 60_000;
/** How often a busy machine is asked again for one piece, and how long apart. */
const BUSY_TRIES = 40;
const BUSY_MS = 250;

const codeOf = (error) => (typeof error?.code === "string" && /^[A-Z0-9_]{1,32}$/.test(error.code) ? error.code : "error");
const digestOf = (bytes) => createHash("sha256").update(bytes).digest("hex");
const MARKS = Object.freeze({ low: DISK_LOW_PERCENT, lowGb: DISK_LOW_GB, critical: DISK_CRITICAL_PERCENT, criticalGb: DISK_CRITICAL_GB });

/** One file as its machine hands it over, held to the record's digest: `{ bytes }`, `{ gone: true }`, or `{ error }`. */
export async function readGivenFrom({ redis, file, open = openHostArtifactTransfer, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), timeoutMs }) {
	const transfer = await open({ redis, host: file.host, given: file.id, ...(timeoutMs === undefined ? {} : { timeoutMs }) });
	if (typeof transfer.chunk !== "function") return { error: transfer.error ?? "host-unavailable" };
	try {
		const parts = [];
		let offset = 0, busy = 0;
		for (;;) {
			const got = await transfer.chunk({ name: file.name, sha256: file.sha256, offset, operator: true, ...(timeoutMs === undefined ? {} : { timeoutMs }) });
			if (got.error === "host-busy" && (busy += 1) <= BUSY_TRIES) { await sleep(BUSY_MS); continue; }
			if (got.error !== undefined) return { error: got.error };
			if (got.missing || got.changed) return { gone: true };
			const end = offset + got.data.length;
			if (end > file.size || got.last !== (end === file.size) || (!got.last && got.data.length !== ARTIFACTS_CHUNK_BYTES)) return { gone: true };
			parts.push(got.data);
			offset = end;
			if (got.last) break;
		}
		const bytes = Buffer.concat(parts);
		return digestOf(bytes) === file.sha256 ? { bytes } : { gone: true };
	} finally { transfer.close(); }
}

/**
 * `given` `makeGiven` over this machine's Valkey, `storeDir` its files store or null where it keeps none, `host` its name.
 *   `look()`          takes what is on its way here: whether anything moved
 *   `read(file)`      a file's bytes from this disk or from the machine that has it: `{ bytes }`, `{ gone: true }` where that machine has it no
 *                     more or not as it was, `{ away: host }` where it does not answer
 *   `forRun({ item, stranger })`  what a run on `item` is given: `{ things, withheld }`, each file with its `bytes`, or none where it is gone;
 *                     `{ away: host }` while a machine with one of them does not answer, `{ error }` or `{ newer: true }` where the record cannot be
 *                     read. `stranger()` says whether the run is of a pull request from another repository: what its issue was given is not for it
 *   `noteRead({ item, run, things })`  that run reads them
 *   `ready()`         whether its own store is there: true, false, or null where Valkey did not say
 *   `word()`          "keeps", "away" where the store is not there now, or "reads", for the row it stands in
 *   `tidy()`, `sweep()`, `start()` -> `{ close }`, which calls `tend()` each hour, also on a machine that keeps no files
 * None of them throws.
 */
const STORE_RE = /^([a-f0-9]{32}) ([0-9]{1,12})$/;

export function makeGivenFiles({ redis, given, storeDir, host, now = Date.now, log = () => {}, fs = nodeFs, space = readDiskSpace, marks = MARKS, readFrom = readGivenFrom, tend = async () => {}, setTimeoutFn = setTimeout, clearTimeoutFn = clearTimeout }) {
	const on = typeof storeDir === "string" && storeDir !== "" && typeof host === "string";
	const root = on ? join(storeDir, GIVEN_STORE) : null;
	const comingDir = (id) => join(root, `.tmp-${id}`);
	const partOf = (id) => join(comingDir(id), "part");
	/** Which files without a task this process saw in Valkey: only of these is it known that no task had them. */
	const seen = new Set();
	let there = null, broken = false;
	const markPath = on ? join(root, GIVEN_STORE_MARK) : null;
	/** What a mark says, `{ id, n }`: which store, and how many files it kept. Null for none, or for what is no mark. */
	const storeOf = (said) => { const [, id, n] = STORE_RE.exec(said ?? "") ?? []; return id === undefined ? null : { id, n: Number(n) }; };
	const markOf = () => {
		try { return fs.lstatSync(markPath).isFile() ? storeOf(fs.readFileSync(markPath, "utf8").slice(0, 64)) : null; } catch (error) { if (error?.code === "ENOENT") return null; throw error; }
	};
	const writeMark = (store) => {
		fs.writeFileSync(`${markPath}.new`, `${store.id} ${store.n}`, { mode: 0o600 });
		fs.renameSync(`${markPath}.new`, markPath);
	};
	let mine = null;
	/**
	 * Whether this machine's own store is there. A MARK ALONE SHOWS NOTHING: a worker that started once before its disk was mounted left one on the empty place, and a
	 * folder that was copied to a new disk stays under it with the same one. So Valkey knows which store it is and how many files it kept, and a mark with another id or
	 * fewer files is not it. Then, and where either says nothing, the files decide: it is this machine's store only where every file that somebody has under this name
	 * stands here, and it gets a new id. Null where Valkey did not answer, which says nothing about the disk.
	 */
	const judged = async () => {
		const was = there;
		try {
			const mark = markOf(), known = await given.storeOf(host);
			if (known.error !== undefined) return null;
			const told = storeOf(known.store);
			let store = mark;
			if (mark === null || told === null || mark.id !== told.id || mark.n < told.n) {
				const got = await given.filesOf(host);
				if (got.error !== undefined) return null;
				const tasks = [...new Set(got.files.filter(({ id }) => entryOf(id) === null).map(({ of }) => of))];
				if (tasks.length > 0) {
					const named = tasks.filter((of) => of !== null);
					there = false;
					broken = false;
					if (was !== false) log("given_store_away", { tasks: named.slice(0, 10), more: Math.max(0, named.length - 10) });
					return false;
				}
				store = { id: randomBytes(16).toString("hex"), n: 0 };
				fs.mkdirSync(root, { recursive: true, mode: 0o700 });
			}
			// Valkey first: where another process judges the same folder at once, one of them says it and the other looks again.
			if (store !== mark || mark.n !== told.n) {
				const said = await given.setStore(host, `${store.id} ${store.n}`, known.store);
				if (said.set !== true) return null;
				if (store !== mark) writeMark(store);
			}
			mine = store;
			there = true;
			broken = false;
			return true;
		} catch (error) { there = false; broken = true; if (was !== false) log("given_unread", { code: codeOf(error) }); return false; }
	};
	let judging = null;
	const ready = async () => (!on ? false : (judging ??= judged().finally(() => { judging = null; })));
	/** Whether this disk may say that a file is gone: it is the one that file was put on. Under a name that a machine before had, its files are not this one's to call gone. */
	const ours = (store) => store === undefined || store === null || store === mine?.id;

	const remove = (name) => {
		const old = join(root, `.reap-${name.replace(/^\./, "")}-${randomBytes(6).toString("hex")}`);
		try { fs.renameSync(join(root, name), old); } catch (error) { if (error?.code === "ENOENT") return true; log("given_not_removed", { code: codeOf(error) }); return false; }
		try { fs.rmSync(old, { recursive: true, force: true }); } catch (error) { log("given_not_removed", { code: codeOf(error) }); }
		return true;
	};
	const refuse = async (file, why) => {
		remove(`.tmp-${file.id}`);
		log("given_not_kept", { why });
		await given.settle(file.id, host, { state: "refused", why });
	};
	/** Whether the disk takes `size` more and still starts a job. */
	const room = async (size) => {
		const { totalBytes, availableBytes } = await space(storeDir);
		const { hold, full } = diskMarks(Number(totalBytes), marks);
		return Number(availableBytes) - size >= Math.max(hold, full);
	};
	const write = (path, bytes, at) => {
		const fd = fs.openSync(path, at === 0 ? "w" : "r+", 0o600);
		try {
			let done = 0;
			while (done < bytes.length) done += fs.writeSync(fd, bytes, done, bytes.length - done, at + done);
			fs.fsyncSync(fd);
		} finally { fs.closeSync(fd); }
	};
	/** The whole file is here: what it is, cleaned, in its place, then said. */
	const finish = async (file) => {
		let bytes = fs.readFileSync(partOf(file.id));
		if (bytes.length !== file.size) return refuse(file, "interrupted");
		// A pasted text that is too long for a record: cleaned here as the console cleans a shorter one, and whose words it is stays with it.
		let more = {};
		if (file.paste !== null) {
			const words = bytes.toString("utf8");
			if (givenFileSecret(bytes) !== null) return refuse(file, "secret");
			const clean = cleanGivenText(words, { whole: file.paste === "whole" });
			bytes = Buffer.from(clean.text === "" ? words : clean.text);
			more = { writer: givenWriter(clean) ?? "", left: JSON.stringify(clean.left) };
		}
		let type = artifactTypeOf(bytes);
		let name = givenSafeName(file.shown);
		if (Object.hasOwn(TODO_PHOTO_TYPES, type)) {
			const read = readTodoPhoto(bytes);
			if (read.refused !== undefined) return refuse(file, "picture");
			({ bytes, type } = read.photo);
			// Its ending is what it is, so that pi opens it as a picture whatever it was called.
			name = `${name.replace(/\.[A-Za-z0-9]{1,10}$/, "").slice(0, 59) || "picture"}.${TODO_PHOTO_TYPES[type]}`;
		} else if (givenFileSecret(bytes, { text: type === "text/plain" }) !== null) return refuse(file, "secret");
		// A mail that was saved as a file says who wrote it.
		else if (file.paste === null && type === "text/plain") {
			const mail = cleanGivenText(bytes.subarray(0, 64 * 1024).toString("utf8"), { whole: true });
			if (mail.sender !== null) more = { writer: givenWriter(mail) };
		}
		const entry = { name, size: bytes.length, sha256: digestOf(bytes), type, scrubbed: false, request: true };
		const manifest = { v: artifactsManifestVersionFor([entry]), jobId: file.id, createdAt: new Date(Number(now())).toISOString(), keepUntil: null, files: [entry], dropped: {} };
		// Counted before it stands: a copy of this folder from before the file is then known by its mark. Where Valkey does not take the count, the next look goes on here.
		const was = mine;
		mine = { id: was.id, n: was.n + 1 };
		writeMark(mine);
		if ((await given.setStore(host, `${mine.id} ${mine.n}`, `${was.id} ${was.n}`)).set !== true) return;
		const dir = comingDir(file.id);
		fs.rmSync(partOf(file.id));
		fs.mkdirSync(join(dir, ARTIFACTS_FILES_DIR), { recursive: true, mode: 0o700 });
		write(join(dir, ARTIFACTS_FILES_DIR, name), bytes, 0);
		write(join(dir, ARTIFACTS_MANIFEST), Buffer.from(`${JSON.stringify(manifest)}\n`), 0);
		write(join(dir, LOOSE), Buffer.from(JSON.stringify(more)), 0);
		fs.renameSync(dir, join(storeDir, givenDirOf(file.id)));
		const said = await given.settle(file.id, host, { state: "kept", name, size: entry.size, sha256: entry.sha256, type, store: mine.id, ...more });
		if (said.settled === true) log("given_kept", { bytes: entry.size });
	};
	/** A file that stands whole while its record still says it is coming: the worker stopped between the two. */
	const stands = async (file) => {
		const entry = entryOf(file.id);
		if (entry === null) return false;
		let more = {};
		try { more = JSON.parse(fs.readFileSync(join(storeDir, givenDirOf(file.id), LOOSE), "utf8")); } catch {}
		await given.settle(file.id, host, { state: "kept", name: entry.name, size: entry.size, sha256: entry.sha256, type: entry.type, store: mine.id, ...(typeof more.writer === "string" && { writer: more.writer }), ...(typeof more.left === "string" && { left: more.left }) });
		return true;
	};
	const entryOf = (id) => {
		try {
			const manifest = artifactsManifestOf(fs.readFileSync(join(storeDir, givenDirOf(id), ARTIFACTS_MANIFEST), "utf8"));
			return manifest?.jobId === id && manifest.files.length === 1 ? manifest.files[0] : null;
		} catch { return null; }
	};
	/** Whether this disk can say what it has: its store is there and opens. One that is not mounted, or not ours to read, has lost nothing. */
	const answers = async (id, store) => {
		if (!await ready() || !ours(store)) return false;
		try { fs.readFileSync(join(storeDir, givenDirOf(id), ARTIFACTS_MANIFEST)); } catch (error) { if (error?.code !== "ENOENT") { log("given_unread", { code: codeOf(error) }); return false; } }
		return true;
	};
	/** What of one file is here by now. Whether anything moved. */
	const take = async (file) => {
		try {
			if (file.taken === 0) {
				if (file.sent === 0) return false;
				if (!await room(file.size)) { await refuse(file, "disk-full"); return true; }
				fs.mkdirSync(comingDir(file.id), { recursive: true, mode: 0o700 });
			} else if (await stands(file)) return true;
			else if (!fs.existsSync(partOf(file.id))) { await refuse(file, "interrupted"); return true; }
			let { taken } = file;
			while (taken < file.sent) {
				const { data, error } = await given.next(file.id, taken);
				if (error !== undefined) return false;
				if (data === null) { await refuse(file, "interrupted"); return true; }
				write(partOf(file.id), data, taken * GIVEN_PIECE_BYTES);
				if ((await given.took(file.id, taken, data.length)).took !== true) return false;
				taken += 1;
			}
			if (taken === file.pieces) await finish(file);
			return taken > file.taken || taken === file.pieces;
		} catch (error) {
			log("given_disk_failed", { code: codeOf(error) });
			await refuse(file, error?.code === "ENOSPC" ? "disk-full" : "disk");
			return true;
		}
	};
	const self = {
		on,
		async look() {
			if (!on) return false;
			let moved = false;
			try {
				const going = await given.going(host), coming = (await given.waiting(host)).files ?? [];
				if (!(going.ids?.length > 0) && coming.length === 0) return false;
				const here = await ready();
				// Valkey did not say: what is on its way waits for the next look.
				if (here === null) return false;
				if (!here) {
					for (const file of coming) await given.settle(file.id, host, { state: "refused", why: broken ? "disk" : "off" });
					return false;
				}
				if (going.ids?.length > 0) {
					const went = going.ids.filter((id) => remove(id) && remove(`.tmp-${id}`));
					await given.went(host, went);
					moved = went.length > 0;
				}
				for (const file of coming) moved = (await take(file)) || moved;
			} catch (error) { log("given_look_failed", { code: codeOf(error) }); }
			return moved;
		},
		async read(file) {
			// Looked for here whatever machine its record names: this one may have another name by now.
			const entry = on ? entryOf(file.id) : null;
			if (entry !== null) {
				try {
					const bytes = fs.readFileSync(join(storeDir, givenDirOf(file.id), ARTIFACTS_FILES_DIR, entry.name));
					return bytes.length === file.size && digestOf(bytes) === file.sha256 ? { bytes } : { gone: true };
				} catch (error) { log("given_unread", { code: codeOf(error) }); return error?.code === "ENOENT" ? { gone: true } : { away: host }; }
			}
			if (file.host === host) return on && await answers(file.id, file.store) ? { gone: true } : { away: host };
			try {
				const got = await readFrom({ redis, file });
				return got.error !== undefined ? { away: file.host } : got;
			} catch (error) { log("given_unread", { code: codeOf(error) }); return { away: file.host }; }
		},
		async forRun({ item, stranger = async () => false }) {
			const got = await given.listOf(item);
			if (got.error !== undefined) return { error: got.error };
			if (got.newer > 0) return { newer: true };
			if (got.things.length === 0) return { things: [], withheld: 0 };
			// Somebody who opens a pull request from their own copy must get nothing an operator gave, to its issue or to the pull request itself.
			if (await stranger()) return { things: [], withheld: got.things.length };
			const held = await given.hold(item);
			if (held.error !== undefined) return { error: held.error };
			const things = [];
			for (const thing of got.things) {
				const files = [];
				for (const file of thing.files) {
					const read = await self.read(file);
					if (read.away !== undefined) return { away: read.away };
					files.push({ ...file, bytes: read.bytes ?? null });
				}
				things.push({ ...thing, files });
			}
			return { things, withheld: 0 };
		},
		/** Says that `run` reads `things`, once its container is about to start and its prompt names them. */
		noteRead: ({ item, run, things }) => given.hold(item, { run, read: things.map((thing) => thing.id) }),
		/** Files that no thing had go within the hour; one that a thing has is marked no more. Nothing where Valkey does not answer. */
		async tidy() {
			const here = await ready();
			if (!here) return { removed: 0, ...(here === null && { unread: true }) };
			let names, removed = 0;
			try { names = fs.readdirSync(root); } catch { return { removed }; }
			const loose = names.filter((n) => GIVEN_FILE_RE.test(n) && fs.existsSync(join(root, n, LOOSE)));
			if (loose.length === 0) return { removed };
			const { known } = await given.known(loose);
			if (known === undefined) return { removed, unread: true };
			for (const id of loose) {
				const mark = join(root, id, LOOSE);
				try {
					if (known.get(id) === "given") { fs.rmSync(mark, { force: true }); seen.delete(id); }
					else if (known.has(id)) seen.add(id);
					// One this process never saw may have had a task that a broken Valkey forgot: the sweep gives it its day.
					else if (seen.has(id) && Number(now()) - fs.lstatSync(mark).mtimeMs >= GIVEN_LOOSE_MS && remove(id)) { removed += 1; seen.delete(id); }
				} catch (error) { log("given_not_removed", { code: codeOf(error) }); }
			}
			return { removed };
		},
		ready,
		/** The same for another machine that asks for file `id`: whether what is not here may be called gone. */
		async sayable(id) {
			if (await ready() !== true) return false;
			if (entryOf(id) !== null) return true;
			const { store, error } = await given.storeOfFile(id);
			return error === undefined && ours(store);
		},
		/** What the machine's row says of it: it keeps files, it would but its store is not there, or it only reads them. */
		word: () => (!on ? "reads" : there === false ? "away" : "keeps"),
		async sweep() {
			const here = await ready();
			if (!here) return { removed: 0, ...(here === null && { unread: true }) };
			let names, removed = 0;
			try { names = fs.readdirSync(root); } catch { return { removed }; }
			const age = (path) => { try { return Number(now()) - fs.lstatSync(path).mtimeMs; } catch { return 0; } };
			for (const name of names.filter((n) => n.startsWith(".reap-") && age(join(root, n)) > LEFTOVER_MS)) { try { fs.rmSync(join(root, name), { recursive: true, force: true }); removed += 1; } catch {} }
			const ids = names.map((n) => n.replace(/^\.tmp-/, "")).filter((n) => GIVEN_FILE_RE.test(n));
			const { known } = await given.known([...new Set(ids)]);
			if (known === undefined) return { removed, unread: true };
			for (const name of names) {
				const id = name.replace(/^\.tmp-/, "");
				if (!GIVEN_FILE_RE.test(id)) continue;
				const path = join(root, name), mark = join(path, MARK);
				if (known.has(id)) { try { fs.rmSync(mark, { force: true }); } catch {} continue; }
				if (name !== id) { if (age(path) > LEFTOVER_MS && remove(name)) removed += 1; continue; }
				if (!fs.existsSync(mark)) { try { fs.writeFileSync(mark, "", { mode: 0o600 }); const at = new Date(Number(now())); fs.utimesSync(mark, at, at); } catch {} continue; }
				if (age(mark) >= GIVEN_NOBODYS_MS && remove(name)) removed += 1;
			}
			if (removed > 0) log("given_swept", { removed });
			return { removed };
		},
		start() {
			let closed = false, timer = null, running = Promise.resolve(), swept = false, tidied = 0, tended = 0, stood = 0;
			const round = async () => {
				if (Date.now() - tended >= TEND_MS) { tended = Date.now(); await Promise.resolve().then(tend).catch(() => {}); }
				if (!on) { if (!closed) next(LOOSE_LOOK_MS); return; }
				if (Date.now() - stood >= STORE_LOOK_MS) { stood = Date.now(); await ready(); }
				const moved = await self.look();
				// Once as the worker starts; after that with its other stores, at PI_SWEEP_INTERVAL_HOURS.
				if (!moved && !swept) { swept = true; await self.sweep().catch(() => {}); }
				if (Date.now() - tidied >= LOOSE_LOOK_MS) { tidied = Date.now(); await self.tidy().catch(() => {}); }
				if (!closed) next(moved ? GIVEN_LOOK_BUSY_MS : GIVEN_LOOK_MS);
			};
			const next = (ms) => { timer = setTimeoutFn(() => { running = round().catch(() => { if (!closed) next(GIVEN_LOOK_MS); }); }, ms); timer?.unref?.(); };
			next(0);
			return { async close() { closed = true; clearTimeoutFn(timer); await running; } };
		},
	};
	return self;
}
