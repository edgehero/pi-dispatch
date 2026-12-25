import * as nodeFs from "node:fs";
import { join } from "node:path";
import { registerExact } from "./exact-arguments.mjs";
import { LAYOUT } from "./layout.mjs";
import { outOfSight } from "./unseen.mjs";
/**
 * Issue #1317: the tool a job of a trigger with `run.proposeNotes` proposes a note with (`REQ-PROJECT-KNOWLEDGE`,
 * `INT-KNOWLEDGE-NOTES`): something about the project that would have saved it work, with the files it rests on.
 *
 * It writes `/outbox/notes.json`, `{ version: 1, notes: [{ title, text, sources? }] }`, whole at every call. The worker reads it after
 * a completed run, judges it again from nothing, and keeps what holds for the project's operator. A note is no instruction and
 * reaches no other job: only a person makes one a standing answer. The bounds are the worker's own (knowledge-notes.mjs), held
 * equal by a test.
 *
 * Armed by PI_PROPOSE_NOTES=1; absent, the tool does not exist. Its name is held at every call, as report-progress.mjs holds its.
 */
export const NOTE_PROPOSE_TOOL = "note_propose";
export const NOTE_PROPOSE_FACTORY = "job-note-propose";
export const NOTES_FILE = "notes.json";
export const NOTES_MAX = 3;
export const NOTE_TITLE_BYTES = 160;
export const NOTE_TEXT_BYTES = 2000;
export const NOTE_SOURCES_MAX = 4;
export const NOTE_PATH_BYTES = 512;
const OURS = `<inline:${NOTE_PROPOSE_FACTORY}>`;

const DESCRIPTION = [
	`Propose a note about this project for its operator: a fact that cost you work to find and that a later job would need, such as the command that runs a test, or where a rule is written down. At most ${NOTES_MAX} in a run, so keep it for what matters, and propose nothing when there is nothing.`,
	`\`title\` is the question it answers, one line of up to ${NOTE_TITLE_BYTES} bytes. \`text\` is the answer in plain text, up to ${NOTE_TEXT_BYTES} bytes.`,
	`\`sources\` names up to ${NOTE_SOURCES_MAX} files it rests on, by their path in the repository, each committed before you started: when one changes, a person is asked whether the answer still holds.`,
	"A person reads it and decides. No other job sees it before that. Never put a credential, or anything about a person, in it.",
].join(" ");

const PARAMETERS = {
	type: "object",
	properties: {
		title: { type: "string", minLength: 1, maxLength: NOTE_TITLE_BYTES, description: "the question it answers, on one line" },
		text: { type: "string", minLength: 1, maxLength: NOTE_TEXT_BYTES, description: "the answer, in plain text" },
		sources: { type: "array", maxItems: NOTE_SOURCES_MAX, items: { type: "string", minLength: 1, maxLength: NOTE_PATH_BYTES }, description: "paths in the repository of the files it rests on" },
	},
	required: ["title", "text"],
	additionalProperties: false,
};

const pathOk = (path) => typeof path === "string" && path !== "" && Buffer.byteLength(path) <= NOTE_PATH_BYTES && path.isWellFormed() && !/[\\\r\n\t]/.test(path) && path.split("/").every((part) => part !== "" && part !== "." && part !== ".." && part.toLowerCase() !== ".git");
const plain = (text, bytes) => typeof text === "string" && text.trim() !== "" && text.isWellFormed() && Buffer.byteLength(text) <= bytes;
/** The worker's `unreadableIn`: a form's line ends and a tab are a person's own. */
const unreadable = (text) => outOfSight(text.replace(/\r\n/g, "\n").replace(/\t/g, " "));

/** Why a call is no note, in words for the model, or null. */
export function noteProblem(args) {
	if (args === null || typeof args !== "object" || Array.isArray(args) || Object.keys(args).some((key) => !["title", "text", "sources"].includes(key))) return "a note is a title, a text and its sources";
	if (!plain(args.title, NOTE_TITLE_BYTES) || /[\r\n\t]/.test(args.title)) return `title must be one plain line of 1 to ${NOTE_TITLE_BYTES} bytes`;
	if (!plain(args.text, NOTE_TEXT_BYTES)) return `text must be plain text of 1 to ${NOTE_TEXT_BYTES} bytes`;
	if (args.sources !== undefined && (!Array.isArray(args.sources) || args.sources.length > NOTE_SOURCES_MAX || !args.sources.every(pathOk) || new Set(args.sources).size !== args.sources.length)) return `sources must be at most ${NOTE_SOURCES_MAX} different paths inside the repository, such as docs/testing.md`;
	for (const [what, words] of [["title", args.title], ["text", args.text], ...(args.sources ?? []).map((path, i) => [`source ${i + 1}`, path])]) {
		const why = unreadable(words);
		if (why !== null) return `${what} has ${why}`;
	}
	return null;
}

/** The factory to hand the loader. What was proposed is this process's own list, never read back from a file the agent can write. */
export function createNotePropose({ outbox = LAYOUT.outbox, workspace = LAYOUT.workspace, fs = nodeFs } = {}) {
	const notes = [];
	const said = (text, isError = false) => ({ content: [{ type: "text", text }], details: {}, ...(isError && { isError: true }) });
	const isFile = (path) => { try { return fs.lstatSync(join(workspace, path)).isFile(); } catch { return false; } };
	return {
		factories: [{
			name: NOTE_PROPOSE_FACTORY,
			factory: (api) => {
				registerExact(api, {
					name: NOTE_PROPOSE_TOOL,
					label: "propose a note",
					description: DESCRIPTION,
					promptSnippet: `propose a note about this project for its operator to adopt, at most ${NOTES_MAX} a run`,
					parameters: PARAMETERS,
					async execute(_toolCallId, args) {
						const problem = noteProblem(args);
						if (problem !== null) return said(`not proposed: ${problem}`, true);
						if (notes.length >= NOTES_MAX) return said(`not proposed: this run already proposed ${NOTES_MAX}`, true);
						const sources = args.sources ?? [];
						// Help for the model alone: the worker asks the commit, which this run cannot change.
						const missing = sources.find((path) => !isFile(path));
						if (missing !== undefined) return said(`not proposed: ${JSON.stringify(missing)} is no plain file in the repository`, true);
						const next = [...notes, { title: args.title.trim(), text: args.text, ...(sources.length > 0 && { sources: [...sources] }) }];
						try {
							const path = join(outbox, NOTES_FILE);
							const fresh = `${path}.${process.pid}.tmp`;
							fs.writeFileSync(fresh, `${JSON.stringify({ version: 1, notes: next })}\n`, { mode: 0o644 });
							fs.renameSync(fresh, path);
						} catch {
							return said("not proposed: the note could not be written", true);
						}
						notes.push(next.at(-1));
						return said(`proposed, for a person to read: ${notes.length} of ${NOTES_MAX}`);
					},
				});
				holdNotePropose(api);
			},
		}],
	};
}

/** Hold the tool's name at every call: one that another extension registered since is not ours. A resident's tool (resident-notes.mjs) holds it the same. */
export function holdNotePropose(api) {
	api.on("tool_call", (event) => {
		if (event.toolName !== NOTE_PROPOSE_TOOL) return undefined;
		const tool = api.getAllTools().find((candidate) => candidate.name === NOTE_PROPOSE_TOOL);
		if (tool && tool.sourceInfo?.path !== OURS) return { block: true, reason: `${NOTE_PROPOSE_TOOL} is the job's own tool, and another extension registered it` };
		return undefined;
	});
}

/** The reserved name, when an extension other than ours registered it, else null. */
export function noteProposeShadow(tools) {
	for (const tool of tools) if (tool.name === NOTE_PROPOSE_TOOL && tool.sourceInfo?.path !== OURS) return tool.name;
	return null;
}
