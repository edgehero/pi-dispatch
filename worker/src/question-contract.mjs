/**
 * The question contract (issue #917, INT-QUESTION-STATE-CONTRACT): the closed words a skill may use when it asks a person
 * something through `await_human_input`, and the file the job's runner hands them to the worker in.
 *
 * TWO COPIES, BYTE FOR BYTE: `worker/src/question-contract.mjs` and `image/runner/src/question-contract.mjs`. The worker
 * and the runner live on different hosts at run time and neither can import the other, so the copy is forced; a test
 * (`worker/test/question-contract.test.mjs`) holds the two files identical, the job layout's rule. A leaf on purpose: it
 * imports nothing but `node:crypto` and the request contract (`./request-contract.mjs`, a leaf both trees carry too), so
 * both trees can carry it as it is, and the console reads the cue words from it.
 *
 * WHY CLOSED WORDS. What the console shows for a question (its cue, "Awaiting owner decision") is fixed per cue here, so
 * no model text ever reaches a console surface: a skill picks one of these cues, never a sentence. The question itself is
 * model text, kept private (a scrubbed copy in the worker's store, shown escaped to an operator on the run page only),
 * and so is a choice's label (issue #1165: an operator's buttons and run page show it escaped, a viewer never).
 *
 * A TO DO (issue #1470) is the question whose cue is `action` and whose options are `todo`, the two together and never one
 * alone: something only a person can do outside pi-dispatch. It is settled by a person's report, never by a forge comment.
 */
import { createHash } from "node:crypto";
import { requestWireProblems } from "./request-contract.mjs";

/** The dedup key a skill names its question by: one record per item, flow and key. */
export const QUESTION_KEY_RE = /^[a-z][a-z0-9-]{0,47}$/;
export const QUESTION_DEFAULT_KEY = "default";

/**
 * The closed cue list, and the fixed words each one shows. The first is the default. A member added here is a value an older
 * build refuses in the question record, as a new option is, so it needs a record version rule (`QUESTION_CUE_VERSIONS`).
 */
export const QUESTION_CUES = Object.freeze(["input", "decision", "owner-decision", "information", "action"]);
export const QUESTION_CUE_WORDS = Object.freeze({
	input: "Awaiting input",
	decision: "Awaiting decision",
	"owner-decision": "Awaiting owner decision",
	information: "Awaiting information",
	action: "To do",
});
export const QUESTION_DEFAULT_CUE = "input";

/**
 * How a person answers: any text, only `/approve` and `/decline [reason]`, one of the question's named choices
 * (`/choose <key>`, issue #1165), or the report of a To do (issue #1470). The first is the default. A member added here is a value an older build refuses in the
 * question record, so it needs a record version rule (`questionRecordVersionFor`, DES-STORE-VERSION-WHEN-NEEDED).
 */
export const QUESTION_OPTIONS = Object.freeze(["free-text", "approve-decline", "choice", "todo"]);
export const QUESTION_DEFAULT_OPTIONS = "free-text";
/** Issue #1470: the cue and the options of a To do. Each comes with the other and only with it. */
export const QUESTION_TODO_CUE = "action";
export const QUESTION_TODO_OPTIONS = "todo";

/**
 * A `choice` question's named choices (issue #1165): 2 to 4, each a key a person answers with (`/choose <key>`, or the
 * console's button) and a label of one line. The label is model text, kept private like the question; the key is what
 * binds. Widening any bound is a value an older build refuses, so it needs a record version rule too.
 */
export const QUESTION_CHOICE_KEY_RE = /^[a-z][a-z0-9-]{0,23}$/;
export const QUESTION_CHOICES_MIN = 2;
export const QUESTION_CHOICES_MAX = 4;
export const QUESTION_CHOICE_LABEL_MAX = 40;

/** The question's private copy, in characters, and the most keys one run may withdraw. */
export const QUESTION_TEXT_MAX = 4000;
export const QUESTION_WITHDRAW_MAX = 8;

/** The two modes `run.awaitInput` arms, by the value of `PI_AWAIT_INPUT`: `1` resumes a saved conversation, `fresh` starts a new job. */
export const QUESTION_MODES = Object.freeze(["resume", "fresh"]);
export const AWAIT_INPUT_ENV_VALUES = Object.freeze({ resume: "1", fresh: "fresh" });

/**
 * The file the runner writes beside its session file at a completed exit, and the most bytes the worker reads of it.
 * Issue #1238 raised the bound from 65,536 to fit an ask's request fields (up to some 49,000 characters of model text
 * since issue #1356's summary);
 * only a worker that reads them is sent them (PI_REQUEST_FIELDS), so no older worker meets a larger file.
 */
export const QUESTION_FILE = "question.json";
export const QUESTION_FILE_VERSION = 1;
export const QUESTION_FILE_MAX_BYTES = 262144;

const COMMENT_ID_RE = /^(?:[1-9][0-9]{0,19}|[a-fA-F0-9-]{36})$/;
// A label is one line a button shows: no control character, no line or paragraph separator, no bidirectional override.
const LABEL_REFUSED_RE = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/u;
const has = (list, value) => typeof value === "string" && list.includes(value);

/** The words a cue shows, or null for one outside the list (a newer release's cue reads as unknown, never as text). */
export function questionCueWords(cue) {
	return Object.hasOwn(QUESTION_CUE_WORDS, cue ?? "") ? QUESTION_CUE_WORDS[cue] : null;
}

/** Whether `text` is a question copy the contract keeps: a string of 1 to QUESTION_TEXT_MAX characters, well formed. */
export function questionTextValid(text) {
	return typeof text === "string" && text.trim() !== "" && text.length <= QUESTION_TEXT_MAX && (typeof text.isWellFormed !== "function" || text.isWellFormed());
}

/**
 * A choice's label, trimmed, or null when it is not one: 1 to QUESTION_CHOICE_LABEL_MAX characters once trimmed, on one
 * line, with no control or bidirectional character, well formed. Trimmed as the question is judged (blank is refused).
 */
export function questionChoiceLabel(label) {
	if (typeof label !== "string" || (typeof label.isWellFormed === "function" && !label.isWellFormed()) || LABEL_REFUSED_RE.test(label)) return null;
	const trimmed = label.trim();
	return trimmed !== "" && trimmed.length <= QUESTION_CHOICE_LABEL_MAX ? trimmed : null;
}

/**
 * A `choice` question's list, normalized: QUESTION_CHOICES_MIN to QUESTION_CHOICES_MAX `{ key, label }` with distinct
 * keys and each label trimmed, or null for anything else (another field in a choice, a key outside the pattern).
 */
export function normalizeChoices(list) {
	if (!Array.isArray(list) || list.length < QUESTION_CHOICES_MIN || list.length > QUESTION_CHOICES_MAX) return null;
	const out = [];
	for (const choice of list) {
		if (choice === null || typeof choice !== "object" || Array.isArray(choice) || Object.keys(choice).some((field) => field !== "key" && field !== "label")) return null;
		const label = questionChoiceLabel(choice.label);
		if (typeof choice.key !== "string" || !QUESTION_CHOICE_KEY_RE.test(choice.key) || label === null || out.some((c) => c.key === choice.key)) return null;
		out.push({ key: choice.key, label });
	}
	return out;
}

/**
 * One ask, normalized: `{ key, cue, options, choices?, question?, questionCommentId?, request? }` with each default filled
 * in, or null when any field is outside the contract or an unknown field is present. `question` is required when
 * `requireQuestion`. `choices` comes with `options: "choice"` and only with it (issue #1165).
 *
 * Issue #1470: cue `action` and options `todo` name a To do together, so an ask with one of them alone is refused; and its
 * question is required in either mode, since its text is all a To do must have.
 *
 * Issue #1238: `request` is the ask's request fields in the request contract's wire form (priority, blocks, each
 * choice's effect, a recommendation, details and links), offered only to a runner whose worker wrote
 * `PI_REQUEST_FIELDS`, so no older worker meets it. It is judged against the forge the job serves, `forge`
 * (`{ kind, base, repo }`): an ask that carries one with no forge to judge it by is refused.
 */
export function normalizeAsk(ask, { requireQuestion = false, forge = null } = {}) {
	if (ask === null || typeof ask !== "object" || Array.isArray(ask)) return null;
	if (Object.keys(ask).some((key) => !["key", "cue", "options", "choices", "question", "questionCommentId", "request"].includes(key))) return null;
	const key = ask.key ?? QUESTION_DEFAULT_KEY;
	const cue = ask.cue ?? QUESTION_DEFAULT_CUE;
	const options = ask.options ?? QUESTION_DEFAULT_OPTIONS;
	if (typeof key !== "string" || !QUESTION_KEY_RE.test(key) || !has(QUESTION_CUES, cue) || !has(QUESTION_OPTIONS, options)) return null;
	if ((cue === QUESTION_TODO_CUE) !== (options === QUESTION_TODO_OPTIONS)) return null;
	const choices = options === "choice" ? normalizeChoices(ask.choices) : null;
	if ((options === "choice") !== (choices !== null) || (options !== "choice" && ask.choices !== undefined)) return null;
	if (ask.question !== undefined && !questionTextValid(ask.question)) return null;
	if ((requireQuestion || options === QUESTION_TODO_OPTIONS) && ask.question === undefined) return null;
	if (ask.questionCommentId !== undefined && (typeof ask.questionCommentId !== "string" || !COMMENT_ID_RE.test(ask.questionCommentId))) return null;
	if (ask.request !== undefined && (forge === null || requestWireProblems(ask.request, { kind: "question", options, choices: choices ?? [], forge }).length > 0)) return null;
	return { key, cue, options, ...(choices !== null ? { choices } : {}), ...(ask.question !== undefined ? { question: ask.question } : {}), ...(ask.questionCommentId !== undefined ? { questionCommentId: ask.questionCommentId } : {}), ...(ask.request !== undefined ? { request: ask.request } : {}) };
}

/** The withdraw list, normalized (distinct, each a key, at most QUESTION_WITHDRAW_MAX), or null when it is not one. */
export function normalizeWithdraw(list) {
	if (!Array.isArray(list) || list.length > QUESTION_WITHDRAW_MAX) return null;
	if (list.some((key) => typeof key !== "string" || !QUESTION_KEY_RE.test(key)) || new Set(list).size !== list.length) return null;
	return [...list];
}

/** The file's text for an ask (or none) and a withdraw list. A key both asked and withdrawn stays asked. */
export function questionFileText({ ask = null, withdraw = [] } = {}) {
	const kept = withdraw.filter((key) => key !== ask?.key);
	return JSON.stringify({ version: QUESTION_FILE_VERSION, ...(ask ? { ask } : {}), withdraw: kept });
}

/** The digest the signed exit line carries for the file, `askDigest`: sha256 of its exact bytes, hex. */
export function askDigestOf(bytes) {
	return createHash("sha256").update(bytes).digest("hex");
}

/**
 * The file, parsed and held to the contract: `{ version, ask?, withdraw }`, or null for anything else (a newer version,
 * an unknown field, an ask outside the contract, a list that is not one). The worker reads it only after a verified
 * completed exit whose `askDigest` matches these bytes, and hands the job's `forge` to judge an ask's request fields by
 * (issue #1238).
 */
export function parseQuestionFile(text, { forge = null } = {}) {
	let doc;
	try {
		doc = JSON.parse(text);
	} catch {
		return null;
	}
	if (doc === null || typeof doc !== "object" || Array.isArray(doc) || doc.version !== QUESTION_FILE_VERSION) return null;
	if (Object.keys(doc).some((key) => !["version", "ask", "withdraw"].includes(key))) return null;
	const ask = doc.ask === undefined ? null : normalizeAsk(doc.ask, { forge });
	if (doc.ask !== undefined && ask === null) return null;
	const withdraw = normalizeWithdraw(doc.withdraw ?? []);
	if (withdraw === null || (ask !== null && withdraw.includes(ask.key))) return null;
	return { version: QUESTION_FILE_VERSION, ...(ask ? { ask } : {}), withdraw };
}
