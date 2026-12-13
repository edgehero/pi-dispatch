// env-internal PI_APPROVAL_GATES: validated worker declarations, never a host setting.
// env-internal PI_APPROVAL_DECISION: the host-owned durable decision for this staged session.
import { readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { configError } from "./outcome.mjs";
import { registerExact } from "./exact-arguments.mjs";
import { askDigestOf } from "./question-contract.mjs";
import { APPROVAL_FILE, approvalFileText, pickRequestFields, requestFieldProblems } from "./request-contract.mjs";
import { REQUEST_FIELD_WORDS, REQUEST_IMAGE_WORDS, requestProperties, requestRefusalText } from "./request-fields.mjs";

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
		return { approvalGates: gates, approvalDecision: decision };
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
 * The factory and the state run-job reads at exit. `request` (issue #1238) is the forge the request fields are judged
 * against, from PI_REQUEST_FIELDS, or null: null keeps the tool's schema and words byte for byte what they were. `images`
 * (issue #1405, PI_REQUEST_IMAGES) offers a detail's images, beside those fields only.
 * `state.summary` and `state.request` are read only by `writeApprovalFile`, at a completed `awaiting-approval` exit.
 */
export function createRequestApproval(gates, { request = null, images = false } = {}) {
	const imagesOffered = request !== null && images === true;
	const state = { called: false, approval: null, summary: null, request: null };
	const parameters = { type: "object", properties: { action: { type: "string", enum: gates }, summary: { type: "string", maxLength: 16384 }, ...(request !== null ? requestProperties({ kind: "approval", images: imagesOffered }) : {}) }, required: ["action", "summary"], additionalProperties: false };
	return { state, factories: [{ name: APPROVAL_FACTORY, factory(api) {
		registerExact(api, {
			name: APPROVAL_TOOL,
			label: "request approval",
			description: request === null ? APPROVAL_DESCRIPTION : imagesOffered ? `${APPROVAL_REQUEST_DESCRIPTION} ${REQUEST_IMAGE_WORDS}` : APPROVAL_REQUEST_DESCRIPTION,
			parameters,
			async execute(toolCallId, args) {
				if (!args || !gates.includes(args.action) || typeof args.summary !== "string" || args.summary.length > 16384 || typeof toolCallId !== "string" || !CALL_ID.test(toolCallId)) return { content: [{ type: "text", text: "The requested action is not a declared approval gate." }], isError: true };
				// Issue #1238: every broken bound at once, and nothing parks; the run can call again.
				if (request !== null) {
					// The summary is kept as the request's private copy, which the worker reads only well formed: a lone surrogate
					// is refused here, with the fields' sentences, rather than costing the whole copy at the park.
					const problems = [...(typeof args.summary.isWellFormed === "function" && !args.summary.isWellFormed() ? ["summary is not well formed."] : []), ...requestFieldProblems(args, { kind: "approval", forge: request, images: imagesOffered })];
					if (problems.length > 0) return { content: [{ type: "text", text: requestRefusalText(problems) }], isError: true };
					state.summary = args.summary;
					state.request = pickRequestFields(args, { kind: "approval" });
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
	const text = approvalFileText({ action: approval.action, toolCallId: approval.toolCallId, summary: state.summary, request: state.request });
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
