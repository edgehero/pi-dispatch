/**
 * A resident's pins (issue #1192, `INT-RESIDENT-RUNTIME-CONTRACT` "Its pins"): the pages of its own it asks Overview to
 * show, by name, in a reserved file of its `/pages` folder, `pins.json`, which its `pin_page` and `unpin_page` tools
 * write (image/runner/src/resident-pins.mjs) and its own code may write too. The worker reads it on each pages pass
 * (the minute's, and the last at a segment's end), behind the lease, and makes the resident's own pins in
 * `artifact:pins` say what it lists (`artifact-pins.mjs`): a listed page it keeps and that is not pinned is added (the
 * shared limit of 8 and a person's 7-day hold decide), a pin of its own it no longer lists is removed. A pin a person
 * or an agent made is never touched. Then the worker writes what happened into the resident's read-only `/inbox` as
 * `pins.json`, so the tool that asked can say it.
 *
 * THE FILE: `{ "version": 1, "pins": [<page name>, ...] }`, at most 8 names, each a kept file's name, distinct, at most
 * 2 KiB in all; anything else changes nothing and the inbox says so. A resident without the file asks for none, and its
 * own pins are removed. A resident's account is no console login: it pins through its worker, and only its own pages.
 *
 * THE ANSWER: `{ "version": 1, "at": <ISO>, "limit": 8, "pins": [{ "name", "state", "until"? }] }`, `state` one of
 * `pinned`, `full` (Overview holds 8 already), `held` (a person unpinned it; `until` says till when), `not-a-page`
 * (its folder keeps no such page), or `{ "version": 1, "at", "refused": <why> }` for a file that is not one. Written
 * whole by a rename, and only when it says something new. Never throws: a pass that fails is logged with a closed code.
 */
import { randomBytes } from "node:crypto";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { ARTIFACT_PIN_HOLD_MS, ARTIFACT_PINS_MAX, addArtifactPin, artifactPinHoldField, artifactPinId, readArtifactPinHolds, readArtifactPins, removeArtifactPin } from "./artifact-pins.mjs";
import { ARTIFACT_NAME_RE } from "./artifacts-record.mjs";

/** The reserved name in `/pages` (never kept as a page) and in `/inbox` (never an answer's file name). */
export const RESIDENT_PINS_FILE = "pins.json";
export const RESIDENT_PINS_MAX_BYTES = 2048;
export const RESIDENT_PINS_VERSION = 1;
export const RESIDENT_PIN_STATES = Object.freeze(["pinned", "full", "held", "not-a-page"]);
/** What the inbox says of a file that is not one. */
export const RESIDENT_PINS_REFUSED = `pins.json must be {"version": 1, "pins": [up to ${ARTIFACT_PINS_MAX} distinct page names]} of at most ${RESIDENT_PINS_MAX_BYTES} bytes; nothing was changed`;

const codeOf = (error) => (typeof error?.code === "string" && /^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(error.code) ? error.code : "error");

/**
 * One reserved file at the top of a resident's `/pages` (`file` in `dir`), read as the worker reads every file a resident
 * writes while it runs: `lstat`ed, never through a link, opened `O_NOFOLLOW`, the open file held to the checked one
 * (a regular file, the same inode and size) and still the same size and time after the read. Shared by the pins file,
 * and since issue #1266 by the outbox (resident-message-flow.mjs), so the two are read by one rule.
 *
 * Answers `{ absent }`, `{ refused: "link" | "not-a-file" | "too-big" | "not-utf8" }` (a file that is not one, past
 * `maxBytes` unread), `{ changing }` (written while read: the next pass reads it), `{ unreadable: code }`, or `{ text,
 * source }`, `source` the file's `{ ino, size, mtimeMs }`, by which a caller tells a file it read already.
 */
export function readResidentReservedFile(dir, file, { maxBytes, fs = nodeFs } = {}) {
	const path = join(dir, file);
	let st;
	try {
		st = fs.lstatSync(path);
	} catch (error) {
		return error?.code === "ENOENT" ? { absent: true } : { unreadable: codeOf(error) };
	}
	if (st.isSymbolicLink()) return { refused: "link" };
	if (!st.isFile()) return { refused: "not-a-file" };
	if (st.size > maxBytes) return { refused: "too-big" };
	let fd = null;
	try {
		fd = fs.openSync(path, nodeFs.constants.O_RDONLY | nodeFs.constants.O_NOFOLLOW | (nodeFs.constants.O_NONBLOCK ?? 0));
		const open = fs.fstatSync(fd);
		if (!open.isFile() || open.ino !== st.ino || open.size !== st.size) return { changing: true };
		const bytes = Buffer.alloc(open.size);
		let read = 0;
		while (read < bytes.length) {
			const n = fs.readSync(fd, bytes, read, bytes.length - read, read);
			if (n === 0) break;
			read += n;
		}
		const after = fs.fstatSync(fd);
		if (read !== bytes.length || after.size !== st.size || after.mtimeMs !== st.mtimeMs) return { changing: true };
		let text;
		try {
			text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
		} catch {
			return { refused: "not-utf8" };
		}
		return { text, source: { ino: st.ino, size: st.size, mtimeMs: st.mtimeMs } };
	} catch (error) {
		// A link swapped in after the check fails the open with ELOOP: a file that is not one, never a fault of the host.
		return error?.code === "ELOOP" ? { refused: "link" } : { unreadable: codeOf(error) };
	} finally {
		if (fd !== null) try { fs.closeSync(fd); } catch { /* closed */ }
	}
}

/**
 * The names `pins.json` in `dir` lists: `{ absent }`, `{ wanted }`, `{ refused }` (not one), `{ changing }` (written while
 * read: the next pass reads it) or `{ unreadable }`. Read by `readResidentReservedFile`'s rule.
 */
export function readResidentPinsFile(dir, { fs = nodeFs } = {}) {
	const got = readResidentReservedFile(dir, RESIDENT_PINS_FILE, { maxBytes: RESIDENT_PINS_MAX_BYTES, fs });
	if (got.absent || got.changing || got.unreadable) return got;
	if (got.refused) return { refused: RESIDENT_PINS_REFUSED };
	let raw;
	try { raw = JSON.parse(got.text); } catch { return { refused: RESIDENT_PINS_REFUSED }; }
	if (raw === null || typeof raw !== "object" || Array.isArray(raw) || Object.keys(raw).sort().join(",") !== "pins,version" || raw.version !== RESIDENT_PINS_VERSION || !Array.isArray(raw.pins)) return { refused: RESIDENT_PINS_REFUSED };
	const names = raw.pins;
	if (names.length > ARTIFACT_PINS_MAX || names.some((n) => typeof n !== "string" || !ARTIFACT_NAME_RE.test(n) || n === RESIDENT_PINS_FILE || n === "page.json") || new Set(names).size !== names.length) return { refused: RESIDENT_PINS_REFUSED };
	return { wanted: names };
}

/** Write `body` to `<dir>/pins.json` whole, by a rename of a temporary name the resident's reader skips (a leading dot). */
function writeAnswer(dir, body, fs) {
	const temp = join(dir, `.pins.json.${randomBytes(6).toString("hex")}`);
	fs.writeFileSync(temp, `${JSON.stringify(body)}\n`, { mode: 0o644, flag: "wx" });
	fs.renameSync(temp, join(dir, RESIDENT_PINS_FILE));
}

/**
 * The sync the supervisor asks on each pages pass: `sync({ name, host, file, kept, inbox, held })`, `file` the reader's
 * answer, `kept` the page names its store holds now with their kinds (`[{ name, type }]`), `inbox` the resident's inbox
 * folder on this host, `held()` whether this worker still holds its lease (asked before each write). Answers what it
 * did (`{ states }`, `{ refused }`, `{ skipped }`, `{ failed: <code> }`). Never throws.
 */
export function makeResidentPinsSync({ redis, now = () => Date.now(), fs = nodeFs, log = () => {}, timeoutMs = 3_000 } = {}) {
	const said = new Map();
	return {
		async sync({ name, host, file, kept = [], inbox = null, held = () => true }) {
			try {
				if (!file || file.changing || file.unreadable) {
					if (file?.unreadable) log("resident_pins_unread", { name, code: file.unreadable });
					return { skipped: true };
				}
				const answer = (body) => {
					if (inbox === null || !held()) return;
					const key = JSON.stringify({ ...body, at: undefined });
					if (said.get(name) === key) return;
					try {
						writeAnswer(inbox, { ...body, at: new Date(now()).toISOString() }, fs);
						said.set(name, key);
					} catch (error) {
						log("resident_pins_unanswered", { name, code: codeOf(error) });
					}
				};
				if (file.refused) {
					answer({ version: RESIDENT_PINS_VERSION, refused: file.refused });
					return { refused: file.refused };
				}
				const wanted = file.absent ? [] : file.wanted;
				const read = await readArtifactPins(redis, { timeoutMs });
				if (read.unread) {
					log("resident_pins_unread", { name, code: read.unread });
					return { failed: read.unread };
				}
				const types = new Map(kept.map((f) => [f.name, f.type]));
				const wantedIds = new Set(wanted.filter((n) => types.has(n)).map((n) => artifactPinId({ kind: "resident", host, subject: name, name: n })));
				// Its own pins it no longer lists, or of a page on another host it no longer runs on, first: room for the rest.
				for (const pin of read.pins) {
					if (pin.kind !== "resident" || pin.subject !== name || pin.by.role !== "resident" || wantedIds.has(pin.id)) continue;
					if (!held()) return { skipped: true };
					await removeArtifactPin(redis, pin.id, { nowMs: now(), timeoutMs });
				}
				if (file.absent && wanted.length === 0) return { states: [] };
				const pinned = new Set(read.pins.map((p) => p.id));
				const holds = await readArtifactPinHolds(redis, { nowMs: now(), timeoutMs });
				const states = [];
				for (const page of wanted) {
					if (!types.has(page)) { states.push({ name: page, state: "not-a-page" }); continue; }
					const pin = { kind: "resident", host, subject: name, name: page, type: types.get(page), by: { role: "resident", who: name }, at: now() };
					const id = artifactPinId(pin);
					if (pinned.has(id)) { states.push({ name: page, state: "pinned" }); continue; }
					if (!held()) return { skipped: true };
					const got = await addArtifactPin(redis, pin, { nowMs: now(), timeoutMs });
					if (got === "added" || got === "exists") states.push({ name: page, state: "pinned" });
					else if (got === "held") {
						const until = holds?.get(artifactPinHoldField(pin)) ?? now() + ARTIFACT_PIN_HOLD_MS;
						states.push({ name: page, state: "held", until: new Date(until).toISOString() });
					} else states.push({ name: page, state: "full" });
				}
				answer({ version: RESIDENT_PINS_VERSION, limit: ARTIFACT_PINS_MAX, pins: states });
				return { states };
			} catch (error) {
				log("resident_pins_failed", { name, code: codeOf(error) });
				return { failed: codeOf(error) };
			}
		},
		forget(name) {
			said.delete(name);
		},
	};
}
