/**
 * Issue #1568: the tool pi writes down a task's finish line with, Done means (REQ-FINISH-LINE), on an issue where neither a person nor
 * the issue's own text gave one.
 *
 * pi calls it once, before it changes anything, with at most 8 lines. The list is handed to the worker at a completed exit alone, as
 * a question is: `done-means.json` beside the session file, its digest on the signed exit line. The worker keeps it for the task, and
 * from then on only a person changes it: the tool is not offered to a later run.
 *
 * THE FIRST LIST STANDS, within the run too: a second call is an error result. A run that could write the list again when its work got
 * hard would write down what it had done.
 *
 * Its name is held at every call, as merge-verdict.mjs holds its own. A run whose tool was taken hands over nothing, and the next
 * run is offered it again.
 */
import { createHash } from "node:crypto";
import { unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { registerExact } from "./exact-arguments.mjs";

export const DONE_MEANS_TOOL = "done_means";
export const DONE_MEANS_FACTORY = "job-done-means";
export const DONE_MEANS_FILE = "done-means.json";
/** The most lines pi writes and a line's most characters: the worker's own (worker/src/finish-line.mjs), held equal by a test. */
export const DONE_MEANS_MAX = 8;
export const DONE_MEANS_LINE_MAX = 300;
const OURS = `<inline:${DONE_MEANS_FACTORY}>`;

const DESCRIPTION = [
	"Write down when this task is done, before you change anything. Call it once.",
	`\`lines\` holds 1 to ${DONE_MEANS_MAX} lines, each one thing that is then true and that a review can check, in the words of someone who`,
	"uses the result: \"A key gets 60 exports a minute\", never \"Add a limiter\". Take them from what the issue asks and add nothing it does",
	"not ask. Where a question of yours decides a line, write it so that it holds whatever the answer is.",
	"A review judges the change against these lines and nothing else, and after this run only a person changes them.",
].join(" ");

const PARAMETERS = {
	type: "object",
	properties: { lines: { type: "array", minItems: 1, maxItems: DONE_MEANS_MAX, description: `1 to ${DONE_MEANS_MAX} lines`, items: { type: "string", minLength: 1, maxLength: DONE_MEANS_LINE_MAX, description: "one thing that is then true, in one plain line" } } },
	required: ["lines"],
	additionalProperties: false,
};

/** The lines of a call, each made one line, or null when they break the tool's bounds. */
export function linesOfCall(args) {
	if (args === null || typeof args !== "object" || Object.keys(args).join() !== "lines" || !Array.isArray(args.lines) || args.lines.length === 0 || args.lines.length > DONE_MEANS_MAX) return null;
	const lines = args.lines.map((line) => (typeof line === "string" ? line.replace(/\s+/gu, " ").trim() : ""));
	return lines.some((line) => line === "" || [...line].length > DONE_MEANS_LINE_MAX) || new Set(lines).size !== lines.length ? null : lines;
}

/** The factory to hand the loader, and `state.lines`, what the first valid call wrote down. */
export function createDoneMeans() {
	const state = { lines: null };
	const factories = [
		{
			name: DONE_MEANS_FACTORY,
			factory: (api) => {
				registerExact(api, {
					name: DONE_MEANS_TOOL,
					label: "done means",
					description: DESCRIPTION,
					promptSnippet: "write down when this task is done, once, before you change anything",
					parameters: PARAMETERS,
					async execute(_toolCallId, args) {
						const error = (text) => ({ content: [{ type: "text", text: `not written down: ${text}` }], details: {}, isError: true });
						if (state.lines !== null) return error("this task's list is written already, and only a person changes it");
						const lines = linesOfCall(args);
						if (lines === null) return error(`lines must be a list of 1 to ${DONE_MEANS_MAX} different lines, each at most ${DONE_MEANS_LINE_MAX} characters`);
						state.lines = lines;
						return { content: [{ type: "text", text: `written down: ${lines.length} ${lines.length === 1 ? "line" : "lines"}. Work to ${lines.length === 1 ? "it" : "them"}, and leave out of the change what ${lines.length === 1 ? "it does" : "they do"} not ask.` }], details: {} };
					},
				});
				api.on("tool_call", (event) => {
					if (event.toolName !== DONE_MEANS_TOOL) return undefined;
					const tool = api.getAllTools().find((candidate) => candidate.name === DONE_MEANS_TOOL);
					if (tool && tool.sourceInfo?.path !== OURS) return { block: true, reason: `${DONE_MEANS_TOOL} is the job's own tool, and another extension registered it` };
					return undefined;
				});
			},
		},
	];
	return { factories, state };
}

/**
 * At a COMPLETED exit only: write the list beside the session file and answer its digest for the signed exit line, or null where the
 * run wrote none down. A file already at the path goes first and the new one is created exclusively, as `writeQuestionFile` does.
 */
export function writeDoneMeansFile({ sessionFile, state, writeFile = writeFileSync, unlink = unlinkSync } = {}) {
	if (!sessionFile || !state || state.lines === null) return null;
	const path = join(dirname(sessionFile), DONE_MEANS_FILE);
	const text = `${JSON.stringify({ v: 1, lines: state.lines })}\n`;
	try {
		unlink(path);
	} catch (error) {
		if (error?.code !== "ENOENT") throw error;
	}
	writeFile(path, text, { mode: 0o600, flag: "wx" });
	return createHash("sha256").update(text).digest("hex");
}
