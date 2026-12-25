/**
 * What a run proposed, taken in (issue #1317, `INT-KNOWLEDGE-NOTES`): `/outbox/notes.json` of a completed run, judged from nothing and kept as
 * notes for a person (`knowledge-notes.mjs`).
 *
 * A SOURCE is a path of the job's own repository or folder, and the worker says which file that was: a list of the commit's plain
 * files read BEFORE the container started (`commitFiles`, commit-files.mjs), since the job can write its workspace's git folder.
 */
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { outOfSightWord } from "./knowledge.mjs";
import { NOTES_FILE, NOTES_LIMITS, noteIdOf, noteOf, parseNotes } from "./knowledge-notes.mjs";
import { readOutboxFile } from "./outbox-plan.mjs";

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

/**
 * One proposed note judged, whoever proposed it: `{ note }`, ready to keep, or `{ why }`. `member` is `{ repo }` or `{ folder }`, whose plain files are `files`
 * (path to blob id, null where nobody could list them), and `redact` the redactor of the credentials its writer held.
 */
export function judgeNote(raw, { project, runId, member, files, redact }) {
	// Before the redactor: it looks for a credential whole, and one hidden character inside it is what would carry it past.
	const unseen = outOfSightWord({ title: raw.title, text: raw.text, sources: raw.sources, ...member });
	if (unseen !== null) return { why: unseen };
	if (raw.sources.length > 0 && files === null) return { why: "no-commit" };
	if (raw.sources.some((source) => !files.has(source))) return { why: "no-source" };
	const said = { project, runId, ...member, title: within(redact(raw.title), NOTES_LIMITS.titleBytes).trim(), text: within(redact(raw.text), NOTES_LIMITS.textBytes), sources: raw.sources.map((source) => ({ ...member, path: source, sha: files.get(source) })) };
	const note = { id: noteIdOf(said), ...said };
	// Through its own reader first: a note the reader refuses would count as kept, take one of the project's places and be shown to nobody.
	return noteOf(JSON.stringify({ v: 1, ...note, at: 0 }), project) === null ? { why: "invalid" } : { note };
}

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
			const judged = judgeNote(raw, { project, runId, member, files, redact });
			const got = judged.why ?? await store.keep(judged.note);
			if (got === "kept") kept += 1;
			else why ??= got;
		}
		return { proposed: notes.length, kept, ...(why !== null && { why }) };
	} catch (error) {
		log("knowledge_notes_unkept", { code: typeof error?.code === "string" ? error.code : "error" });
		return none("store-unread");
	}
}
