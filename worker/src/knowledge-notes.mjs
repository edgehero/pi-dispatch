/**
 * Notes a run proposes (issue #1317, `INT-KNOWLEDGE-NOTES`): what `/outbox/notes.json` may hold, what of it is kept, and where. The runner's
 * `note_propose` writes the file, and nothing in it is believed: the agent can write the folder itself.
 *
 * A NOTE REACHES NO JOB. It is kept for the project's operator to adopt, change or dismiss, under a key no job's file is made from,
 * and only a person's Confirm in the console makes it a standing answer.
 *
 *   knowledge:note:<project>:<id>   one note, 30 days
 *   knowledge:notes:<project>       the open ones' ids by the time they came (a sorted set), at most 100
 *   knowledge:seen:<project>        ids a person adopted or dismissed, 30 days: the next run that says the same is not asked about again
 *
 * The console reads and settles them through this module, so nothing here reaches git or a provider: taking a run's file in is
 * `knowledge-collect.mjs`.
 */
import { createHash } from "node:crypto";
import { isBlobId, isKnowledgeFolder, isKnowledgeRepo, isPathShape, isSourceRef, KNOWLEDGE_LIMITS, outOfSightIn } from "./knowledge.mjs";
import { NOTES_A_RUN } from "./knowledge-record.mjs";
import { isProjectId } from "./project-id.mjs";

export const NOTES_FILE = "notes.json";
export const NOTES_LIMITS = Object.freeze({ notes: NOTES_A_RUN, titleBytes: 160, textBytes: 2000, sources: KNOWLEDGE_LIMITS.sources, fileBytes: 64 * 1024, open: 100 });
export const NOTE_KEEP_MS = 30 * 86_400_000;

const NOTE_ID_RE = /^[0-9a-f]{24}$/;
const RUN_RE = /^[A-Za-z0-9._:-]{1,200}$/;
const object = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const only = (v, keys) => object(v) && Object.keys(v).every((k) => keys.includes(k));
const words = (v, bytes) => typeof v === "string" && v.trim() !== "" && v.isWellFormed() && Buffer.byteLength(v) <= bytes;

/**
 * The file's notes, or null for anything but its closed shape. `sources` are paths alone: whose they are is the job's, never the file's to say.
 * `about` lets a note name the repository or folder it is about: a resident's, which has no job to say it (resident-notes.mjs).
 * Whether a person could read a note whole is asked of each (`outOfSightIn`, knowledge-collect.mjs), so the run says that it was that.
 */
export function parseNotes(text, { about = false } = {}) {
	let doc;
	try { doc = JSON.parse(text); } catch { return null; }
	if (!only(doc, ["version", "notes"]) || doc.version !== 1 || !Array.isArray(doc.notes) || doc.notes.length > NOTES_LIMITS.notes) return null;
	for (const note of doc.notes) {
		if (!only(note, ["title", "text", "sources", ...(about ? ["about"] : [])]) || (note.about !== undefined && !words(note.about, KNOWLEDGE_LIMITS.folderBytes)) || !words(note.title, NOTES_LIMITS.titleBytes) || /[\r\n\t]/.test(note.title) || !words(note.text, NOTES_LIMITS.textBytes)) return null;
		if (note.sources !== undefined && (!Array.isArray(note.sources) || note.sources.length > NOTES_LIMITS.sources || !note.sources.every(isPathShape) || new Set(note.sources).size !== note.sources.length)) return null;
	}
	return doc.notes.map(({ title, text: body, sources = [], about: member }) => ({ title: title.trim(), text: body, sources, ...(member !== undefined && { about: member }) }));
}

const noteKey = (project, id) => `knowledge:note:${project}:${id}`;
export const openNotesKey = (project) => `knowledge:notes:${project}`;
export const seenNotesKey = (project) => `knowledge:seen:${project}`;

/** One kept note, or null for anything else. */
export function noteOf(text, project) {
	let n;
	try { n = JSON.parse(text); } catch { return null; }
	if (!only(n, ["v", "id", "project", "at", "runId", "repo", "folder", "title", "text", "sources"]) || n.v !== 1 || n.project !== project || !NOTE_ID_RE.test(n.id ?? "") || !Number.isSafeInteger(n.at) || !RUN_RE.test(n.runId ?? "")) return null;
	if ((n.repo === undefined) === (n.folder === undefined) || !(n.repo === undefined ? isKnowledgeFolder(n.folder) : isKnowledgeRepo(n.repo))) return null;
	if (!words(n.title, NOTES_LIMITS.titleBytes) || !words(n.text, NOTES_LIMITS.textBytes) || outOfSightIn(n) !== null || !Array.isArray(n.sources) || n.sources.length > NOTES_LIMITS.sources || !n.sources.every((s) => isSourceRef(s) && isBlobId(s.sha))) return null;
	return n;
}

/**
 * Keep a note where there is room for it: 1 kept, 2 one that is open or was seen, 0 full. A note that is as old as `NOTE_KEEP_MS` is
 * let go first, by its time in the set: its own key went by itself.
 */
const KEEP_SCRIPT = `redis.call("ZREMRANGEBYSCORE",KEYS[1],"-inf",ARGV[3]); redis.call("ZREMRANGEBYSCORE",KEYS[3],"-inf",ARGV[3]); if redis.call("ZSCORE",KEYS[1],ARGV[1]) or redis.call("ZSCORE",KEYS[3],ARGV[1]) then return 2 end; if redis.call("ZCARD",KEYS[1])>=tonumber(ARGV[5]) then return 0 end; redis.call("SET",KEYS[2],ARGV[2],"PX",ARGV[6]); redis.call("ZADD",KEYS[1],ARGV[4],ARGV[1]); redis.call("PEXPIRE",KEYS[1],ARGV[6]); return 1`;
const SETTLE_SCRIPT = `local was=redis.call("ZREM",KEYS[1],ARGV[1]); redis.call("DEL",KEYS[2]); if was==1 then redis.call("ZADD",KEYS[3],ARGV[2],ARGV[1]); redis.call("ZREMRANGEBYRANK",KEYS[3],0,-501); redis.call("PEXPIRE",KEYS[3],ARGV[3]) end; return was`;

export function makeKnowledgeNotes({ redis, now = Date.now }) {
	const keys = (project, id) => [openNotesKey(project), noteKey(project, id), seenNotesKey(project)];
	return {
		/** `kept`, `known` or `full`. */
		async keep(note) {
			const at = now();
			return ["full", "kept", "known"][Number(await redis.eval(KEEP_SCRIPT, 3, ...keys(note.project, note.id), note.id, JSON.stringify({ v: 1, ...note, at }), String(at - NOTE_KEEP_MS), String(at), String(NOTES_LIMITS.open), String(NOTE_KEEP_MS)))];
		},
		/**
		 * The project's open notes, the newest first, and how many are there in a form this release does not read: a later release's, or a
		 * broken one. Those count towards `NOTES_LIMITS.open` as well, so they are said and never dropped. Throws where Valkey does.
		 */
		async open(project) {
			if (!isProjectId(project)) return { notes: [], unreadable: 0 };
			const ids = await redis.zrevrangebyscore(openNotesKey(project), "+inf", `(${now() - NOTE_KEEP_MS}`, "LIMIT", 0, NOTES_LIMITS.open);
			if (ids.length === 0) return { notes: [], unreadable: 0 };
			// A note whose own key went is over, not unread.
			const texts = (await redis.mget(...ids.map((id) => noteKey(project, id)))).filter((text) => typeof text === "string");
			const notes = texts.map((text) => noteOf(text, project)).filter(Boolean);
			return { notes, unreadable: texts.length - notes.length };
		},
		async one(project, id) {
			if (!isProjectId(project) || !NOTE_ID_RE.test(id ?? "")) return null;
			const text = await redis.get(noteKey(project, id));
			return typeof text === "string" ? noteOf(text, project) : null;
		},
		/** A person adopted or dismissed it: gone, and not proposed again for a while. Whether it was open. */
		settle: async (project, id) => Number(await redis.eval(SETTLE_SCRIPT, 3, ...keys(project, id), id, String(now()), String(NOTE_KEEP_MS))) === 1,
	};
}

/** Where a resident's note came from, in the place of a run's id: no run's has this start, which `noteFrom` reads back. */
export const residentOrigin = (name) => `resident:${name}`;
/** `run <id>` or `resident <name>`, as a person is told who proposed a note. */
export const noteFrom = (runId) => (runId.startsWith("resident:") ? `resident ${runId.slice(9)}` : `run ${runId}`);

/** The same words about the same files are one note, whichever run says them. */
export const noteIdOf = ({ project, repo, folder, title, text, sources }) => createHash("sha256").update(JSON.stringify([project, (repo ?? folder).toLowerCase(), title, text, sources.map((s) => s.path)])).digest("hex").slice(0, 24);
