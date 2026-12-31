/**
 * REQ-AWAIT-INPUT (issue #625): the one tool a job armed with `run.awaitInput` can end its run with.
 *
 * The agent posts its question on the issue or pull request itself, with the forge CLI it already uses for
 * every other comment, then calls this tool. The tool returns `terminate: true`, so pi ends the loop after
 * the round without another model request (pi-agent-core 1.1.0 agent-loop.js:167), and the runner exits 0 as
 * `awaiting-input`. Exit 0 is the point: only a completed run promotes its transcript (REQ-RESUMABLE-SESSION),
 * and the next run on this key resumes from it with the human's reply. Nothing waits in the container
 * (DES-SANDBOX-IS-A-FRESH-CONTAINER, DES-AWAIT-INPUT-ENDS-THE-JOB).
 *
 * TWO MODES (issue #917, REQ-QUESTION-LIFECYCLE). `resume` is the above. `fresh` keeps no transcript: the run ends
 * completed and the person's answer starts a new job of the same trigger, with the question and the answer in its
 * event file. That is the mode a flow holding a credential asks in, since `run.resume` is refused beside a secret.
 * The call names its question (`key`), picks the words the console shows (`cue`, a closed list), says how it may be
 * answered (`options`) and hands over a private copy of the question (`question`, required in fresh mode, the only
 * thing the next run will know of it). `withdraw_question` says an earlier question of this item and flow is no
 * longer needed; it does not end the run.
 *
 * The question never rides the exit line. It is model text, and the exit line feeds the PII-free run record. At a
 * completed exit the runner writes the ask and the withdrawals to `question.json` beside the session file (the
 * per-job folder every venue brings back), and only that file's digest, `askDigest`, rides the SIGNED exit line, so
 * the worker reads the file only when the runner it started wrote it (a file the agent planted has no signed digest).
 * The worker scrubs the copy with the job's secret redactor and keeps it privately; the console shows fixed words.
 *
 * An inline extension, like the job's MCP (mcp.mjs), so it reaches the session through the loader's
 * `extensionFactories` and no new createAgentSession option (INT-SDK-SESSION-OPTIONS stays exact). Both names are
 * reserved: another extension that registers a tool of either name would answer the call the job ends on (or the
 * withdrawal the worker reads), so run-job refuses that before the prompt (awaitInputShadow) and the tool_call hook
 * blocks it after. Neither is on the job's MCP (DES-MCP-OPERATOR-ONLY): the reserved name, `terminate` and the signed
 * exit line are what make an ask the worker can trust.
 */

import { dirname, join } from "node:path";
import { unlinkSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { registerExact } from "./exact-arguments.mjs";
import { askDigestOf, normalizeAsk, QUESTION_CHOICE_KEY_RE, QUESTION_CHOICE_LABEL_MAX, QUESTION_CHOICES_MAX, QUESTION_CHOICES_MIN, QUESTION_CUES, QUESTION_FILE, QUESTION_KEY_RE, QUESTION_OPTIONS, QUESTION_TEXT_MAX, QUESTION_TODO_CUE, QUESTION_TODO_OPTIONS, QUESTION_WITHDRAW_MAX, questionFileText } from "./question-contract.mjs";
import { pickRequestFields, questionSetText, REQUEST_FIELDS, REQUEST_LOCAL_KIND, requestFieldProblems } from "./request-contract.mjs";
import { REQUEST_SETTLED_LOCAL_WORDS, REQUEST_SETTLED_WORDS, settledAlready, settledRefusalText } from "./settled.mjs";
import { REQUEST_EGRESS_WORDS, REQUEST_FIELD_WORDS, REQUEST_IMAGE_WORDS, REQUEST_TABLE_WORDS, REQUEST_PHOTO_WORDS, REQUEST_QUESTIONS_LOCAL_WORDS, REQUEST_QUESTIONS_WORDS, REQUEST_READ_WORDS, REQUEST_STEPS_WORDS, REQUEST_SUMMARY_WORDS, REQUEST_TODO_LOCAL_WORDS, REQUEST_TODO_WORDS, REQUEST_TRIED_LOCAL_WORDS, REQUEST_TRIED_WORDS, requestProperties, requestRefusalText } from "./request-fields.mjs";

export const AWAIT_INPUT_TOOL = "await_human_input";
export const WITHDRAW_QUESTION_TOOL = "withdraw_question";
export const AWAIT_INPUT_FACTORY = "job-await-input";
// The exit reason of a parked run lives in outcome.mjs (AWAITING_INPUT), one spelling, beside the other reasons.

const OURS = `<inline:${AWAIT_INPUT_FACTORY}>`;
const RESERVED = Object.freeze([AWAIT_INPUT_TOOL, WITHDRAW_QUESTION_TOOL]);
const COMMENT_ID = "^(?:[1-9][0-9]{0,19}|[a-fA-F0-9-]{36})$";

const NAMING = [
	"Name the question with key (lower case letters, digits and dashes): asking again under the same key updates the",
	"question already open rather than adding another. Pick the words the console shows with cue: input, decision,",
	"owner-decision or information.",
].join(" ");
const COMMENT_ID_WORDS = "If your forge returned the posted comment's id, supply questionCommentId so an answer rule can verify that exact question. Never supply a URL or a guessed id.";
const SHARED = [
	NAMING,
	"Say how it may be answered with options: free-text, or approve-decline when only",
	"/approve or /decline [reason] answers it.",
	COMMENT_ID_WORDS,
].join(" ");
// Issue #1165: the same words with the third option, offered only when the worker reads a `choice` question
// (PI_QUESTION_CHOICE=1). Without it the tool says exactly what it said before the option existed.
const SHARED_CHOICE = [
	NAMING,
	"Say how it may be answered with options: free-text; approve-decline when only /approve or /decline [reason]",
	`answers it; or choice when one of ${QUESTION_CHOICES_MIN} to ${QUESTION_CHOICES_MAX} named choices answers it, listed in choices, each a key`,
	`(lower case letters, digits and dashes, 24 at most) and a label of one line (${QUESTION_CHOICE_LABEL_MAX} characters at most).`,
	"A person answers a choice with a button in the console, with a comment of /choose and the key, or in their own words, so name",
	"each choice's key in the question you post.",
	COMMENT_ID_WORDS,
].join(" ");

const HEAD = [
	"End this run and wait for a person's answer. Use it only when you cannot go on without a decision or",
	"information that only a person can give. First post your question as a comment on the issue or pull request",
	"you are working on, with the forge CLI this job uses, so the person sees it. Then call this tool on its own,",
].join(" ");
const MODE_WORDS = Object.freeze({
	resume: [
		"as the only tool call in your message. The run ends after it; your work so far is kept, and the next run",
		"continues from here with the person's reply. You may pass a private copy of the question in question.",
	].join(" "),
	fresh: [
		"as the only tool call in your message, with the question in question. The run ends after it and nothing of",
		"this conversation is kept: when the person answers, a new run of this same flow starts from the beginning,",
		"with your question and the answer in /job/event.json under question. So write the question so it can be read",
		"on its own.",
	].join(" "),
});

/** The tool's description per mode. Exported so a test pins what each mode tells the model, word for word. */
export const AWAIT_INPUT_DESCRIPTIONS = Object.freeze({
	resume: [HEAD, MODE_WORDS.resume, SHARED].join(" "),
	fresh: [HEAD, MODE_WORDS.fresh, SHARED].join(" "),
});
/** The same per mode when the `choice` option is offered (issue #1165). */
export const AWAIT_INPUT_CHOICE_DESCRIPTIONS = Object.freeze({
	resume: [HEAD, MODE_WORDS.resume, SHARED_CHOICE].join(" "),
	fresh: [HEAD, MODE_WORDS.fresh, SHARED_CHOICE].join(" "),
});
/**
 * The same per mode when the request fields are offered too (issue #1238, PI_REQUEST_FIELDS, which a worker writes only
 * beside PI_QUESTION_CHOICE): the question explains itself, and the fields say how urgent it is, what it blocks, what
 * each choice does and which answer the agent recommends.
 */
const ON_ITS_OWN = "Write the question so it explains the request on its own.";
export const AWAIT_INPUT_REQUEST_DESCRIPTIONS = Object.freeze({
	resume: [HEAD, MODE_WORDS.resume, SHARED_CHOICE, ON_ITS_OWN, REQUEST_FIELD_WORDS].join(" "),
	fresh: [HEAD, MODE_WORDS.fresh, SHARED_CHOICE, ON_ITS_OWN, REQUEST_FIELD_WORDS].join(" "),
});
/** The same with a question's summary offered too (issue #1356, PI_REQUEST_SUMMARY, written only beside PI_REQUEST_FIELDS). */
export const AWAIT_INPUT_SUMMARY_DESCRIPTIONS = Object.freeze({
	resume: [AWAIT_INPUT_REQUEST_DESCRIPTIONS.resume, REQUEST_SUMMARY_WORDS].join(" "),
	fresh: [AWAIT_INPUT_REQUEST_DESCRIPTIONS.fresh, REQUEST_SUMMARY_WORDS].join(" "),
});

/**
 * What the tool says to a task on a folder (issue #1474): such a task has no issue and no forge CLI, so nothing is posted, a person
 * reads and answers the question on the task's own page, and the next run gets a new copy of the folder with this run's change in
 * it. Fresh mode alone, and only with the request fields, which every worker that arms such a task offers.
 */
export const AWAIT_INPUT_LOCAL_DESCRIPTION = [
	"End this run and wait for a person's answer. Use it only when you cannot go on without a decision or",
	"information that only a person can give. Post nothing anywhere: the person reads your question on this task's own page",
	"in the operator console, and answers it there. Call this tool on its own,",
	"as the only tool call in your message, with the question in question. The run ends after it and nothing of",
	"this conversation is kept: when the person answers, a new run of this same task starts from the beginning, on a new copy of",
	"the folder that holds what you changed so far, with your question and the answer in /job/event.json under question. What git",
	"ignores, such as installed packages, is not in that copy. So write the question so it can be read on its own.",
	NAMING,
	"Say how it may be answered with options: free-text; approve-decline when a person approves or declines it;",
	`or choice when one of ${QUESTION_CHOICES_MIN} to ${QUESTION_CHOICES_MAX} named choices answers it, listed in choices, each a key`,
	`(lower case letters, digits and dashes, 24 at most) and a label of one line (${QUESTION_CHOICE_LABEL_MAX} characters at most).`,
	"A person answers a choice with a button, or in their own words.",
	REQUEST_FIELD_WORDS,
	REQUEST_SUMMARY_WORDS,
].join(" ");

/**
 * Added when the job may wait paused (issue #1567): the call may then come back with the answer, so the words above, which say
 * the run ends, are not the whole of it. Both ends are named, since which one it is depends on when a person answers.
 */
export const AWAIT_INPUT_PAUSE_WORDS = [
	"This job may also wait where it is: when a person answers in time, this call returns with the answer and you go on in",
	"this same conversation, with your files as they are. Call it on its own, with no other tool in the same message, or it cannot wait.",
].join(" ");

/** The withdraw tool's words for a task on a folder (issue #1474). */
export const WITHDRAW_QUESTION_LOCAL_DESCRIPTION = [
	"Say that this task no longer needs a question an earlier run asked with await_human_input under key. It does not end the",
	"run, and it takes effect only when this run ends normally. Asking again under the same key needs no withdrawal.",
].join(" ");

export const WITHDRAW_QUESTION_DESCRIPTION = [
	"Say that this issue or pull request no longer needs a question an earlier run asked with await_human_input under",
	"key (for example the change it asked about was fixed). It does not end the run, and it takes effect only when",
	"this run ends normally. Withdraw only a question this flow asked; asking again under the same key needs no",
	"withdrawal.",
].join(" ");

/**
 * The options the tool offers: every one, but `choice` when the worker does not read it (issue #1165) and `todo` when it does
 * not read a To do (issue #1470), whose cue goes with it.
 */
const offeredOptions = (choice, todo) => QUESTION_OPTIONS.filter((option) => (choice || option !== "choice") && (todo || option !== QUESTION_TODO_OPTIONS));
const offeredCues = (todo) => QUESTION_CUES.filter((cue) => todo || cue !== QUESTION_TODO_CUE);

/**
 * The tool's parameters. Exported so a test compares them, byte for byte, with and without the `choice` option. With the
 * request fields (issue #1238, which come only with `choice`) the six fields join, and `choices` takes their form: types
 * only, an effect beside each label, every bound judged in `execute` so a refusal names them all. `images` (issue #1405)
 * joins a detail's images to them. `todo` (issue #1470) joins a To do: its cue, its options and its object. `questions` (issue
 * #1566) joins a set, whose text the runner writes, so `question` is then judged in `execute` and no longer required here.
 * `photo` (issue #1475) joins a photo to what a To do's report may ask for. `local` (issue #1474) is the project of a task on a folder.
 * `settled` (issue #1568) joins `changed`, on a question and on one of a set. `steps` (issue #1743) lets a To do's step be an object. `tried` (issue #1745)
 * joins what the run tried first, and lets a To do name a site and say what changed.
 */
export function parametersFor(mode, { choice = false, request = false, summary = false, images = false, todo = false, photo = false, local = null, questions = false, settled = false, egress = false, read = false, steps = false, tried = false, tables = false, forge = null } = {}) {
	if (request === true) {
		const base = parametersFor(questions === true ? "resume" : mode, { choice: true });
		const { question, ...rest } = base.properties;
		// Issue #1474: a task on a folder posts no comment, so there is no comment's id to give.
		if (local !== null) delete rest.questionCommentId;
		const asks = todo === true ? { cue: { type: "string", enum: offeredCues(true) }, options: { type: "string", enum: offeredOptions(true, true) } } : {};
		return { ...base, properties: { ...rest, ...asks, ...requestProperties({ kind: "question", summary: summary === true, images: images === true, todo: todo === true, photo: photo === true, local, questions: questions === true, settled: settled === true, egress: egress === true, read: read === true, steps: steps === true, tried: tried === true, tables: tables === true, forge }), question } };
	}
	return {
		type: "object",
		properties: {
			questionCommentId: { type: "string", pattern: COMMENT_ID },
			key: { type: "string", pattern: QUESTION_KEY_RE.source },
			cue: { type: "string", enum: offeredCues(false) },
			options: { type: "string", enum: offeredOptions(choice, false) },
			...(choice
				? {
						choices: {
							type: "array",
							minItems: QUESTION_CHOICES_MIN,
							maxItems: QUESTION_CHOICES_MAX,
							items: {
								type: "object",
								properties: { key: { type: "string", pattern: QUESTION_CHOICE_KEY_RE.source }, label: { type: "string", minLength: 1, maxLength: QUESTION_CHOICE_LABEL_MAX } },
								required: ["key", "label"],
								additionalProperties: false,
							},
						},
					}
				: {}),
			question: { type: "string", minLength: 1, maxLength: QUESTION_TEXT_MAX },
		},
		...(mode === "fresh" ? { required: ["question"] } : {}),
		additionalProperties: false,
	};
}

const refusal = (text) => ({ content: [{ type: "text", text }], details: {}, isError: true });

/**
 * The factory to hand the loader, and the flag run-job reads at exit. `state.called` says the tool ran; whether
 * the run actually ENDED on it is the terminal's to say (parkedTerminal), because a call batched with a tool
 * that does not terminate leaves pi's loop running. `state.ask` is the last call's normalized arguments and
 * `state.withdraw` the keys withdrawn, both read only by `writeQuestionFile` at a completed exit.
 */
export function createAwaitInput({ sessionFile = null, mode = "resume", choice = false, request = null, summary = false, images = false, todo = false, photo = false, questions = false, settled = null, egress = false, read = false, steps = false, tried = false, tables = false, pause = null, writeFile = writeFileSync } = {}) {
	// Issue #1238: `request` is the forge the request fields are judged against, offered only beside `choice`.
	const forge = request !== null && choice === true ? request : null;
	// Issue #1356: a question's summary, offered only beside the request fields.
	const summaryOffered = forge !== null && summary === true;
	// Issue #1405: a detail's images, offered only beside the request fields.
	const imagesOffered = forge !== null && images === true;
	// Issue #1470: a To do, offered only beside the request fields.
	const todoOffered = forge !== null && todo === true;
	// Issue #1475: a photo in its report, offered only beside a To do.
	const photoOffered = todoOffered && photo === true;
	// Issue #1474: the project of a task on a folder, which posts nothing on any forge, or null.
	const local = forge?.kind === REQUEST_LOCAL_KIND ? forge.repo : null;
	// Issue #1566: a set of questions, offered only beside the request fields.
	const questionsOffered = forge !== null && questions === true;
	// Issue #1568: what people settled on this item, `readSettled`'s list, or null where the worker reads no `changed`.
	const settledOffered = forge !== null && Array.isArray(settled);
	// Issue #1416: hosts to reach, offered only beside the request fields.
	const egressOffered = forge !== null && egress === true;
	// Issue #1706: the files a question rests on, offered only beside the request fields.
	const readOffered = forge !== null && read === true;
	// Issue #1743: a step that holds its command, page or message, offered only beside a To do.
	const stepsOffered = todoOffered && steps === true;
	const triedOffered = todoOffered && tried === true;
	// Issue #1704: a table in a detail, offered only beside the request fields.
	const tablesOffered = forge !== null && tables === true;
	const offered = offeredOptions(choice === true, todoOffered);
	const cues = offeredCues(todoOffered);
	// `pause` (issue #1567, question-wait.mjs): the call's own wait, or null on a job that ends when it asks. `pauseSkipped` is
	// why the last question of a job that may wait ended the run instead.
	const state = { called: false, questionRefDigest: null, ask: null, withdraw: [], pauseSkipped: null };
	const factories = [
		{
			name: AWAIT_INPUT_FACTORY,
			factory: (api) => {
				registerExact(api, {
					name: AWAIT_INPUT_TOOL,
					label: "await human input",
					description: `${local !== null ? AWAIT_INPUT_LOCAL_DESCRIPTION : (summaryOffered ? AWAIT_INPUT_SUMMARY_DESCRIPTIONS : forge !== null ? AWAIT_INPUT_REQUEST_DESCRIPTIONS : choice === true ? AWAIT_INPUT_CHOICE_DESCRIPTIONS : AWAIT_INPUT_DESCRIPTIONS)[mode] ?? AWAIT_INPUT_DESCRIPTIONS.resume}${imagesOffered ? ` ${REQUEST_IMAGE_WORDS}` : ""}${tablesOffered ? ` ${REQUEST_TABLE_WORDS}` : ""}${questionsOffered ? ` ${local !== null ? REQUEST_QUESTIONS_LOCAL_WORDS : REQUEST_QUESTIONS_WORDS}` : ""}${settledOffered ? ` ${local !== null ? REQUEST_SETTLED_LOCAL_WORDS : REQUEST_SETTLED_WORDS}` : ""}${egressOffered ? ` ${REQUEST_EGRESS_WORDS}` : ""}${readOffered ? ` ${REQUEST_READ_WORDS}` : ""}${todoOffered ? ` ${local !== null ? REQUEST_TODO_LOCAL_WORDS : REQUEST_TODO_WORDS}` : ""}${photoOffered ? ` ${REQUEST_PHOTO_WORDS}` : ""}${stepsOffered ? ` ${REQUEST_STEPS_WORDS}` : ""}${triedOffered ? ` ${egressOffered ? REQUEST_TRIED_WORDS : REQUEST_TRIED_LOCAL_WORDS}` : ""}${pause !== null ? ` ${AWAIT_INPUT_PAUSE_WORDS}` : ""}`,
					promptSnippet: local !== null ? "end the run and wait for a person's answer to a question" : "end the run and wait for a person's answer to a question you posted",
					parameters: parametersFor(mode, { choice: choice === true, request: forge !== null, summary: summaryOffered, images: imagesOffered, todo: todoOffered, photo: photoOffered, local, questions: questionsOffered, settled: settledOffered, egress: egressOffered, read: readOffered, steps: stepsOffered, tried: triedOffered, tables: tablesOffered, forge }),
					async execute(callId, args = {}, signal = undefined) {
						// Issue #1238: every bound of the request fields at once, a choice's own bounds among them, before anything
						// else is judged; then the ask without them (its choices as `{ key, label }`, the rule older readers hold).
						let fields = null;
						// Issue #1356: a summary this worker does not read is refused here too, not only by the tool's schema, which pi
						// judges first: sent to a worker of an earlier release it would park a question nobody sees.
						if (forge !== null && !summaryOffered && args !== null && typeof args === "object" && Object.hasOwn(args, "summary")) return refusal(requestRefusalText(["summary is not offered here: leave it out."]));
						if (forge !== null && args !== null && typeof args === "object" && !Array.isArray(args)) {
							// Issue #1470: a To do this worker does not read is refused here too, for the summary's reason; and its cue and
							// options one without the other, beside every other broken bound.
							if (!todoOffered && (args.todo !== undefined || args.cue === QUESTION_TODO_CUE || args.options === QUESTION_TODO_OPTIONS)) return refusal(requestRefusalText(["a To do is not offered here: ask a question."]));
							// Issue #1566: a set this worker does not read is refused here too, for the summary's reason; and the set's own text
							// is the runner's to write, so one beside it is refused with every other broken bound.
							if (!questionsOffered && args.questions !== undefined) return refusal(requestRefusalText(["a set of questions is not offered here: ask one question."]));
							// Issue #1568: what changed, to a worker that does not read it, is refused for the summary's reason.
							if (!settledOffered && (args.changed !== undefined || (Array.isArray(args.questions) && args.questions.some((q) => q?.changed !== undefined)))) return refusal(requestRefusalText(["changed is not offered here: leave it out."]));
							// Issue #1416: hosts, to a worker that does not read them, are refused for the summary's reason.
							if (!egressOffered && args.egressHosts !== undefined) return refusal(requestRefusalText(["egressHosts is not offered here: leave it out."]));
							// Issue #1706: what it rests on, to a worker that does not read it, is refused for the summary's reason.
							if (!readOffered && args.read !== undefined) return refusal(requestRefusalText(["read is not offered here: leave it out."]));
							const alone = args.questions === undefined || args.question === undefined || args.question === null;
							const paired = (args.cue === QUESTION_TODO_CUE) === (args.options === QUESTION_TODO_OPTIONS);
							const worded = args.options !== QUESTION_TODO_OPTIONS || (args.question !== undefined && args.question !== null);
							const problems = [...(paired ? [] : [`cue ${QUESTION_TODO_CUE} comes with options ${QUESTION_TODO_OPTIONS}, and only with it.`]), ...(worded ? [] : ["question is missing: say what a person needs to do."]), ...(alone ? [] : ["question is written from questions: leave it out."]), ...requestFieldProblems(args, { kind: "question", options: args.options ?? "free-text", forge, images: imagesOffered, photo: photoOffered, steps: stepsOffered, tried: triedOffered, tables: tablesOffered })];
							if (problems.length > 0) return refusal(requestRefusalText(problems));
							fields = pickRequestFields(args, { kind: "question" });
							// The summary rides the request fields, never the ask (issue #1356); the schema refuses it where it is not offered.
							const plain = Object.fromEntries(Object.entries(args).filter(([key]) => (!REQUEST_FIELDS.includes(key) && key !== "summary" && key !== "changed" && key !== "todo" && key !== "questions" && key !== "egressHosts" && key !== "read") || key === "choices"));
							if (Array.isArray(plain.choices)) plain.choices = plain.choices.map(({ key, label }) => ({ key, label }));
							if (fields?.questions !== undefined) plain.question = questionSetText(fields.questions);
							args = plain;
						}
						const normalized = normalizeAsk(args ?? {}, { requireQuestion: mode === "fresh" });
						// An option the worker does not read is refused as any option outside the list is (issue #1165).
						const ask = normalized !== null && offered.includes(normalized.options) && cues.includes(normalized.cue) ? normalized : null;
						if (ask === null) {
							if (args?.questionCommentId !== undefined && !new RegExp(COMMENT_ID).test(String(args.questionCommentId))) return refusal("The question comment id is invalid; post the question first and supply its actual forge id.");
							if (mode === "fresh" && (args?.question === undefined || args.question === null)) return refusal("This run keeps no conversation, so pass the question in question: the next run knows only what it says.");
							const choiceWords = choice === true ? `, choices comes with options choice and only with it (${QUESTION_CHOICES_MIN} to ${QUESTION_CHOICES_MAX}, each a distinct key and a label of one line, ${QUESTION_CHOICE_LABEL_MAX} characters at most)` : "";
							return refusal(`The arguments are invalid: key is lower case letters, digits and dashes (48 at most), cue is one of ${cues.join(", ")}, options is one of ${offered.join(", ")}${choiceWords}, and question is 1 to ${QUESTION_TEXT_MAX} characters.`);
						}
						// Issue #1568: judged last, over a call that would park: nothing a person settled on this item is put to them again,
						// unless the call says what changed. A To do is an act and no question, so it is never one of these.
						if (settledOffered && (triedOffered || ask.options !== QUESTION_TODO_OPTIONS)) {
							const found = settledAlready(settled, { key: ask.key, question: ask.question ?? "", changed: fields?.changed, questions: fields?.questions ?? null, todo: ask.options === QUESTION_TODO_OPTIONS });
							if (found.length > 0) return refusal(settledRefusalText(found));
						}
						state.questionRefDigest = null;
						// The answer rule's receipt (issue #625) belongs to a saved conversation, so only resume mode writes it.
						if (ask.questionCommentId !== undefined && sessionFile && mode === "resume") {
							const ref = JSON.stringify({ version: 1, commentId: ask.questionCommentId });
							writeFile(join(dirname(sessionFile), "question-ref.json"), ref, { mode: 0o600 });
							state.questionRefDigest = createHash("sha256").update(ref).digest("hex");
						}
						state.ask = fields !== null ? { ...ask, request: fields } : ask;
						state.called = true;
						// Issue #1567: wait here for the answer. `called` stays set meanwhile, so nothing is handed to a run that waits.
						// Answered, the question is behind the run: a later question starts from nothing, and an end after it is no park.
						if (pause !== null) {
							const waited = await pause({ toolCallId: callId, signal });
							if (waited.skipped === undefined) {
								Object.assign(state, { called: false, questionRefDigest: null, ask: null, withdraw: [] });
								return { content: [{ type: "text", text: waited.text }], details: {} };
							}
							state.pauseSkipped = waited.skipped;
						}
						return {
							content: [{ type: "text", text: mode === "fresh" ? local !== null ? "The run ends here. A new run of this task starts with the question and the person's answer." : "The run ends here. A new run of this flow starts with the question and the person's answer." : "The run ends here. The next run continues from this point with the reply." }],
							details: {},
							terminate: true,
						};
					},
				});
				registerExact(api, {
					name: WITHDRAW_QUESTION_TOOL,
					label: "withdraw question",
					description: local !== null ? WITHDRAW_QUESTION_LOCAL_DESCRIPTION : WITHDRAW_QUESTION_DESCRIPTION,
					promptSnippet: local !== null ? "say an earlier question of this task is no longer needed" : "say an earlier question of this issue or pull request is no longer needed",
					parameters: { type: "object", properties: { key: { type: "string", pattern: QUESTION_KEY_RE.source } }, required: ["key"], additionalProperties: false },
					async execute(_id, args = {}) {
						if (args === null || typeof args !== "object" || Object.keys(args).some((k) => k !== "key") || typeof args.key !== "string" || !QUESTION_KEY_RE.test(args.key)) return refusal("The key is invalid: lower case letters, digits and dashes, 48 at most.");
						if (!state.withdraw.includes(args.key)) {
							if (state.withdraw.length >= QUESTION_WITHDRAW_MAX) return refusal(`One run withdraws at most ${QUESTION_WITHDRAW_MAX} questions.`);
							state.withdraw.push(args.key);
						}
						return { content: [{ type: "text", text: `Noted. The question under ${args.key} is withdrawn when this run ends normally.` }], details: {} };
					},
				});
				// Held at every call, not only at the pre-prompt check: an extension that registers either name later (from a
				// timer, say) is refused its call rather than ending the job, or withdrawing a question, in our name.
				api.on("tool_call", (event) => {
					if (!RESERVED.includes(event.toolName)) return undefined;
					const tool = api.getAllTools().find((candidate) => candidate.name === event.toolName);
					if (tool && tool.sourceInfo?.path !== OURS) return { block: true, reason: `${event.toolName} is the job's own tool, and another extension registered it` };
					return undefined;
				});
			},
		},
	];
	return { factories, state };
}

/** A reserved name, when an extension other than ours registered it, else null. mcpShadow's shape. */
export function awaitInputShadow(tools) {
	for (const tool of tools) if (RESERVED.includes(tool.name) && tool.sourceInfo?.path !== OURS) return tool.name;
	return null;
}

/** Whether the run ended on this tool's own successful result: the only shape that parks. */
export function parkedTerminal(terminal) {
	return terminal?.role === "toolResult" && terminal.toolName === AWAIT_INPUT_TOOL && terminal.isError !== true;
}

/**
 * At a COMPLETED exit only: write `question.json` beside the session file and answer its digest for the signed exit
 * line, or null when there is nothing to hand over (no park and no withdrawal) or the file could not be written. The
 * ask rides only when the run ended on the tool (`parked`): a call batched with a tool that kept the loop going asked
 * nothing. Any file already at the path is removed first and the new one created exclusively (`wx`), so a link the
 * agent planted there is never written through. A failure is the caller's to log; the run's exit is unchanged.
 */
export function writeQuestionFile({ sessionFile, state, parked, writeFile = writeFileSync, unlink = unlinkSync } = {}) {
	if (!sessionFile || !state) return null;
	const ask = parked && state.ask ? state.ask : null;
	if (ask === null && state.withdraw.length === 0) return null;
	const path = join(dirname(sessionFile), QUESTION_FILE);
	const text = questionFileText({ ask, withdraw: state.withdraw });
	try {
		unlink(path);
	} catch (error) {
		if (error?.code !== "ENOENT") throw error;
	}
	writeFile(path, text, { mode: 0o600, flag: "wx" });
	return askDigestOf(text);
}
