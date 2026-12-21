import * as nodeFs from "node:fs";
import { join } from "node:path";
import { registerExact } from "./exact-arguments.mjs";
import { LAYOUT } from "./layout.mjs";
import { configError } from "./outcome.mjs";
/**
 * Issue #834: the tool a merge review records its verdict with (`REQ-DELEGATED-MERGE`, the review).
 *
 * A merge review is a job the worker's merge gate starts on a granted run's pull request: its workspace is the pull
 * request's head, read only, with no forge token, and its flow is the grant's review skill. It ends by calling
 * `merge_verdict` once, `approve` or `reject`, and the tool writes that one word, with the head commit the worker named,
 * to `/outbox/merge-verdict.json`. The worker reads it after the container and accepts it only for that head. No
 * comment, no forge call and no approval come from here: the verdict is one condition of the gate, never a merge.
 *
 * Armed by the worker's input `/job/merge-review.json`, `{ "version": 1, "head": "<40 hex>" }`, on the read-only job
 * tree like `merge-policy.json`. Absent, the tool does not exist.
 *
 * Issue #1310: version 2 of the same input arms the tool with `findings` (image capability `reviewFindings`): what the review
 * found, at most 10, each a key of `[a-z0-9-]` up to 40 characters and one line up to 300, written beside the verdict as
 * `{ v: 2, verdict, head, findings }`. The worker sends version 2 only to an image that declares the capability, so an older
 * runner, which refuses a version it does not know, is never handed one; it records version 1, the word alone. Its name is held at every call, as await-input.mjs and
 * report-progress.mjs hold theirs: another extension's tool of that name is refused its call, so the agent cannot record
 * a verdict through it and the gate leaves the pull request for a person (`review-missing`).
 */

export const MERGE_VERDICT_TOOL = "merge_verdict";
export const MERGE_VERDICT_FACTORY = "job-merge-verdict";
export const MERGE_REVIEW_PATH = `${LAYOUT.job}/merge-review.json`;
export const MERGE_VERDICT_FILE = "merge-verdict.json";
export const MERGE_VERDICTS = Object.freeze(["approve", "reject"]);
/** A verdict's findings (issue #1310): the worker's own bounds (worker/src/review-stage.mjs), held equal by a test. */
export const FINDINGS_MAX = 10;
export const FINDING_KEY_RE = /^[a-z0-9-]{1,40}$/;
export const FINDING_LINE_MAX = 300;
const SHA = /^[0-9a-f]{40}$/;
const OURS = `<inline:${MERGE_VERDICT_FACTORY}>`;

/**
 * The review this job is, `{ head, findings }`, or null when it is no review. `findings` is whether the worker asked for them
 * (version 2). A malformed input refuses the job before its prompt.
 */
export function readMergeReview({ path = MERGE_REVIEW_PATH, readFile = nodeFs.readFileSync } = {}) {
	let text;
	try { text = readFile(path, "utf8"); }
	catch (error) {
		if (error?.code === "ENOENT") return null;
		throw configError("the job's merge review input could not be read");
	}
	let input;
	try { input = JSON.parse(text); } catch { throw configError("the job's merge review input is invalid or newer than this runner"); }
	const keys = input !== null && typeof input === "object" && !Array.isArray(input) ? Object.keys(input).sort().join(",") : "";
	if (keys !== "head,version" || (input.version !== 1 && input.version !== 2) || !SHA.test(input.head)) throw configError("the job's merge review input is invalid or newer than this runner");
	return { head: input.head, findings: input.version === 2 };
}

const DESCRIPTION = [
	"Record your verdict on the change you reviewed: approve or reject. Call it once, when your review is done.",
	"`approve` says the change does only what its task asked, inside the reviewed flow's rules, and nothing you would",
	"not merge. `reject` says anything else, including when you are unsure. The verdict is one condition of a gate the",
	"worker checks; it never merges or approves anything on the forge.",
].join(" ");

const PARAMETERS = {
	type: "object",
	properties: { verdict: { type: "string", enum: [...MERGE_VERDICTS], description: "approve or reject" } },
	required: ["verdict"],
	additionalProperties: false,
};

const FINDINGS_DESCRIPTION = [
	"Record your verdict on the change you reviewed: approve or reject, with what you found. Call it once, when your review is",
	"done. `approve` says the change does only what its task asked, inside the reviewed flow's rules, and nothing you would not",
	"merge. `reject` says anything else, including when you are unsure. `findings` lists what you found, at most 10, each a short",
	"key (lowercase letters, digits and dashes, up to 40 characters, the same key for the same problem) and one plain line of up",
	`to ${FINDING_LINE_MAX} characters saying what is wrong and where. A rejection with no finding says nothing the change's author can fix.`,
	"The verdict is one condition the worker checks; it never merges, approves or comments on the forge.",
].join(" ");

const FINDINGS_PARAMETERS = {
	type: "object",
	properties: {
		verdict: { type: "string", enum: [...MERGE_VERDICTS], description: "approve or reject" },
		findings: {
			type: "array",
			maxItems: FINDINGS_MAX,
			description: "what you found, at most 10",
			items: {
				type: "object",
				properties: {
					key: { type: "string", pattern: "^[a-z0-9-]{1,40}$", description: "a short key, lowercase letters, digits and dashes" },
					line: { type: "string", minLength: 1, maxLength: FINDING_LINE_MAX, description: "one plain line: what is wrong and where" },
				},
				required: ["key", "line"],
				additionalProperties: false,
			},
		},
	},
	required: ["verdict", "findings"],
	additionalProperties: false,
};

/** The findings of a call as they are written, or null when they break the tool's own bounds. */
export function findingsOfCall(value) {
	if (!Array.isArray(value) || value.length > FINDINGS_MAX) return null;
	const keys = new Set();
	const out = [];
	for (const f of value) {
		if (f === null || typeof f !== "object" || Array.isArray(f) || Object.keys(f).some((key) => key !== "key" && key !== "line")) return null;
		if (typeof f.key !== "string" || !FINDING_KEY_RE.test(f.key) || keys.has(f.key)) return null;
		if (typeof f.line !== "string" || f.line.trim() === "" || /[\r\n\u2028\u2029]/.test(f.line) || [...f.line].length > FINDING_LINE_MAX) return null;
		keys.add(f.key);
		out.push({ key: f.key, line: f.line });
	}
	return out;
}

/**
 * The factory to hand the loader, for the review of `head`. The first valid call writes the verdict; a later one is
 * answered with an error and changes nothing, so a verdict once written is the verdict.
 */
export function createMergeVerdict({ head, findings: asked = false, outbox = LAYOUT.outbox, fs = nodeFs } = {}) {
	if (!SHA.test(head ?? "")) throw configError("a merge review needs the head commit it reviews");
	const factories = [
		{
			name: MERGE_VERDICT_FACTORY,
			factory: (api) => {
				registerExact(api, {
					name: MERGE_VERDICT_TOOL,
					label: "merge verdict",
					description: asked ? FINDINGS_DESCRIPTION : DESCRIPTION,
					promptSnippet: asked ? "record your review's verdict, approve or reject, and what you found, once" : "record your review's verdict, approve or reject, once",
					parameters: asked ? FINDINGS_PARAMETERS : PARAMETERS,
					async execute(_toolCallId, args) {
						const verdict = args?.verdict;
						const allowed = asked ? ["verdict", "findings"] : ["verdict"];
						if (args === null || typeof args !== "object" || Object.keys(args).some((key) => !allowed.includes(key)) || !MERGE_VERDICTS.includes(verdict)) {
							return { content: [{ type: "text", text: "not recorded: verdict must be approve or reject" }], details: {}, isError: true };
						}
						const found = asked ? findingsOfCall(args.findings) : null;
						if (asked && found === null) {
							return { content: [{ type: "text", text: `not recorded: findings must be a list of at most ${FINDINGS_MAX}, each a distinct key of lowercase letters, digits and dashes up to 40 characters and one line of at most ${FINDING_LINE_MAX} characters` }], details: {}, isError: true };
						}
						try {
							fs.writeFileSync(join(outbox, MERGE_VERDICT_FILE), `${JSON.stringify(asked ? { v: 2, verdict, head, findings: found } : { v: 1, verdict, head })}\n`, { flag: "wx", mode: 0o444 });
						} catch (error) {
							if (error?.code === "EEXIST") return { content: [{ type: "text", text: "not recorded: a verdict was already recorded" }], details: {}, isError: true };
							return { content: [{ type: "text", text: "not recorded: the verdict could not be written" }], details: {}, isError: true };
						}
						return { content: [{ type: "text", text: asked ? `recorded: ${verdict}, ${found.length} ${found.length === 1 ? "finding" : "findings"}` : `recorded: ${verdict}` }], details: {} };
					},
				});
				api.on("tool_call", (event) => {
					if (event.toolName !== MERGE_VERDICT_TOOL) return undefined;
					const tool = api.getAllTools().find((candidate) => candidate.name === MERGE_VERDICT_TOOL);
					if (tool && tool.sourceInfo?.path !== OURS) return { block: true, reason: `${MERGE_VERDICT_TOOL} is the job's own tool, and another extension registered it` };
					return undefined;
				});
			},
		},
	];
	return { factories };
}
