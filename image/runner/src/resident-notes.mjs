// Issue #1317: a resident's `note_propose` (`INT-KNOWLEDGE-NOTES` "A resident's"), where its worker says its entry has
// `proposeNotes`. A resident has no `/outbox` and no commit: it writes `notes.json` in its own `/pages`, in the shape a job's has
// and with what each note is `about`, and its worker says what became of them in `/inbox/notes.json`. The bounds and the words a
// note is refused by are note-propose.mjs's; the worker judges all of it again.
//
// A SESSION NEVER ENDS, so its file is used again: once the worker settled every note in it (`settled`, of this file's own `digest`),
// the next one starts a new file. Until then a note is added beside the ones that wait, three at most.
import { createHash, randomBytes } from "node:crypto";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { registerExact } from "./exact-arguments.mjs";
import { LAYOUTS } from "./layout.mjs";
import { holdNotePropose, NOTE_PATH_BYTES, NOTE_PROPOSE_FACTORY, NOTE_PROPOSE_TOOL, NOTE_SOURCES_MAX, NOTE_TEXT_BYTES, NOTE_TITLE_BYTES, noteProblem, NOTES_FILE, NOTES_MAX } from "./note-propose.mjs";

export const NOTE_ABOUT_BYTES = 1024;
/** The worker's closed words of why a note was not kept (resident-notes.mjs there), as a model reads them. */
export const NOTE_WHY_WORDS = Object.freeze({
	hidden: "it has a character nobody sees",
	gap: "it has more than 8 spaces or more than two empty lines in a row, which puts what follows out of sight; take them out",
	"no-member": "say in `about` which repository or folder of the project it is about",
	"no-source": "one of its sources is no plain file there",
	"not-here": "its worker cannot read the files of that repository or folder; propose it without sources",
	unread: "its files could not be read; your worker tries again in an hour",
	unreadable: "its files could not be read in three tries, an hour apart, and your worker tries no more; propose it without sources, or again another day",
	limited: "the day has no room for more; your worker looks at it again after midnight UTC",
	known: "a person has it already, or decided on it",
	full: "the project has 100 notes nobody decided on yet",
	invalid: "it is no note",
});
const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

const DESCRIPTION = [
	"Propose a note about your project for its operator: a fact that cost work to find and that a later job would need, such as the command that runs a test, or where a rule is written down. At most 3 a day are kept, so keep it for what matters, and propose nothing when there is nothing.",
	`\`title\` is the question it answers, one line of up to ${NOTE_TITLE_BYTES} bytes. \`text\` is the answer in plain text, up to ${NOTE_TEXT_BYTES} bytes.`,
	"`about` is the repository or folder of your project it is about, as your worker spells it; leave it out where the project has one.",
	`\`sources\` names up to ${NOTE_SOURCES_MAX} files it rests on, by their path there, as they are on its default branch: when one changes, a person is asked whether the answer still holds.`,
	"Call it with nothing to read what became of the last ones. A person reads a note and decides; no job and no other resident sees it before that. Never put a credential, or anything about a person, in it.",
].join(" ");

const PARAMETERS = {
	type: "object",
	properties: {
		title: { type: "string", minLength: 1, maxLength: NOTE_TITLE_BYTES, description: "the question it answers, on one line" },
		text: { type: "string", minLength: 1, maxLength: NOTE_TEXT_BYTES, description: "the answer, in plain text" },
		about: { type: "string", minLength: 1, maxLength: NOTE_ABOUT_BYTES, description: "the repository or folder of the project it is about" },
		sources: { type: "array", maxItems: NOTE_SOURCES_MAX, items: { type: "string", minLength: 1, maxLength: NOTE_PATH_BYTES }, description: "paths there of the files it rests on" },
	},
	additionalProperties: false,
};

/** The worker's last answer, `{ about, today, digest?, settled?, results? }` or `{ refused }`, or null where there is none. */
export function readNotesAnswer(inboxDir, { fs = nodeFs } = {}) {
	let raw;
	try { raw = JSON.parse(fs.readFileSync(join(inboxDir, NOTES_FILE), "utf8")); } catch { return null; }
	if (!plain(raw) || raw.version !== 1) return null;
	if (typeof raw.refused === "string") return { refused: raw.refused };
	const today = plain(raw.today) && Number.isSafeInteger(raw.today.kept) && Number.isSafeInteger(raw.today.most) ? { kept: raw.today.kept, most: raw.today.most } : null;
	return { about: Array.isArray(raw.about) ? raw.about.filter((v) => typeof v === "string") : [], today, ...(typeof raw.digest === "string" && Array.isArray(raw.results) && { digest: raw.digest, settled: raw.settled === true, results: raw.results.filter(plain) }) };
}

/** That answer in words for the model. */
export function notesAnswerWords(answer) {
	if (answer === null) return "Your worker has said nothing of your notes yet; it reads them within about a minute.";
	if (answer.refused !== undefined) return `Your worker refused your last notes.json: ${answer.refused}`;
	const lines = [];
	if (answer.today !== null) lines.push(`Kept today: ${answer.today.kept} of ${answer.today.most}.`);
	if (answer.about.length > 0) lines.push(`Your project holds: ${answer.about.join(", ")}.`);
	for (const [i, r] of (answer.results ?? []).entries()) lines.push(`Note ${i + 1} of your last ones: ${r.kept === true ? "kept, for a person to read" : `not kept: ${Object.hasOwn(NOTE_WHY_WORDS, r.why) ? NOTE_WHY_WORDS[r.why] : "refused"}`}.`);
	return lines.join(" ");
}

/** What a note still waits for: the day's room, or files that could not be read yet. */
const OPEN = new Set(["limited", "unread"]);

/** What `notes.json` holds now that its worker has not settled, for the next note to stand beside. One that has its answer gives its place up. */
function waiting(pagesDir, answer, fs) {
	let text;
	try { text = fs.readFileSync(join(pagesDir, NOTES_FILE), "utf8"); } catch { return []; }
	const judged = typeof answer?.digest === "string" && answer.digest === createHash("sha256").update(text).digest("hex");
	if (judged && answer.settled) return [];
	try {
		const raw = JSON.parse(text);
		// A file the worker refuses is replaced: nothing in it waits for anything.
		return raw?.version === 1 && Array.isArray(raw.notes) && raw.notes.length <= NOTES_MAX && raw.notes.every((note) => residentNoteProblem(note) === null) ? raw.notes.filter((_, i) => !judged || answer.results.length !== raw.notes.length || OPEN.has(answer.results[i].why)) : [];
	} catch {
		return [];
	}
}

/** Why this is no note of a resident's, in words, or null. */
export function residentNoteProblem(args) {
	if (!plain(args)) return noteProblem(args);
	const { about, ...note } = args;
	if (about !== undefined && (typeof about !== "string" || about === "" || Buffer.byteLength(about) > NOTE_ABOUT_BYTES)) return "about must be a repository or folder of your project, as your worker spells it";
	return noteProblem(note);
}

/** Put one note into `/pages/notes.json`, whole by a rename: `{ waiting }`, how many wait there now, or `{ problem }`. A desk's notes go through here too. */
export function proposeResidentNote(args, { pagesDir = "/pages", inboxDir = LAYOUTS.mounts.inbox, fs = nodeFs } = {}) {
	const problem = residentNoteProblem(args);
	if (problem !== null) return { problem };
	const notes = waiting(pagesDir, readNotesAnswer(inboxDir, { fs }), fs);
	if (notes.length >= NOTES_MAX) return { problem: `${NOTES_MAX} notes wait for your worker already` };
	const note = { title: args.title.trim(), text: args.text, ...(args.about !== undefined && { about: args.about }), ...(args.sources?.length > 0 && { sources: [...args.sources] }) };
	if (notes.some((one) => JSON.stringify(one) === JSON.stringify(note))) return { waiting: notes.length };
	const temp = join(pagesDir, `.${NOTES_FILE}.${randomBytes(6).toString("hex")}`);
	try {
		fs.writeFileSync(temp, `${JSON.stringify({ version: 1, notes: [...notes, note] })}\n`, { flag: "wx" });
		fs.renameSync(temp, join(pagesDir, NOTES_FILE));
	} catch {
		return { problem: "the note could not be written" };
	}
	return { waiting: notes.length + 1 };
}

/** The tool, or null where this resident has no pages folder. */
export function createResidentNotes({ pagesDir = "/pages", inboxDir = LAYOUTS.mounts.inbox, fs = nodeFs } = {}) {
	try {
		if (!fs.statSync(pagesDir).isDirectory()) return null;
	} catch {
		return null;
	}
	const said = (text, isError = false) => ({ content: [{ type: "text", text }], details: {}, ...(isError && { isError: true }) });
	return {
		factories: [{
			name: NOTE_PROPOSE_FACTORY,
			factory: (api) => {
				registerExact(api, {
					name: NOTE_PROPOSE_TOOL,
					label: "propose a note",
					description: DESCRIPTION,
					promptSnippet: "propose a note about your project for its operator to adopt",
					parameters: PARAMETERS,
					async execute(_toolCallId, args) {
						const last = () => notesAnswerWords(readNotesAnswer(inboxDir, { fs }));
						if (plain(args) && Object.keys(args).length === 0) return said(last());
						const got = proposeResidentNote(args, { pagesDir, inboxDir, fs });
						if (got.problem !== undefined) return said(`not proposed: ${got.problem}. ${last()}`, true);
						return said(`proposed: your worker reads it within about a minute, and ${got.waiting === 1 ? "it is the only one that waits" : `${got.waiting} wait`}. ${last()}`);
					},
				});
				holdNotePropose(api);
			},
		}],
	};
}
