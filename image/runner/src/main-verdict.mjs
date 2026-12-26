/**
 * Issue #1581: the tool a test of main says its result with (`REQ-MAIN-AFTER-MERGE`).
 *
 * The run is on one commit of the default branch, after a merge. It deploys and tests by its automation's skill, and ends by calling
 * `main_verdict` once: `passed`, or `failed` with what failed, each one plain line. The result is handed to the worker at a completed
 * exit alone, as a finish line is (done-means.mjs): `main-verdict.json` beside the session file, its digest on the signed exit line, with the
 * commit the worker named. So a run that stopped, stalled or was killed says nothing of main, whatever it had called before.
 *
 * A RUN THAT SAYS NOTHING IS NOT TESTED, never passed: the worker reads no file as no result, and the tool says so, so that a run which could
 * not deploy does not call it to be done.
 *
 * THE FIRST WORD STANDS. A second call is an error result. Its name is held at every call, as merge-verdict.mjs holds its own.
 */
import { createHash } from "node:crypto";
import { unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { registerExact } from "./exact-arguments.mjs";

export const MAIN_VERDICT_TOOL = "main_verdict";
export const MAIN_VERDICT_FACTORY = "job-main-verdict";
export const MAIN_VERDICT_FILE = "main-verdict.json";
export const MAIN_VERDICTS = Object.freeze(["passed", "failed"]);
/** The most things a failed test names and a line's most characters: the worker's own (worker/src/main-check.mjs), held equal by a test. */
export const MAIN_FAILED_MAX = 10;
export const MAIN_FAILED_LINE_MAX = 200;
const OURS = `<inline:${MAIN_VERDICT_FACTORY}>`;

const DESCRIPTION = [
	"Say whether the default branch works at the commit you tested: passed or failed. Call it once, when your test is done.",
	`\`failed\` needs \`what\`: 1 to ${MAIN_FAILED_MAX} lines of at most ${MAIN_FAILED_LINE_MAX} characters, each one thing that does not work, in words someone who uses the`,
	"product knows, with the name of the test where there is one. `passed` takes none.",
	"Say `failed` only where the product itself does not work. Where you could not deploy or test, because a server, a key or the",
	"network was not there, do not call this at all: then the commit counts as not tested, and it is tried again.",
	"While it is failed, other merges wait and a fix is started, so never guess.",
].join(" ");

const PARAMETERS = {
	type: "object",
	properties: {
		result: { type: "string", enum: [...MAIN_VERDICTS], description: "passed or failed" },
		what: { type: "array", minItems: 1, maxItems: MAIN_FAILED_MAX, description: "only with failed: what does not work", items: { type: "string", minLength: 1, maxLength: MAIN_FAILED_LINE_MAX, description: "one plain line" } },
	},
	required: ["result"],
	additionalProperties: false,
};

/** What a call says, `{ result, what }` with each line made one line, or null where it breaks the tool's bounds. */
export function mainVerdictOfCall(args) {
	if (args === null || typeof args !== "object" || Object.keys(args).some((key) => key !== "result" && key !== "what") || !MAIN_VERDICTS.includes(args.result)) return null;
	if (args.result === "passed") return args.what === undefined ? { result: "passed", what: [] } : null;
	if (!Array.isArray(args.what) || args.what.length === 0 || args.what.length > MAIN_FAILED_MAX) return null;
	const what = args.what.map((line) => (typeof line === "string" ? line.replace(/\s+/gu, " ").trim() : ""));
	return what.some((line) => line === "" || [...line].length > MAIN_FAILED_LINE_MAX) || new Set(what).size !== what.length ? null : { result: "failed", what };
}

/** The factory to hand the loader, and `state.said`, what the first valid call said. */
export function createMainVerdict() {
	const state = { said: null };
	const factories = [
		{
			name: MAIN_VERDICT_FACTORY,
			factory: (api) => {
				registerExact(api, {
					name: MAIN_VERDICT_TOOL,
					label: "main verdict",
					description: DESCRIPTION,
					promptSnippet: "say whether the default branch works at the commit you tested, passed or failed, once",
					parameters: PARAMETERS,
					async execute(_toolCallId, args) {
						const error = (text) => ({ content: [{ type: "text", text: `not said: ${text}` }], details: {}, isError: true });
						if (state.said !== null) return error("this test has its result already");
						const said = mainVerdictOfCall(args);
						if (said === null) return error(`result must be passed, or failed with what: 1 to ${MAIN_FAILED_MAX} different lines, each at most ${MAIN_FAILED_LINE_MAX} characters`);
						state.said = said;
						return { content: [{ type: "text", text: said.result === "passed" ? "said: passed" : `said: failed, ${said.what.length} ${said.what.length === 1 ? "thing" : "things"}` }], details: {} };
					},
				});
				api.on("tool_call", (event) => {
					if (event.toolName !== MAIN_VERDICT_TOOL) return undefined;
					const tool = api.getAllTools().find((candidate) => candidate.name === MAIN_VERDICT_TOOL);
					if (tool && tool.sourceInfo?.path !== OURS) return { block: true, reason: `${MAIN_VERDICT_TOOL} is the job's own tool, and another extension registered it` };
					return undefined;
				});
			},
		},
	];
	return { factories, state };
}

/** At a COMPLETED exit only: write what was said of `head` beside the session file and answer its digest, or null where nothing was said. */
export function writeMainVerdictFile({ sessionFile, head, state, writeFile = writeFileSync, unlink = unlinkSync } = {}) {
	if (!sessionFile || !head || !state || state.said === null) return null;
	const path = join(dirname(sessionFile), MAIN_VERDICT_FILE);
	const text = `${JSON.stringify({ v: 1, head, ...state.said })}\n`;
	try {
		unlink(path);
	} catch (error) {
		if (error?.code !== "ENOENT") throw error;
	}
	writeFile(path, text, { mode: 0o600, flag: "wx" });
	return createHash("sha256").update(text).digest("hex");
}
