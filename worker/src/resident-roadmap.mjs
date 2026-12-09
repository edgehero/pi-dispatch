/**
 * A resident's roadmap edits (issue #1254, `INT-RESIDENT-RUNTIME-CONTRACT` "Its roadmap"; the owner's decisions of 7 and
 * 8 Dec: residents manage their project's board, Now included: moves, drops and restores, pins, and drive's switch). A resident whose entry names a project (`project`) and
 * keeps pages (`pages`) asks through a reserved file of its own `/pages` folder, `roadmap.json`, and reads where the
 * roadmap stands and what became of its ask in its read-only `/inbox`, as `roadmap.json`. Its own code writes the file,
 * or its agent does with the tools it has; there is no console login behind it.
 *
 * THE FILE: `{ "version": 1, "moves": [op] }`, at most `ROADMAP_EDIT_MOVES_MAX` operations and
 * `RESIDENT_ROADMAP_MAX_BYTES` in all, each op a move `{ "item", "lane", "position"?, "why"?, "list"? }` (lane now, next,
 * later or notPlanned, `why` a drop's one-line reason), a pin `{ "item", "pin": true | false, "list"? }` or drive's switch
 * `{ "drive": "on" | "off" }`, each item an open item's full reference as the roadmap spells it. `list`, a central list's
 * id (roadmap-lists.mjs), makes a move or a pin that list's: a list that names the resident's project and lets its
 * projects' residents edit it (`no-project-edits` for one whose declaration says `projectEdits: false`), judged against
 * the list's own roadmap (roadmap-edit.mjs `makeRoadmapListEdits`). A worker of an earlier release refuses the whole file. The worker reads it on each pages pass (within a minute), behind the lease, and applies it through the
 * one applier jobs use (roadmap-edit.mjs, its writer `{ kind: "resident", name }`) each time its content changes: the
 * same file read again asks nothing, on this worker or another after a restart or a lease move (the last settled ask's
 * digest is kept in Valkey, `resident:roadmap:<name>`). Removing the file forgets it; an ask the hour's bound or the
 * mode turned away (`limited`, `advise`, `off`) is asked again on the next pass.
 *
 * THE ANSWER: `{ "version": 1, "at", "project", "lanes": { now, next, later }, "pins", "nowLimit", "movesPerUpdate",
 * "lists"?, "outcome"?, "results"? }`, `lists` where each central list of the project stands, `outcome` and `results` the
 * last ask's (roadmap-edit.mjs's closed words, a list's results naming it), or `{ "version": 1,
 * "at", "refused": <why> }` for a file that is not one. Written whole by a rename, and only when it says something new.
 * Never throws: a pass that fails is logged with a closed code.
 */
import { createHash, randomBytes } from "node:crypto";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { ROADMAP_EDIT_MOVES_MAX, editMovesOf } from "./roadmap-edit.mjs";

/** The reserved name in `/pages` (never kept as a page) and in `/inbox` (never an answer's file name). */
export const RESIDENT_ROADMAP_FILE = "roadmap.json";
export const RESIDENT_ROADMAP_MAX_BYTES = 4096;
export const RESIDENT_ROADMAP_VERSION = 1;
/** What the inbox says of a file that is not one. */
export const RESIDENT_ROADMAP_REFUSED = `roadmap.json must be {"version": 1, "moves": [up to ${ROADMAP_EDIT_MOVES_MAX} of {"item", "lane", "position"?, "why"?, "list"?}, {"item", "pin", "list"?} or {"drive"}]} of at most ${RESIDENT_ROADMAP_MAX_BYTES} bytes; nothing was changed`;

const codeOf = (error) => (typeof error?.code === "string" && /^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(error.code) ? error.code : "error");

/**
 * What `roadmap.json` in `dir` asks: `{ absent }`, `{ moves, digest }`, `{ refused }`, `{ changing }` (written while read:
 * the next pass reads it) or `{ unreadable }`. Opened without following a link, held to the checked file.
 */
export function readResidentRoadmapFile(dir, { fs = nodeFs } = {}) {
	const path = join(dir, RESIDENT_ROADMAP_FILE);
	let st;
	try {
		st = fs.lstatSync(path);
	} catch (error) {
		return error?.code === "ENOENT" ? { absent: true } : { unreadable: codeOf(error) };
	}
	if (!st.isFile() || st.isSymbolicLink() || st.size > RESIDENT_ROADMAP_MAX_BYTES) return { refused: RESIDENT_ROADMAP_REFUSED };
	let fd = null;
	let text;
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
		if (read !== bytes.length) return { changing: true };
		text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
	} catch (error) {
		return error instanceof TypeError ? { refused: RESIDENT_ROADMAP_REFUSED } : { unreadable: codeOf(error) };
	} finally {
		if (fd !== null) try { fs.closeSync(fd); } catch { /* closed */ }
	}
	let raw;
	try { raw = JSON.parse(text); } catch { return { refused: RESIDENT_ROADMAP_REFUSED }; }
	if (raw === null || typeof raw !== "object" || Array.isArray(raw) || Object.keys(raw).sort().join(",") !== "moves,version" || raw.version !== RESIDENT_ROADMAP_VERSION) return { refused: RESIDENT_ROADMAP_REFUSED };
	const asked = editMovesOf(raw.moves);
	if (asked.refused) return { refused: `${RESIDENT_ROADMAP_REFUSED} (${asked.refused})` };
	return { moves: asked.moves, digest: createHash("sha256").update(JSON.stringify(asked.moves)).digest("hex") };
}

/** Write `body` to `<dir>/roadmap.json` whole, by a rename of a temporary name the resident's reader skips (a leading dot). */
function writeAnswer(dir, body, fs) {
	const temp = join(dir, `.${RESIDENT_ROADMAP_FILE}.${randomBytes(6).toString("hex")}`);
	fs.writeFileSync(temp, `${JSON.stringify(body)}\n`, { mode: 0o644, flag: "wx" });
	fs.renameSync(temp, join(dir, RESIDENT_ROADMAP_FILE));
}

/** Where a resident's last settled ask is kept, so a restart or another lease holder never applies it again. */
export const residentRoadmapKey = (name) => `resident:roadmap:${name}`;
/** The outcomes an ask settles with; any other (`limited`, `advise`, `off`, a fault) is asked again on the next pass. */
export const RESIDENT_ROADMAP_SETTLED = Object.freeze(["applied", "unchanged", "refused"]);

/**
 * The sync the supervisor asks on each pages pass, for an entry with a project: `sync({ name, project, file, inbox, held })`,
 * `file` the reader's answer. `applyRoadmapEdit` roadmap-edit.mjs's applier (`makeEditsWithLists`, a list's moves
 * among them), `readLanes(project)` where the roadmap stands (`roadmapLanesOf`, with its lists; null where neither takes edits), `redis` where the last settled ask is kept (`get`, `set`,
 * `del`). An ask is applied once per content: the digest of the last settled one is kept in Valkey, read when this worker
 * has not read it yet, and removed when the file goes, so the same content written again later asks again. Answers what
 * it did. Never throws.
 */
export function makeResidentRoadmapSync({ applyRoadmapEdit, readLanes = async () => null, redis, now = () => Date.now(), fs = nodeFs, log = () => {} } = {}) {
	const settled = new Map(); // name -> { project, digest, outcome, results } | null (read: none kept)
	const said = new Map();
	const parse = (text) => {
		try {
			const v = JSON.parse(text);
			return v && typeof v === "object" && typeof v.digest === "string" ? v : null;
		} catch {
			return null;
		}
	};
	const settledOf = async (name) => {
		if (!settled.has(name)) settled.set(name, typeof redis?.get === "function" ? parse(await redis.get(residentRoadmapKey(name))) : null);
		return settled.get(name);
	};
	return {
		async sync({ name, project, file, inbox = null, held = () => true }) {
			try {
				if (typeof project !== "string" || !file || file.changing || file.unreadable) {
					if (file?.unreadable) log("resident_roadmap_unread", { name, code: file.unreadable });
					return { skipped: true };
				}
				const answer = (body) => {
					if (inbox === null || !held()) return;
					const key = JSON.stringify(body);
					if (said.get(name) === key) return;
					try {
						writeAnswer(inbox, { ...body, at: new Date(now()).toISOString() }, fs);
						said.set(name, key);
					} catch (error) {
						log("resident_roadmap_unanswered", { name, code: codeOf(error) });
					}
				};
				if (file.refused) {
					answer({ version: RESIDENT_ROADMAP_VERSION, refused: file.refused });
					return { refused: file.refused };
				}
				let last = await settledOf(name);
				if (file.absent) {
					// The file went: what it asked is forgotten, so the same ask written again is a new one.
					if (last !== null && held()) {
						await redis?.del?.(residentRoadmapKey(name));
						settled.set(name, null);
					}
					last = null;
				} else {
					if (last !== null && last.project !== project) last = null;
					if (last?.digest !== file.digest) {
						if (!held()) return { skipped: true };
						const edit = await applyRoadmapEdit({ project, moves: file.moves, writer: { kind: "resident", name } });
						last = { project, digest: file.digest, outcome: edit?.outcome ?? "unreadable", results: Array.isArray(edit?.results) ? edit.results : [] };
						if (RESIDENT_ROADMAP_SETTLED.includes(last.outcome) && held()) {
							await redis?.set?.(residentRoadmapKey(name), JSON.stringify(last));
							settled.set(name, last);
						}
					}
				}
				const lanes = await Promise.resolve(readLanes(project)).catch(() => null);
				const { version: _v, own: _o, project: _p, ...where } = lanes ?? {};
				answer({ version: RESIDENT_ROADMAP_VERSION, project, ...(lanes ? where : { lanes: null }), ...(last ? { outcome: last.outcome, results: last.results } : {}) });
				return { outcome: last?.outcome ?? null };
			} catch (error) {
				log("resident_roadmap_failed", { name, code: codeOf(error) });
				return { failed: codeOf(error) };
			}
		},
		forget(name) {
			settled.delete(name);
			said.delete(name);
		},
	};
}
