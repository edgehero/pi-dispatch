/**
 * Notes a resident proposes (issue #1317, `INT-KNOWLEDGE-NOTES` "A resident's"; the owner's decision of 9 Dec: a starter's desk may
 * propose, through the same tool). An entry with `proposeNotes` writes `notes.json` in its own `/pages`, which is never kept as a page, and
 * reads what became of it in its read-only `/inbox`, as `notes.json`. `note_propose` and a desk write the file (image/runner/src/note-propose.mjs),
 * or its own code does: nothing in it is believed.
 *
 * WHAT A NOTE GOES THROUGH is what a run's does (`judgeNote`, knowledge-collect.mjs): the closed shape, nothing hidden, the redactor with
 * the secrets its container holds, and its own files. It is kept beside the runs' notes for the project's operator, and never adopted
 * here. No resident gets `/job/knowledge.md`.
 *
 * WHICH FILES. A resident has no workspace and so no commit of its own. Each note names the repository or folder it is `about`, one of
 * its own project's members (left out where the project has one), and its sources are looked up at the moment this worker takes the
 * note in: at the tip of the repository's default branch, or at the folder's HEAD on this host. That is the id a person is shown and the daily
 * look compares with. A repository this worker has no credential for, or a folder it has not, is `not-here`: such a note is kept without
 * sources or not at all, never with a guess.
 *
 * THE BOUND OF A SESSION THAT NEVER ENDS is a day's: `RESIDENT_NOTES_A_DAY` notes kept in a UTC day, a run's own number, and
 * `RESIDENT_NOTE_LOOKS_A_DAY` files judged, so a resident that writes a new file every minute costs its forge no more than that. Both are
 * counted in Valkey by the resident's name, before what they count, so neither a restart, a new container nor another worker starts them again.
 *
 * A note without sources asks no forge and no folder, so it takes none of the looks and none of them holds it back.
 *
 * READ ONCE. The digest of the file's text is kept with what became of each note, so the same file asks nothing again. A note the day had no
 * room for, or whose files could not be read, stays open and is judged again, alone: after midnight UTC, or an hour later. Removing the
 * file forgets it, and never the day's counts.
 *
 * NOT TRIED FOR EVER. `serves` asks about a forge, and its credential may not reach the one repository: files that could not be read
 * `RESIDENT_NOTE_TRIES` times, an hour apart, settle their note as `unreadable`, which frees its place. The tries are the note's own and
 * stand in the record by its digest, so a restart, another worker or a note written beside it neither starts them again nor brings one forward.
 *
 * NOT IN THE SUPERVISOR'S TICK: a forge may take minutes, so the pass that finds the file does not wait. One judgment at a time for a
 * resident, and nothing is kept or answered once this worker lost its lease (`held`). Never throws.
 */
import { createHash } from "node:crypto";
import * as nodeFs from "node:fs";
import { isAbsolute, join } from "node:path";
import { judgeNote } from "./knowledge-collect.mjs";
import { hasFolder as folderIsHere, readFolderFiles } from "./knowledge-git.mjs";
import { memberKey } from "./knowledge.mjs";
import { NOTES_LIMITS, residentOrigin } from "./knowledge-notes.mjs";
import { makeRedactor } from "./redact-secrets.mjs";
import { RESIDENT_NOTES_FILE } from "./resident-notes-file.mjs";
import { writeResidentInboxFile } from "./resident-questions.mjs";

export const RESIDENT_NOTES_VERSION = 1;
export const RESIDENT_NOTES_A_DAY = NOTES_LIMITS.notes;
export const RESIDENT_NOTE_LOOKS_A_DAY = 20;
export const RESIDENT_NOTES_RETRY_MS = 60 * 60_000;
/** How often a note's files are tried before it is settled as `unreadable`. */
export const RESIDENT_NOTE_TRIES = 3;
/** The answers a note is judged again after: the day's room, and files nobody could read. */
export const RESIDENT_NOTES_OPEN = Object.freeze(["limited", "unread"]);

const DAY_MS = 86_400_000;
export const residentNotesKey = (name) => `resident:notes:${name}`;
/** A record nobody wrote for so long is of a resident that proposes nothing, or is gone. */
const STATE_KEEP_MS = 40 * DAY_MS;
const codeOf = (error) => (typeof error?.code === "string" && /^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(error.code) ? error.code : "error");
const dayOf = (at) => new Date(at).toISOString().slice(0, 10);

/** The member a note is about, as the project spells it: the one it names, the only one there is, or null. */
function memberOfNote(about, members) {
	if (about === undefined) return members.length === 1 ? members[0] : null;
	return members.find((member) => memberKey(member) === memberKey(about)) ?? null;
}
/** One note of one project, about one member: what its tries are counted by. A digest, so none of its words stand in Valkey here. */
const noteDigest = (project, member, note) => createHash("sha256").update(JSON.stringify([project, member, note.title, note.text, note.sources])).digest("hex").slice(0, 32);
/** `{ [digest]: { n, at } }` as it was kept, and nothing of another shape. */
const triesOf = (kept) => new Map(Object.entries(kept !== null && typeof kept === "object" ? kept : {}).filter(([, t]) => Number.isSafeInteger(t?.n) && t.n > 0 && Number.isSafeInteger(t.at)));
const fieldsOf = (member) => (isAbsolute(member) ? { folder: member } : { repo: member });

/**
 * `redis` keeps the counts and what became of the last file, `store` the notes (`makeKnowledgeNotes`), `projects()` this host's projects as they are now
 * (null where they are not known), `serves(kind)` and `readRepository({ kind, repo, paths, signal })` the daily check's own.
 */
export function makeResidentNotes({ redis, store, projects, serves, readRepository, hasFolder = folderIsHere, readFolder = readFolderFiles, now = Date.now, fs = nodeFs, log = () => {} }) {
	const stopped = new AbortController();
	const judging = new Set();
	const said = new Map();

	/** The record as it counts today: yesterday's counts are nothing. */
	async function stateOf(name) {
		let kept = null;
		try { kept = JSON.parse(await redis.get(residentNotesKey(name)) ?? "null"); } catch (error) { if (!(error instanceof SyntaxError)) throw error; }
		const day = dayOf(now());
		const mine = kept !== null && typeof kept === "object" ? kept : {};
		return { ...mine, day, kept: mine.day === day && Number.isSafeInteger(mine.kept) ? mine.kept : 0, looks: mine.day === day && Number.isSafeInteger(mine.looks) ? mine.looks : 0 };
	}
	const write = (name, state) => redis.set(residentNotesKey(name), JSON.stringify(state), "PX", STATE_KEEP_MS);

	/** The plain files of `member` at its tip, among `paths`: `{ files }`, or `{ why }`. */
	async function filesOf(member, paths) {
		let got;
		if (isAbsolute(member)) {
			if (!await hasFolder(member)) return { why: "not-here" };
			got = await readFolder({ folder: member, paths });
		} else {
			const kind = member.slice(0, member.indexOf(":"));
			if (!serves(kind)) return { why: "not-here" };
			try { got = await readRepository({ kind, repo: member.slice(kind.length + 1), paths, signal: stopped.signal }); } catch { got = { state: "unread" }; }
		}
		if (got.state !== "read") return { why: "unread" };
		return { files: new Map([...got.files].filter(([, sha]) => sha !== null)) };
	}

	async function judge({ name, project, members, file, redact, state, held }) {
		const same = state.digest === file.digest && state.project === project && Array.isArray(state.results) && state.results.length === file.notes.length;
		if (same && (state.retryAt === null || state.retryAt > now())) return state;
		const results = file.notes.map((_, i) => (same && !RESIDENT_NOTES_OPEN.includes(state.results[i].why) ? state.results[i] : null));
		const midnight = Date.parse(`${state.day}T00:00:00Z`) + DAY_MS;
		const about = file.notes.map((note) => memberOfNote(note.about, members));
		const own = file.notes.map((note, i) => noteDigest(project, about[i], note));
		// What was tried of the notes that stand in the file now, and of no others.
		const tries = new Map([...triesOf(state.tries)].filter(([key]) => own.includes(key)));
		const before = new Map(tries);
		const next = { ...state, project, digest: file.digest, results };
		const save = () => { next.tries = Object.fromEntries(tries); return write(name, { ...next, digest: null, results: null, retryAt: null }); };
		/** The notes whose files are to be read now. */
		const asks = [];
		for (const [i, note] of file.notes.entries()) {
			if (results[i] !== null || about[i] === null || note.sources.length === 0) continue;
			const { n = 0, at = 0 } = before.get(own[i]) ?? {};
			if (n >= RESIDENT_NOTE_TRIES) results[i] = { why: "unreadable" };
			else if (n > 0 && at <= now() && now() - at < RESIDENT_NOTES_RETRY_MS) results[i] = { why: "unread" };
			else if (state.looks >= RESIDENT_NOTE_LOOKS_A_DAY) results[i] = { why: "limited" };
			else asks.push(i);
		}
		const read = new Map();
		if (asks.length > 0) {
			next.looks += 1;
			await save();
			for (const member of new Set(asks.map((i) => about[i]))) read.set(member, await filesOf(member, [...new Set(asks.filter((i) => about[i] === member).flatMap((i) => file.notes[i].sources))]));
		}
		for (const [i, note] of file.notes.entries()) {
			if (results[i] !== null) continue;
			const member = about[i];
			if (member === null) { results[i] = { why: "no-member" }; continue; }
			const at = note.sources.length > 0 ? read.get(member) : { files: null };
			if (at.why === "unread") {
				const n = (before.get(own[i])?.n ?? 0) + 1;
				tries.set(own[i], { n, at: now() });
				results[i] = { why: n < RESIDENT_NOTE_TRIES ? "unread" : "unreadable" };
				continue;
			}
			if (at.why !== undefined) { results[i] = { why: at.why }; continue; }
			const judged = judgeNote(note, { project, runId: residentOrigin(name), member: fieldsOf(member), files: at.files, redact });
			if (judged.why !== undefined) { results[i] = { why: judged.why }; continue; }
			if (next.kept >= RESIDENT_NOTES_A_DAY) { results[i] = { why: "limited" }; continue; }
			// Another worker has this resident now, and judges the file itself; one that stops leaves it to the next.
			if (!held() || stopped.signal.aborted) return null;
			// Counted before it is kept: a worker that stops between the two gives the resident one note less, never one more.
			next.kept += 1;
			await save();
			const got = await store.keep(judged.note);
			if (got === "kept") results[i] = { kept: true };
			else { next.kept -= 1; results[i] = { why: got }; }
		}
		next.tries = Object.fromEntries(tries);
		const again = results.flatMap((r, i) => (r.why === "unread" ? [tries.get(own[i]).at + RESIDENT_NOTES_RETRY_MS] : r.why === "limited" ? [midnight] : []));
		next.retryAt = again.length > 0 ? Math.min(...again) : null;
		return next;
	}

	return {
		/** One pass: `file` is `readResidentNotesFile`'s answer, `secretValues` what the resident's container holds, `inbox` its inbox on this host. Answers what it did. */
		async sync({ name, project, file, secretValues = [], inbox = null, held = () => true }) {
			if (stopped.signal.aborted || judging.has(name) || !file || file.changing) return { skipped: true };
			judging.add(name);
			try {
				if (file.unreadable) {
					log("resident_notes_unread", { name, code: file.unreadable });
					return { skipped: true };
				}
				const answer = (body) => {
					const key = JSON.stringify(body);
					// Said already, unless the folder was made anew since.
					if (inbox === null || stopped.signal.aborted || !held() || (said.get(name) === key && fs.existsSync(join(inbox, RESIDENT_NOTES_FILE)))) return;
					writeResidentInboxFile(inbox, RESIDENT_NOTES_FILE, `${JSON.stringify({ version: RESIDENT_NOTES_VERSION, at: new Date(now()).toISOString(), ...body })}\n`, { fs });
					said.set(name, key);
				};
				if (file.refused) {
					answer({ refused: file.refused });
					return { refused: file.refused };
				}
				const members = projects()?.find((one) => one.id === project)?.members;
				if (!Array.isArray(members)) return { skipped: true };
				let state = await stateOf(name);
				if (file.absent) {
					if (typeof state.digest === "string" && held()) {
						state = { ...state, digest: null, results: null, retryAt: null, tries: {} };
						await write(name, state);
					}
				} else {
					const next = await judge({ name, project, members, file, redact: makeRedactor({ values: secretValues }), state, held });
					// Stopped, or no longer this worker's: what was read says nothing, and a read cut short was no try.
					if (next === null || stopped.signal.aborted || !held()) return { skipped: true };
					if (next !== state) {
						await write(name, next);
						const why = next.results.find((r) => r.why !== undefined)?.why;
						log("resident_notes_judged", { name, proposed: next.results.length, kept: next.results.filter((r) => r.kept).length, ...(why !== undefined && { why }) });
					}
					state = next;
				}
				// `settled` tells the tool that the file's place is free: what is still open must stay in it.
				answer({ about: [...members], today: { kept: state.kept, most: RESIDENT_NOTES_A_DAY }, ...(typeof state.digest === "string" && { digest: state.digest, settled: state.retryAt === null, results: state.results }) });
				return { results: state.results ?? null };
			} catch (error) {
				if (!stopped.signal.aborted) log("resident_notes_failed", { name, code: codeOf(error) });
				return { failed: codeOf(error) };
			} finally {
				judging.delete(name);
			}
		},
		close() {
			stopped.abort();
		},
	};
}
