// env-internal PI_APPROVAL_GATES: validated worker declarations, never a host setting.
// env-internal PI_PROTECTED_FLOOR: the deployment's own protected paths beside those gates (issue #1315), never a host setting.
// env-internal PI_APPROVAL_DECISION: the host-owned durable decision for this staged session.
import { closeSync, constants, fstatSync, openSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { configError } from "./outcome.mjs";
import { registerExact } from "./exact-arguments.mjs";
import { askDigestOf } from "./question-contract.mjs";
import { APPROVAL_FILE, APPROVAL_FILE_MAX_BYTES, approvalFileText, pickRequestFields, requestFieldProblems } from "./request-contract.mjs";
import { PROTECTED_CHANGE_GATE, PROTECTED_FILES_MAX, PROTECTED_LINES_MAX, PROTECTED_PATCH_MAX_BYTES, patchProblem } from "./protected-paths.mjs";
import { REQUEST_FIELD_WORDS, REQUEST_IMAGE_WORDS, REQUEST_TABLE_WORDS, requestProperties, requestRefusalText } from "./request-fields.mjs";

export const APPROVAL_TOOL = "request_approval";
export const APPROVAL_FACTORY = "job-request-approval";
const OURS = `<inline:${APPROVAL_FACTORY}>`;
const ACTION = /^[a-z][a-z0-9-]*(?::[a-z][a-z0-9-]*)?$/;
const CALL_ID = /^[A-Za-z0-9_.:|/-]{1,256}$/;

export function parseApprovalEnv(env) {
	try {
		const gates = env.PI_APPROVAL_GATES ? JSON.parse(env.PI_APPROVAL_GATES) : [];
		const decision = env.PI_APPROVAL_DECISION ? JSON.parse(env.PI_APPROVAL_DECISION) : null;
		if (env.PI_APPROVAL_DECISION && decision === null) throw new Error();
		if (!Array.isArray(gates) || gates.length > 32 || gates.some((action) => typeof action !== "string" || !ACTION.test(action)) || new Set(gates).size !== gates.length) throw new Error();
		if (decision !== null && (!decision || Array.isArray(decision) || typeof decision !== "object" || Object.keys(decision).some((key) => !["requestId", "action", "toolCallId", "decision", "text"].includes(key)) || typeof decision.requestId !== "string" || !CALL_ID.test(decision.requestId) || !gates.includes(decision.action) || typeof decision.toolCallId !== "string" || !CALL_ID.test(decision.toolCallId) || !["approved", "declined", "question"].includes(decision.decision) || (decision.text !== undefined && (typeof decision.text !== "string" || decision.text.length > 16384)))) throw new Error();
		const floor = env.PI_PROTECTED_FLOOR ? JSON.parse(env.PI_PROTECTED_FLOOR) : [];
		if (!Array.isArray(floor) || floor.length > 64 || floor.some((path) => typeof path !== "string" || path === "" || path.length > 200)) throw new Error();
		return { approvalGates: gates, approvalDecision: decision, ...(floor.length > 0 ? { protectedFloor: floor } : {}) };
	} catch {
		throw configError("invalid approval gate configuration", "approval-config-invalid");
	}
}

/** The tool's words before issue #1238, and still without PI_REQUEST_FIELDS. A test pins both, word for word. */
export const APPROVAL_DESCRIPTION = "Ask a person to approve a declared action. First post the summary on the issue. Call this tool alone; the run ends and resumes with the person's decision as this tool's result. External actions remain advisory to your skill.";
/**
 * Issue #1238: the words with the request fields. The summary explains the request on its own (an operator reads it as
 * the request's "In short"), and a named choice says it approves nothing: it comes back as a `question` decision whose
 * text names it, as any reply that is not /approve or /decline does.
 */
export const APPROVAL_REQUEST_DESCRIPTION = [
	"Ask a person to decide on a declared action. Write the summary so it explains the request on its own.",
	REQUEST_FIELD_WORDS,
	"First post the summary on the issue. Call this tool alone; the run ends and resumes with the decision as this tool's result.",
	"Approve and decline are the person's own answers. A person picks a named choice with /choose and its key, so name each choice's key in the summary you post. A named choice comes back as decision question with the text Chosen: <key> (<label>), and approves nothing.",
	"External actions remain advisory to your skill.",
].join(" ");

/**
 * Issue #1571: the words beside the tool where a run may propose a change to a protected file. It says what a job must not do (push
 * one itself), what to hand over, and that everything else is pushed first: the worker judges the patch on the branch as it then
 * stands, and the change is put on top of it.
 */
export const PROTECTED_CHANGE_WORDS = [
	`You never push a change to a protected file yourself: CI and review rules (.github/, .gitlab-ci.yml, CODEOWNERS and the like), .gitattributes, and what every later run reads (AGENTS.md, CLAUDE.md, .pi/, .agents/). Propose it with action ${PROTECTED_CHANGE_GATE}.`,
	"First push all your other work and open the pull request; an empty commit will do where there is no other work. Then edit the protected files in your working copy, write the change with git diff -- <files> > a file, put the working copy back with git checkout -- <files>, and call this tool with patch, the path of that file.",
	`The patch holds protected files only, at most ${PROTECTED_FILES_MAX} files and ${PROTECTED_LINES_MAX} lines, text only: no rename, no link, no binary file, no change of a file's mode, and no secret's value.`,
	"The summary says why, in words for a person who has seen nothing of your work. A person reads the lines and approves, and then pi-dispatch puts exactly them on the branch as one commit; you go on after its checks. A patch that does not hold comes back to you with the reason.",
].join(" ");

/** The same where the deployment keeps paths of its own for a person (issue #1315): its patterns, as the reviewed triggers file has them. */
export const protectedFloorWords = (floor) => `This deployment protects more files, by these patterns (* stays inside a folder, ** crosses folders): ${floor.join(", ")}. Propose a change to one the same way.`;

/** The patch a run names, read once from a plain file: `{ patch }`, or `{ problem }` as a sentence pi can act on. */
export function readPatchFile(path, { cwd = process.cwd(), floor = [] } = {}) {
	if (typeof path !== "string" || path === "" || path.includes("\0")) return { problem: "patch is the path of a file you made with git diff." };
	let fd;
	try {
		fd = openSync(resolve(cwd, path), constants.O_RDONLY | constants.O_NONBLOCK);
		const at = fstatSync(fd);
		if (!at.isFile()) return { problem: `${path} is not a plain file.` };
		if (at.size > PROTECTED_PATCH_MAX_BYTES) return { problem: `The patch is larger than ${PROTECTED_PATCH_MAX_BYTES / 1024} KB. Propose less at a time.` };
		const patch = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(readFileSync(fd));
		const problem = patchProblem(patch, floor);
		return problem === null ? { patch } : { problem };
	} catch (error) {
		return { problem: error instanceof TypeError ? "The patch is not UTF-8 text." : `${path} could not be read (${error?.code ?? "error"}).` };
	} finally {
		if (fd !== undefined) closeSync(fd);
	}
}

/**
 * The factory and the state run-job reads at exit. `request` (issue #1238) is the forge the request fields are judged
 * against, from PI_REQUEST_FIELDS, or null: null keeps the tool's schema and words byte for byte what they were. `images`
 * (issue #1405, PI_REQUEST_IMAGES) offers a detail's images, and `tables` (issue #1704, PI_REQUEST_TABLES) a detail's table, beside those fields only.
 * `floor` (issue #1315, PI_PROTECTED_FLOOR) is what the deployment protects beside the list every run knows.
 * `state.summary` and `state.request` are read only by `writeApprovalFile`, at a completed `awaiting-approval` exit.
 */
export function createRequestApproval(gates, { request = null, images = false, tables = false, floor = [], readPatch = (path) => readPatchFile(path, { floor }) } = {}) {
	const proposes = request !== null && gates.includes(PROTECTED_CHANGE_GATE);
	const imagesOffered = request !== null && images === true;
	const tablesOffered = request !== null && tables === true;
	const state = { called: false, approval: null, summary: null, request: null, patch: null };
	const parameters = { type: "object", properties: { action: { type: "string", enum: gates }, summary: { type: "string", maxLength: 16384 }, ...(proposes ? { patch: { type: "string", maxLength: 4096, description: `Only with action ${PROTECTED_CHANGE_GATE}, and then required: the path of the file that holds the change, made with git diff.` } } : {}), ...(request !== null ? requestProperties({ kind: "approval", images: imagesOffered, tables: tablesOffered, forge: request }) : {}) }, required: ["action", "summary"], additionalProperties: false };
	return { state, factories: [{ name: APPROVAL_FACTORY, factory(api) {
		registerExact(api, {
			name: APPROVAL_TOOL,
			label: "request approval",
			description: `${request === null ? APPROVAL_DESCRIPTION : `${APPROVAL_REQUEST_DESCRIPTION}${imagesOffered ? ` ${REQUEST_IMAGE_WORDS}` : ""}${tablesOffered ? ` ${REQUEST_TABLE_WORDS}` : ""}`}${proposes ? ` ${PROTECTED_CHANGE_WORDS}${floor.length > 0 ? ` ${protectedFloorWords(floor)}` : ""}` : ""}`,
			parameters,
			async execute(toolCallId, args) {
				if (!args || !gates.includes(args.action) || typeof args.summary !== "string" || args.summary.length > 16384 || typeof toolCallId !== "string" || !CALL_ID.test(toolCallId)) return { content: [{ type: "text", text: "The requested action is not a declared approval gate." }], isError: true };
				// Issue #1571: the patch is read here, once, so what is handed over is what the run had when it asked.
				let patch = null;
				if (args.action === PROTECTED_CHANGE_GATE) {
					const read = proposes ? readPatch(args.patch) : { problem: "This run cannot hand over a patch. Say in words what a person should change." };
					if (read.problem) return { content: [{ type: "text", text: `Nothing was asked: ${read.problem}` }], isError: true };
					patch = read.patch;
				} else if (args.patch !== undefined) return { content: [{ type: "text", text: `patch goes with action ${PROTECTED_CHANGE_GATE} only.` }], isError: true };
				// Issue #1238: every broken bound at once, and nothing parks; the run can call again.
				if (request !== null) {
					// The summary is kept as the request's private copy, which the worker reads only well formed: a lone surrogate
					// is refused here, with the fields' sentences, rather than costing the whole copy at the park.
					const problems = [...(typeof args.summary.isWellFormed === "function" && !args.summary.isWellFormed() ? ["summary is not well formed."] : []), ...requestFieldProblems(args, { kind: "approval", forge: request, images: imagesOffered, tables: tablesOffered })];
					if (problems.length > 0) return { content: [{ type: "text", text: requestRefusalText(problems) }], isError: true };
					state.summary = args.summary;
					state.request = pickRequestFields(args, { kind: "approval" });
					state.patch = patch;
					if (patch !== null && Buffer.byteLength(approvalFileText({ action: args.action, toolCallId, summary: state.summary, request: state.request, patch })) > APPROVAL_FILE_MAX_BYTES) return { content: [{ type: "text", text: "Nothing was asked: the patch and the request together are too large. Shorten the details, or propose less at a time." }], isError: true };
				}
				state.called = true;
				state.approval = { action: args.action, toolCallId };
				return { content: [{ type: "text", text: "Approval pending. This run ends here and resumes with the person's decision." }], details: { approval: state.approval }, terminate: true };
			},
		});
		api.on("tool_call", (event) => {
			if (event.toolName === APPROVAL_TOOL && approvalShadow(api.getAllTools())) return { block: true, reason: "request_approval is reserved for the job" };
		});
	} }] };
}

/**
 * Issue #1238, at a COMPLETED `awaiting-approval` exit only: write `approval.json` beside the session file (the action,
 * the call, the summary and the request fields, if any) and answer its digest for the signed exit line, `approvalDigest`;
 * null when there is nothing to hand over (no approval, or a tool offered without the request fields). The summary and
 * the fields are model text, so they never ride the exit line: the worker reads this file only behind the signed digest,
 * scrubs it with the job's secret redactor and keeps it privately. Any file at the path is removed first and the new one
 * created exclusively (`wx`), as `writeQuestionFile` does, so a link the agent planted there is never written through.
 */
export function writeApprovalFile({ sessionFile, state, approval, writeFile = writeFileSync, unlink = unlinkSync } = {}) {
	if (!sessionFile || !approval || typeof state?.summary !== "string" || state.approval?.toolCallId !== approval.toolCallId) return null;
	const text = approvalFileText({ action: approval.action, toolCallId: approval.toolCallId, summary: state.summary, request: state.request, patch: state.patch ?? null });
	const path = join(dirname(sessionFile), APPROVAL_FILE);
	try {
		unlink(path);
	} catch (error) {
		if (error?.code !== "ENOENT") throw error;
	}
	writeFile(path, text, { mode: 0o600, flag: "wx" });
	return askDigestOf(text);
}

export function approvalShadow(tools) {
	return tools.some((tool) => tool.name === APPROVAL_TOOL && tool.sourceInfo?.path !== OURS) ? APPROVAL_TOOL : null;
}

export function approvalTerminal(terminal, state) {
	const a = state?.approval;
	return state?.called === true && terminal?.role === "toolResult" && terminal.toolName === APPROVAL_TOOL && terminal.isError !== true && terminal.toolCallId === a?.toolCallId && terminal.details?.approval?.action === a?.action ? a : null;
}

// pi 1.2.0's public append-only context edit preserves the original call identity and raw audit trail.
// Apply only to the staged transcript before createAgentSession restores the model context.
export function applyApprovalDecision(manager, decision) {
	if (!decision) return;
	const messages = manager.buildSessionContext().messages;
	const terminal = messages.at(-1);
	const entries = manager.getBranch();
	const target = entries.findLast((entry) => entry.type === "message" && entry.message?.role === "toolResult");
	const caller = messages.at(-2);
	const call = caller?.role === "assistant" && Array.isArray(caller.content) && caller.content.find((part) => part?.type === "toolCall" && part.id === decision.toolCallId && part.name === APPROVAL_TOOL && part.arguments?.action === decision.action);
	if (!target || target.message.toolCallId !== terminal?.toolCallId || terminal?.role !== "toolResult" || terminal.toolName !== APPROVAL_TOOL || terminal.toolCallId !== decision.toolCallId || terminal.isError === true || terminal.details?.approval?.action !== decision.action || !call || entries.some((entry) => entry.type === "context_edit" && entry.targetId === target.id)) throw configError("approval decision does not match the parked tool result", "approval-decision-invalid");
	manager.appendContextEdit(target.id, { content: JSON.stringify(decision) });
}


/** The gateway logs exec argv, so only decision metadata rides the env. Read its private text once from the
 * worker-staged event file before extensions or the model can run. An absent/malformed event refuses, never
 * degrades to a decision whose explanation differs from what the person sent. */
export function approvalDecisionFromEvent(decision, { jobDir, readFile = readFileSync } = {}) {
	if (!decision) return null;
	try {
		const event = JSON.parse(readFile(join(jobDir, "event.json"), "utf8"));
		const text = event?.comment?.body;
		if (typeof text !== "string" || Buffer.byteLength(text, "utf8") > 8192 || (typeof text.isWellFormed === "function" && !text.isWellFormed())) throw new Error();
		return { ...decision, text };
	} catch {
		throw configError("approval decision text is unavailable", "approval-decision-invalid");
	}
}
