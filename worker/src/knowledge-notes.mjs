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
 * A SOURCE is a path of the job's own repository or folder, and the worker says which file that was: a list of the commit's plain
 * files read BEFORE the container started (`commitFiles`), since the job can write its workspace's git folder.
 */
import { createHash } from "node:crypto";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { isBlobId, isKnowledgeFolder, isKnowledgeRepo, isSourcePath, isSourceRef, KNOWLEDGE_LIMITS } from "./knowledge.mjs";
import { plainFilesOf } from "./knowledge-git.mjs";
import { askFolder } from "./folder-git.mjs";
import { NOTES_A_RUN } from "./knowledge-record.mjs";
import { readOutboxFile } from "./outbox-plan.mjs";
import { isProjectId } from "./project-id.mjs";

export const NOTES_FILE = "notes.json";
export const NOTES_LIMITS = Object.freeze({ notes: NOTES_A_RUN, titleBytes: 160, textBytes: 2000, sources: KNOWLEDGE_LIMITS.sources, fileBytes: 64 * 1024, open: 100 });
export const NOTE_KEEP_MS = 30 * 86_400_000;

const NOTE_ID_RE = /^[0-9a-f]{24}$/;
const RUN_RE = /^[A-Za-z0-9._:-]{1,200}$/;
const object = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const only = (v, keys) => object(v) && Object.keys(v).every((k) => keys.includes(k));
/** Plain text: no control but a line break and a tab, and nothing that hides or turns what a person reads before they agree to it. */
const HIDDEN_RE = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u061c\u200b\u200e\u200f\u2028-\u202e\u2060-\u2069\ufeff]/u;
const plain = (v, bytes) => typeof v === "string" && v.trim() !== "" && v.isWellFormed() && Buffer.byteLength(v) <= bytes && !HIDDEN_RE.test(v);

/** The file's notes, or null for anything but its closed shape. `sources` are paths alone: whose they are is the job's, never the file's to say. */
export function parseNotes(text) {
	let doc;
	try { doc = JSON.parse(text); } catch { return null; }
	if (!only(doc, ["version", "notes"]) || doc.version !== 1 || !Array.isArray(doc.notes) || doc.notes.length > NOTES_LIMITS.notes) return null;
	for (const note of doc.notes) {
		if (!only(note, ["title", "text", "sources"]) || !plain(note.title, NOTES_LIMITS.titleBytes) || /[\n\t]/.test(note.title) || !plain(note.text, NOTES_LIMITS.textBytes)) return null;
		if (note.sources !== undefined && (!Array.isArray(note.sources) || note.sources.length > NOTES_LIMITS.sources || !note.sources.every(isSourcePath) || new Set(note.sources).size !== note.sources.length)) return null;
	}
	return doc.notes.map(({ title, text: body, sources = [] }) => ({ title: title.trim(), text: body, sources }));
}

/** The plain files of a commit, path to blob id, or null where git does not say. */
export const commitFiles = (dir, sha, { ask = askFolder } = {}) => (isBlobId(sha) ? ask(dir, ["ls-tree", "-r", "-z", sha], { maxBuffer: 64 * 1024 * 1024 }).then(plainFilesOf, () => null) : Promise.resolve(null));

/** Text held to its bytes again: what stands for a credential may be longer than the credential was. */
function within(text, bytes) {
	if (Buffer.byteLength(text) <= bytes) return text;
	let out = "";
	let used = 0;
	for (const character of text) {
		used += Buffer.byteLength(character);
		if (used > bytes) break;
		out += character;
	}
	return out;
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
	if (!plain(n.title, NOTES_LIMITS.titleBytes) || !plain(n.text, NOTES_LIMITS.textBytes) || !Array.isArray(n.sources) || n.sources.length > NOTES_LIMITS.sources || !n.sources.every((s) => isSourceRef(s) && isBlobId(s.sha))) return null;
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
		/** The project's open notes, the newest first. Throws where Valkey does. */
		async open(project) {
			if (!isProjectId(project)) return [];
			const ids = await redis.zrevrangebyscore(openNotesKey(project), "+inf", `(${now() - NOTE_KEEP_MS}`, "LIMIT", 0, NOTES_LIMITS.open);
			if (ids.length === 0) return [];
			const texts = await redis.mget(...ids.map((id) => noteKey(project, id)));
			return texts.map((text) => (typeof text === "string" ? noteOf(text, project) : null)).filter(Boolean);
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

/** The same words about the same files are one note, whichever run says them. */
export const noteIdOf = ({ project, repo, folder, title, text, sources }) => createHash("sha256").update(JSON.stringify([project, (repo ?? folder).toLowerCase(), title, text, sources.map((s) => s.path)])).digest("hex").slice(0, 24);

/**
 * What a completed run proposed, kept: `{ proposed, kept, why? }` for its record. Never throws, and never changes how the run ended.
 * `files` is the job's commit as `commitFiles` listed it before the container, `redact` the run's own credential redactor.
 */
export async function collectNotes({ outboxDir, project, member, runId, files, redact, store, fs = nodeFs, log = () => {} }) {
	const none = (why, proposed = 0) => ({ proposed, kept: 0, why });
	try {
		const path = join(outboxDir, NOTES_FILE);
		// Not `existsSync`, which follows a link that leads nowhere and says there is no file.
		try { fs.lstatSync(path); } catch (error) { if (error?.code === "ENOENT") return { proposed: 0, kept: 0 }; throw error; }
		let text;
		try { text = readOutboxFile(fs, path, NOTES_LIMITS.fileBytes); } catch (error) { return none(error?.reason === "plan-oversize" ? "too-large" : "not-a-file"); }
		const notes = parseNotes(text);
		if (notes === null) return none("invalid");
		if (typeof redact !== "function") return none("unchecked", notes.length);
		let kept = 0;
		let why = null;
		for (const raw of notes) {
			if (raw.sources.length > 0 && files === null) { why ??= "no-commit"; continue; }
			if (raw.sources.some((source) => !files.has(source))) { why ??= "no-source"; continue; }
			const said = { project, runId, ...member, title: within(redact(raw.title), NOTES_LIMITS.titleBytes).trim(), text: within(redact(raw.text), NOTES_LIMITS.textBytes), sources: raw.sources.map((source) => ({ ...member, path: source, sha: files.get(source) })) };
			const note = { id: noteIdOf(said), ...said };
			// Through its own reader first: a note the reader refuses would count as kept, take one of the project's places and be shown to nobody.
			if (noteOf(JSON.stringify({ v: 1, ...note, at: 0 }), project) === null) { why ??= "invalid"; continue; }
			const got = await store.keep(note);
			if (got === "kept") kept += 1;
			else why ??= got;
		}
		return { proposed: notes.length, kept, ...(why !== null && { why }) };
	} catch (error) {
		log("knowledge_notes_unkept", { code: typeof error?.code === "string" ? error.code : "error" });
		return none("store-unread");
	}
}
