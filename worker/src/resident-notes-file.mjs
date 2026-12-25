/**
 * `notes.json` in a resident's `/pages` (issue #1317), read and judged by its shape alone. A leaf of its own, because the console reaches the
 * pages reader (resident-pages.mjs), which holds the name back from the kept pages, and must reach no read of a repository by it.
 */
import { createHash } from "node:crypto";
import * as nodeFs from "node:fs";
import { NOTES_LIMITS, parseNotes } from "./knowledge-notes.mjs";
import { readResidentReservedFile } from "./resident-pins.mjs";

/** The reserved name in `/pages` (never kept as a page) and in `/inbox` (never an answer's file name). */
export const RESIDENT_NOTES_FILE = "notes.json";
/** What the inbox says of a file that is not one. */
export const RESIDENT_NOTES_REFUSED = `notes.json must be {"version": 1, "notes": [up to ${NOTES_LIMITS.notes} of {"title", "text", "sources"?, "about"?}]}; nothing was proposed`;

/** What `notes.json` in `dir` proposes: `{ absent }`, `{ notes, digest }`, `{ refused }`, `{ changing }` or `{ unreadable }`. */
export function readResidentNotesFile(dir, { fs = nodeFs } = {}) {
	const got = readResidentReservedFile(dir, RESIDENT_NOTES_FILE, { maxBytes: NOTES_LIMITS.fileBytes, fs });
	if (got.absent || got.changing || got.unreadable) return got;
	const notes = got.refused ? null : parseNotes(got.text, { about: true });
	return notes === null ? { refused: RESIDENT_NOTES_REFUSED } : { notes, digest: createHash("sha256").update(got.text).digest("hex") };
}
