/**
 * The request contract (issue #1238, epic #1232): the six optional fields an agent may send with `request_approval` or
 * `await_human_input` (priority, what the request blocks, named choices with what each does, a recommendation, details
 * and links), their bounds, and the sentence the agent reads for each bound it breaks.
 *
 * TWO COPIES, BYTE FOR BYTE: `worker/src/request-contract.mjs` and `image/runner/src/request-contract.mjs`, the question
 * contract's rule (`worker/test/request-contract.test.mjs` holds them identical). A leaf on purpose: it imports nothing,
 * so both trees carry it as it is, the question contract imports it, and the console reads the bounds from it.
 *
 * WHY EVERY BROKEN BOUND AT ONCE. The runner judges a call here, in the tool's `execute`, and never in the tool's JSON
 * Schema: pi holds a schema's lengths and patterns before `execute` runs and answers in its own words, one at a time. A
 * call that breaks any bound is refused whole, with one sentence per broken bound, and the run can call again; nothing
 * parks until a call passes. A field dropped silently would hide part of what the agent meant.
 *
 * WHY THE FORGE. A block names an item on the job's own forge (an issue, a pull or merge request, or a CI run), and a
 * link is https, or http only on a self hosted forge's own address. The worker hands the runner the forge it serves as
 * `{ kind, base, repo }` (`PI_REQUEST_FIELDS`), and judges the stored fields again with the same context before it keeps
 * them, so a ref can never point the reader somewhere the job's forge is not.
 *
 * Every text is model text: the worker scrubs it with the job's secret redactor and keeps it in the request's private
 * state, never in the run record, which gains only the priority and a few counts (`requestCounts`).
 *
 * WHY AN IMAGE IS A NAME (issue #1405). A detail may show images, each a file the attempt left in /artifacts, by its name
 * and never by an address: the console draws it from its own kept-file route, so nothing a model wrote is ever fetched.
 * Whether that file was kept and is an image is judged once it is, by the worker (`request-images.mjs`), never here.
 *
 * A SET (issue #1566) is several questions asked in one call and answered together: `questions`, on a free-text question
 * alone, sent only under PI_REQUEST_QUESTIONS. Its answer is one text, as a free-text question's is, so every store, forge
 * comment and older reader takes it as it is, and `questionSetText` writes the question's own text from the set.
 *
 * WHAT CHANGED (issue #1568) is one line, `changed`, on a question or on one of a set, sent only under PI_REQUEST_SETTLED: an
 * answer a person gave stays settled for its task, so a question on it is refused unless it says which fact behind that answer
 * changed, or what the answer left open. `questionLine` is the one reading of which question a text asks, for the worker that
 * keeps the answer and the runner that refuses the question.
 *
 * A TO DO (issue #1470) is a question for what only a person can do outside pi-dispatch. What it adds is one object, `todo`,
 * judged here like every field and sent only under PI_REQUEST_TODO. Its cost is two strings, an amount and a currency, and
 * the word that it is an estimate: never a number anything adds up. Its report may ask for a photo (issue #1475), under
 * PI_REQUEST_PHOTO alone, since a worker of an earlier release refuses a report with a part it does not know.
 *
 * HOSTS TO REACH (issue #1416) are one to four names in `egressHosts`, on one free-text question, sent only under
 * PI_REQUEST_EGRESS. They are asked for and nothing more: no answer opens one, whoever gives it. A person opens them from the request,
 * at the console, by a change of the automation's own list. `requestHostProblem` is `egress-names.mjs`'s rule for an allow, restated
 * because this file imports nothing (a test holds the two to one verdict).
 *
 * WHAT PI READ (issue #1706) is `read`: up to eight files a question rests on, each with what the run found there in a few words, sent
 * only under PI_REQUEST_READ. Model text like the rest: an operator reads it beside the question, and no record or log has any of it.
 *
 * A STEP A PERSON CAN DO WHERE IT STANDS (issue #1743). A To do's step is a line of text, or an object that holds the thing itself: the
 * whole command, the exact page, the whole message, or the small steps of work by hand, sent only under PI_REQUEST_STEPS. A command is
 * text for a person and nothing here or anywhere runs one, so it is held to what a person can read: a character nobody sees, one that
 * turns the direction of the text and a space that only looks like one refuse it, since what is copied would not be what was read. Under
 * the same flag a step that names a file or "this issue" and holds nothing to do there is given back (`requestStepPoints`), and so is
 * work for a person that is asked with a field for words (`requestAsksForWork`): there nobody could say Done. Both are the agent's to
 * mend in the same run, so only the tool judges them. What was asked already, and an always-on automation's page, is never refused for
 * either: a console helps the reader there.
 *
 * WHAT WAS TRIED FIRST (issue #1745) is `todo.tried`: one to three lines on what the run did itself before it asked a person, each with how
 * that ended, sent only under PI_REQUEST_TRIED. Under the same flag a To do may name `egressHosts`, the sites whose refusal is why a person
 * is asked at all, and `changed`, since a To do a person said no to does not come back unless the call says what changed. All three are the
 * agent's own word: what the worker counted itself stands apart from them, and nothing here opens a site.
 *
 * A TABLE (issue #1704) is a detail with `table` in place of its `body`, sent only under PI_REQUEST_TABLES: up to six columns and twenty
 * rows, its cells an always-on automation's page's own (`cellOk`, resident-page.mjs), restated because this file imports nothing (a test
 * holds the two to one verdict). The worker keeps it with its plain lines as the detail's `body` (`requestTableText`), so whoever reads a detail
 * as text reads those: a council, a draft of steps, and a console of an earlier release.
 */

/** The fields this contract adds, in the order a refusal names them. */
export const REQUEST_FIELDS = Object.freeze(["priority", "blocks", "choices", "recommendation", "details", "links"]);

/** How urgent a request is. `normal` when left out. */
export const REQUEST_PRIORITIES = Object.freeze(["blocking", "high", "normal", "low"]);
export const REQUEST_DEFAULT_PRIORITY = "normal";

/** What the request holds up: items on this forge, each with one line why. */
export const REQUEST_BLOCKS_MAX = 4;
export const REQUEST_REF_MAX = 300;
export const REQUEST_WHY_MAX = 140;

/**
 * Named choices. A question offers 2 to 4 (the question contract's own bounds, `options: "choice"` only); an approval up
 * to 2 beside its own Approve and Decline, which keep the host's authority. The key and label rules are the question
 * contract's (`QUESTION_CHOICE_KEY_RE`, `QUESTION_CHOICE_LABEL_MAX`), restated here because a leaf imports nothing.
 */
export const REQUEST_CHOICE_KEY_RE = /^[a-z][a-z0-9-]{0,23}$/;
export const REQUEST_CHOICE_LABEL_MAX = 40;
export const REQUEST_EFFECT_MAX = 140;
export const REQUEST_QUESTION_CHOICES_MIN = 2;
export const REQUEST_QUESTION_CHOICES_MAX = 4;
export const REQUEST_APPROVAL_CHOICES_MAX = 2;
/** The two answers an approval always has. No extra choice may take either key. */
export const REQUEST_APPROVAL_OWN = Object.freeze(["approve", "decline"]);

/** The agent's recommendation: which choice, how sure, why, and what would change its mind. */
export const REQUEST_SURE = Object.freeze(["sure", "likely", "unsure"]);
export const REQUEST_RECOMMENDATION_WHY_MAX = 280;
export const REQUEST_RECOMMENDATION_CHANGE_MAX = 200;

/** Longer sections, shown folded. The body is plain text: it may break lines, and holds no markup a reader renders. */
export const REQUEST_DETAILS_MAX = 6;
export const REQUEST_DETAIL_TITLE_MAX = 60;
export const REQUEST_DETAIL_BODY_MAX = 2000;

/**
 * Images in the details (issue #1405): at most 2 a detail and 4 a request, each the name of a kept file and one line
 * saying what it shows. The name's rule is the artifacts record's (`ARTIFACT_NAME_RE`), restated for the leaf's reason.
 */
export const REQUEST_DETAIL_IMAGES_MAX = 2;
export const REQUEST_IMAGES_MAX = 4;
export const REQUEST_IMAGE_FILE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export const REQUEST_IMAGE_CAPTION_MAX = 140;

/** A table in a detail (issue #1704): how many a request holds, the characters of all of them together, and what one cell may be. */
export const REQUEST_TABLES_MAX = 4;
export const REQUEST_TABLES_TOTAL = 6000;
export const REQUEST_TABLE_COLUMNS_MAX = 6;
export const REQUEST_TABLE_ROWS_MAX = 20;
export const REQUEST_TABLE_COLUMN_MAX = 40;
export const REQUEST_TABLE_CELL_MAX = 80;
export const REQUEST_TABLE_STATUS_MAX = 40;
export const REQUEST_TABLE_TONES = Object.freeze(["ok", "attention", "failed", "idle"]);
/** The cells one refusal names before it counts the rest, so that a table of a wrong shape is one short answer. */
const TABLE_CELLS_NAMED = 4;

/** Sources. The console never fetches one; it shows each with its host beside the label. */
export const REQUEST_LINKS_MAX = 8;
export const REQUEST_LINK_LABEL_MAX = 60;
export const REQUEST_LINK_URL_MAX = 2048;

/**
 * An approval's summary, the private copy the worker keeps (the tool's own bound since issue #649), and since issue
 * #1356 a question's `summary`, the same bound: what a person reads first, In short, before the question itself.
 */
export const REQUEST_SUMMARY_MAX = 16384;

/**
 * A To do (issue #1470): its steps in order, the day it is needed by and why, what it costs outside pi-dispatch, what pi needs
 * back once it is done, and the one person it is for (anyone on the project when left out). Every part is optional: a To do
 * without one is its question's text. A cost is the agent's estimate in its own currency, and `basis` says so wherever it is
 * kept, so no reader can take it for a spend pi-dispatch measured; its `note` is one short line, such as a month, or the shop
 * the amount is from. `report` says which of four things pi needs back: each `true`, or for the reference, the date and the photo
 * what it is called ("the order number", "the day they went in", "the label on the old battery"), which a person reads on its
 * field. A photo (issue #1475) is asked for only under PI_REQUEST_PHOTO, and is never required. `effects` says, as a choice's
 * effect does, what pi does once it is reported done and once it cannot be done.
 */
export const REQUEST_TODO_KEYS = Object.freeze(["steps", "neededBy", "outsideCost", "report", "for", "effects", "tried"]);
export const REQUEST_TODO_STEPS_MAX = 8;
export const REQUEST_TODO_STEP_MAX = 200;
export const REQUEST_TODO_AMOUNT_RE = /^(?:0|[1-9][0-9]{0,8})(?:\.[0-9]{1,2})?$/;
export const REQUEST_TODO_CURRENCY_RE = /^[A-Z]{3}$/;
export const REQUEST_TODO_BASIS = "estimate";
export const REQUEST_TODO_COST_NOTE_MAX = 60;
export const REQUEST_TODO_REPORT = Object.freeze(["reference", "date", "photo", "note"]);
/** The parts of a report the agent may name, and the longest name. A note is a note. */
export const REQUEST_TODO_REPORT_NAMED = Object.freeze(["reference", "date", "photo"]);
export const REQUEST_TODO_REPORT_NAME_MAX = 40;
/** What a To do's `effects` may say something of: the two things a person can report. */
export const REQUEST_TODO_EFFECTS = Object.freeze(["done", "cannot"]);
export const REQUEST_TODO_FOR_MAX = 60;
/** What the run tried itself before it asked (issue #1745): what it did, and how that ended. */
export const REQUEST_TRIED_MAX = 3;
export const REQUEST_TRIED_KEYS = Object.freeze(["did", "ended"]);
export const REQUEST_TRIED_DID_MAX = 140;
export const REQUEST_TRIED_ENDED_MAX = 140;

/**
 * A step a person can do where it stands (issue #1743): what to do, where (`computer`, `page`, `message` or `place`, with its name), and
 * the thing itself. `value` is what this step shows and a later command needs: that command holds its place as `{name}`, on its own and
 * outside quotes, since what a person fills in is quoted for the shell. `over` is the words of the button for when the step is over
 * already, which ends the steps after it. `deletes`, `changes` and `then` say what it takes away, what it changes and what a person sees
 * when it worked. Every text of all steps together is at most REQUEST_TODO_STEPS_TOTAL characters, so that a request with the longest of
 * everything stays inside the question file and the record's private request.
 */
export const REQUEST_STEP_KEYS = Object.freeze(["do", "where", "command", "open", "message", "parts", "value", "over", "deletes", "changes", "then"]);
export const REQUEST_STEP_KINDS = Object.freeze(["computer", "page", "message", "place"]);
export const REQUEST_STEP_WHERE_MAX = 60;
export const REQUEST_STEP_COMMAND_LINES = 30;
export const REQUEST_STEP_COMMAND_MAX = 4000;
export const REQUEST_STEP_OPEN_LABEL_MAX = 60;
export const REQUEST_STEP_MESSAGE_KEYS = Object.freeze(["to", "subject", "text", "files"]);
export const REQUEST_STEP_TO_MAX = 200;
export const REQUEST_STEP_SUBJECT_MAX = 200;
export const REQUEST_STEP_MESSAGE_MAX = 6000;
export const REQUEST_STEP_FILES_MAX = 4;
export const REQUEST_STEP_PARTS_MAX = 8;
export const REQUEST_STEP_PART_MAX = 140;
export const REQUEST_STEP_VALUE_MAX = 40;
export const REQUEST_STEP_OVER_MAX = 40;
export const REQUEST_STEP_NOTE_MAX = 140;
export const REQUEST_STEP_THEN_MAX = 200;
export const REQUEST_TODO_STEPS_TOTAL = 12_000;

/**
 * A set (issue #1566): 1 to 5 questions a person answers together. Each has a name for its tab, the question in one line, a text
 * and details of its own, and up to 4 choices beside a person's own words, which every question takes. A choice says one line
 * about itself (`note`), why a person would take it (`why`), what pi does next (`effect`) and what to do if it is wrong
 * (`undo`). `suggested` names the choice pi would take; a question without one is the person's alone to decide. The bounds are
 * a step below a single question's, so five full questions and the rest of a request stay inside the question file and the
 * record's private request (`QUESTION_REQUEST_MAX_BYTES`).
 */
export const REQUEST_QUESTIONS_MAX = 5;
export const REQUEST_QUESTION_KEYS = Object.freeze(["key", "name", "question", "text", "details", "choices", "suggested", "changed"]);
export const REQUEST_QUESTION_NAME_MAX = 20;
export const REQUEST_QUESTION_LINE_MAX = 200;
export const REQUEST_QUESTION_TEXT_MAX = 600;
/** What changed since a settled answer (issue #1568), or what that answer left open: one line, on a question or one of a set. */
export const REQUEST_CHANGED_MAX = 280;
export const REQUEST_SET_DETAILS_MAX = 2;
export const REQUEST_SET_DETAIL_BODY_MAX = 1500;
export const REQUEST_SET_CHOICES_MAX = 4;
export const REQUEST_SET_CHOICE_KEYS = Object.freeze(["key", "label", "note", "why", "effect", "undo"]);
export const REQUEST_NOTE_MAX = 60;
export const REQUEST_CHOICE_WHY_MAX = 280;
export const REQUEST_UNDO_MAX = 140;

/** How many hosts one question asks to reach (issue #1416). */
export const REQUEST_EGRESS_HOSTS_MAX = 4;

/** What a question rests on (issue #1706): the files the run read, each with what it found there. */
export const REQUEST_READ_MAX = 8;
export const REQUEST_READ_KEYS = Object.freeze(["path", "found"]);
export const REQUEST_READ_PATH_MAX = 200;
export const REQUEST_READ_FOUND_MAX = 80;
const HOST_LABEL = "[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?";
const HOST_RE = new RegExp(`^\\.?${HOST_LABEL}(?:\\.${HOST_LABEL})+$`);
/** The machine itself, as a container names it: no list opens it. */
const HOST_OWN = Object.freeze(["localhost", "host.docker.internal", "gateway.docker.internal", "host.containers.internal"]);

/** Why a name cannot be asked for, in words that never repeat it, or null. */
export function requestHostProblem(text) {
	const name = typeof text === "string" ? text.toLowerCase() : "";
	const bare = name.replace(/^\./, "");
	if (/[^\x21-\x7e]/.test(String(text)) || bare.length > 253 || !HOST_RE.test(name) || /^(?:[0-9]+|0x[0-9a-f]*)$/.test(bare.slice(bare.lastIndexOf(".") + 1))) return "is a host name alone, such as registry.example.com, or with a leading dot the names under it too: no scheme, port, path, address or *.";
	if (bare.endsWith(".localhost") || HOST_OWN.some((own) => own === bare || (name.startsWith(".") && own.endsWith(name)))) return "is this machine, which nothing here opens.";
	return null;
}

/** The forges a ref is judged for: the worker's `FORGE_KINDS`, restated for the leaf's reason. */
export const REQUEST_FORGE_KINDS = Object.freeze(["github", "gitlab", "forgejo", "azure"]);
/**
 * What stands in place of a forge for a task on a folder (issue #1474): `{ kind: "local", base: null, repo: <project> }`. It has no
 * address, and a ref names a task of its own project as a page writes one, `ops-15`.
 */
export const REQUEST_LOCAL_KIND = "local";
const LOCAL_PROJECT_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;

// One line: no control character, no line or paragraph separator, no bidirectional override (the question contract's
// label rule). A body may also hold a line break and a tab.
const ONE_LINE_REFUSED_RE = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/u;
const BODY_REFUSED_RE = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/u;
const NUMBER = "[1-9][0-9]{0,9}";
const SEGMENT = "[A-Za-z0-9_.-]{1,100}";
// What takes no place on a page (Unicode's default ignorable characters): a text of them alone says nothing to a person.
const UNSEEN_RE = /\p{Default_Ignorable_Code_Point}/gu;
// What a person cannot see in a command, or sees as something else: whatever draws nothing or turns the text's direction, every control
// but a line break, private and half characters, and each space that is not the space bar's.
const COMMAND_REFUSED_RE = /[\p{Default_Ignorable_Code_Point}\p{Cf}\p{Co}\p{Cs}\p{Noncharacter_Code_Point}\p{Zl}\p{Zp}\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2800\ufffc]|(?! )\p{Zs}/u;
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const count = (n) => n.toLocaleString("en-US");
const wellFormed = (text) => typeof text.isWellFormed !== "function" || text.isWellFormed();

/**
 * The problem with one text, as a sentence, or null. `required` texts may not be missing or blank; `body` texts may
 * break lines. Lengths count UTF-16 units, as every bound in the question contract does.
 */
function textProblem(path, value, { max, required = true, body = false, trim = false }) {
	if (value === undefined) return required ? `${path} is missing.` : null;
	if (typeof value !== "string") return `${path} is text.`;
	if (value.replace(UNSEEN_RE, "").trim() === "") return `${path} is empty.`;
	if (!wellFormed(value)) return `${path} is not well formed.`;
	// A choice's label is judged trimmed, as the question contract's `questionChoiceLabel` judges it, and kept trimmed.
	if ((trim ? value.trim() : value).length > max) return `${path} is longer than ${count(max)} characters.`;
	if ((body ? BODY_REFUSED_RE : ONE_LINE_REFUSED_RE).test(value)) return body ? `${path} holds a control character.` : `${path} is one line, with no control characters.`;
	return null;
}

const unknownKeys = (value, keys) => Object.keys(value).some((key) => !keys.includes(key));
const shape = (keys) => `{ ${keys.join(", ")} }`;

/** Whether `text` is a calendar day, `YYYY-MM-DD`, that exists. A day has no zone here: every reader takes it as that day's 00:00 UTC. */
export function requestDayValid(text) {
	if (typeof text !== "string" || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(text)) return false;
	const at = Date.parse(`${text}T00:00:00Z`);
	return Number.isFinite(at) && new Date(at).toISOString().slice(0, 10) === text;
}

/** What a step says to do, in either form (issue #1743): a line of text, or an object's `do`. */
export const requestStepDo = (step) => (typeof step === "string" ? step : typeof step?.do === "string" ? step.do : "");
/** Whether a step holds the thing itself: a command, a page, a message or the small steps of work by hand. */
export const requestStepHolds = (step) => isObject(step) && (step.command !== undefined || step.open !== undefined || step.message !== undefined || (Array.isArray(step.parts) && step.parts.length > 0));

// A product whose name ends as a script does is no file, and neither is one to install.
const NAMES_JS = "(?!(?:node|next|nuxt|vue|react|express|ember|three|chart|d3|alpine)\\.js\\b)(?!(?<=\\b(?:install|upgrade|update|add)\\s)[\\w-]+\\.js\\b)";
const FILE_ENDS = "js|ts|jsx|tsx|go|java|php|lua|md|mdx|markdown|txt|rst|adoc|sh|bash|zsh|fish|ps1|bat|py|rb|pl|sql|ya?ml|json|toml|ini|cfg|conf|env|csv|tsv|pdf|docx?|xlsx?|html?|log|mjs|cjs|tf|diff|patch";
/** The ways a step names another place, the most exact first: an address, a file by its path or its name, an item, and words for one of them. */
const POINTS = Object.freeze([
	["address", /https?:\/\/\S+/iu],
	["file", /(?<![\w./@-])(?:\.{0,2}\/)?(?:[\w.@-]+\/)+[\w.@-]*\.[A-Za-z][A-Za-z0-9]{0,7}(?![\w/])/u],
	["file", new RegExp(`(?<![\\w./@-])${NAMES_JS}[\\w-][\\w.-]*\\.(?:${FILE_ENDS})(?![\\w/])`, "iu")],
	["file", /(?<![\w./-])(?:README|RUNBOOK|CHANGELOG|CONTRIBUTING|Makefile|Dockerfile|\.env)(?![\w/])/u],
	["file", /(?<![\w./@-])\.{1,2}\/[\w@-][\w.@-]*(?![\w/])/u],
	["folder", /(?<![\w./@-])(?:\.{0,2}\/)?(?:docs?|scripts?|bin|tools|runbooks?|\.github)\/(?:[\w.-]+\/?)*(?![\w])/u],
	["item", /(?<![\w/&])(?:[\w.-]+\/[\w.-]+)?[#!][1-9][0-9]{0,9}\b/u],
	["item", /\b(?:this|the|that|its|same|linked)\s+(?:issue|ticket|pull request|merge request|PR|MR|discussion|thread|comment|description)\b/iu],
	["item", /\b(?:issue|pull request|merge request|PR|discussion|comment)\s+(?:no\.?\s*|number\s+)?[1-9][0-9]{0,9}\b/iu],
	// A ticket is also a slip from a machine, and an MR a device: with a number they are an item where the step sends there.
	["item", /\b(?:see|what|in|of|from|on|to|at|per|read|open|follow)\s+(?:ticket|MR)\s+(?:no\.?\s*|number\s+)?[1-9][0-9]{0,9}\b/iu],
	["words", /\b(?:the|this|that|its|our|same)\s+(?:[\w-]+\s+)?(?:file|docs?|documentation|readme|runbook|guide|manual|wiki|instructions|script|section|chapter|heading|paragraph|code block)\b/iu],
	["words", /\b(?:steps?|commands?|lines?|text|instructions|list)\s+(?:above|below|there|in question|in details)\b/iu],
]);

/**
 * Where a step sends its reader in place of saying what to do (issue #1743), or null: `{ kind, text }`, `kind` "address", "file",
 * "folder", "item" or "words" and `text` the words that name it. Null for a step that holds the thing itself, whatever it names beside it.
 */
export function requestStepPoints(step) {
	if (requestStepHolds(step)) return null;
	const line = requestStepDo(step);
	for (const [kind, re] of POINTS) {
		const found = re.exec(line);
		if (found !== null) return { kind, text: found[0].replace(/[.,;:)\]]+$/, "") };
	}
	return null;
}

const WORK = "run|execute|send|mail|e-mail|email|buy|order|book|install|uninstall|swap|replace|call|phone|restart|reboot|plug|unplug|copy|create|add|delete|remove|rotate|renew|upload|download|register|pay|pick up|print|sign in|log in|turn on|turn off|switch on|switch off";
const ASKED_RE = new RegExp(`^(?:please|(?:can|could|would|will) (?:you|somebody|someone|a person)(?: please)?|(?:you|somebody|someone|a person) (?:must|should|needs? to|has to|have to)|(?:i|we) need (?:you|somebody|someone|a person) to|(?:i|we) need (?:you|somebody|someone|a person) who can)\\s+(?:${WORK})\\b`, "iu");
// Nearly each of these words also names a thing ("Email to use for the invoices", "Restart policy for the service", "Order in the list"), so one
// is an order only where what it is done to follows: a word such as "the", a number of things, a program, a path or an
// address, or a name with a number in it ("mini1").
const TO_IT = "the|a|an|this|these|those|your|our|my|its|his|her|their|it|them|me|us|all|both|each|every|another|some|somebody|someone|\\d+\\s+[a-z]+|two|three|four|five|npm|npx|git|gh|docker|make";
const ORDERED_RE = new RegExp(`^(?:${WORK})\\s+(?:(?:${TO_IT})\\b|\\W?\\S*\\w[./]\\w|[\\w-]*[a-z]-?\\d+\\b)[^?]*$`, "iu");

/**
 * Whether a question's line asks a person for work and not for an answer (issue #1743): it begins with a verb of work, or with please, can
 * you or somebody must before one. A line that begins with the verb and ends as a question ("Add a table, or reuse the old one?") asks
 * for a choice, and so does one that gives some ("by date or by name", "newest first: yes, no"). English alone: a line this does not know passes, as every one did before
 * it, since a real question taken for work leaves the person no field to answer in.
 */
export function requestAsksForWork(line) {
	const text = questionLine(line);
	return ASKED_RE.test(text) || (ORDERED_RE.test(text) && !/\bor\b|:[^:]*,/iu.test(text));
}

/** A step as an asker writes one, without what a worker said of it (`lost`, `source`) and without the files of its message, which only the run that kept them can name. */
export function requestStepAsked(step) {
	if (!isObject(step)) return step;
	const out = Object.fromEntries(REQUEST_STEP_KEYS.filter((key) => step[key] !== undefined).map((key) => [key, step[key]]));
	if (isObject(out.message)) out.message = Object.fromEntries(Object.entries(out.message).filter(([key]) => key !== "files"));
	return out;
}

/**
 * A To do's `steps` with new ones in place of the `wanted` (their numbers from 1), `said` the new ones as a model wrote them, `[{ for, step }]`:
 * `{ steps, from, problems }`, `from` the number each step had, or null for a new one. Each wanted step gets one or more, each an object that holds
 * the thing itself, and the list as a whole is held to every bound of a request's (`steps-draft.mjs`, both halves of it).
 */
export function requestStepsWith(steps, wanted, said) {
	const problems = [];
	const fresh = new Map(wanted.map((n) => [n, []]));
	if (!Array.isArray(said) || said.length === 0 || !said.every((row) => isObject(row) && !unknownKeys(row, ["for", "step"]) && fresh.has(row.for))) return { steps: [], from: [], problems: [`Each step says for which it is: ${wanted.join(", ")}.`] };
	for (const row of said) fresh.get(row.for).push(row.step);
	const out = [];
	const from = [];
	steps.forEach((step, i) => {
		const next = fresh.get(i + 1);
		if (next === undefined) { out.push(requestStepAsked(step)); from.push(i + 1); return; }
		if (next.length === 0) problems.push(`Step ${i + 1} got no new one.`);
		for (const one of next) {
			const at = out.length + 1;
			if (!isObject(one)) problems.push(`The new step ${at} is an object.`);
			else if (!requestStepHolds(one)) problems.push(`The new step ${at} holds nothing to do: put the whole command, the page, the message or the small steps in it.`);
			else if (isObject(one.message) && one.message.files !== undefined) problems.push(`The new step ${at} names a file for its message, and there is none to send.`);
			out.push(isObject(one) ? pickStep(one) : one);
			from.push(null);
		}
	});
	if (out.length > REQUEST_TODO_STEPS_MAX) problems.push(`There may be ${REQUEST_TODO_STEPS_MAX} steps together, and these are ${out.length}.`);
	if (problems.length === 0) problems.push(...todoProblems({ steps: out }, { wire: true }));
	return { steps: out, from, problems };
}

/**
 * Where `{name}` stands in a command, `[{ name, at, quoted, comment? }]`, `quoted` where a shell reads it inside quotes. A `${name}` is the
 * shell's own. TWO SHELLS READ A `#`: bash skips to the end of its line, and the zsh a Mac opens by itself takes it for a word when a person
 * pastes it, so a quote after it opens there and what is filled in further on would stand outside its own quotes and run. A place is quoted
 * where either reads it so, and `comment` says that it is for the second reason alone. Both take a `!` with more
 * behind it for a command typed before: that zsh takes a `!"` out and that bash the whole line, and a quote that stood there is gone. So every
 * place after one is `quoted` too, and `bang` says so. That bash does the same with `!(` inside a quoted text, and with a line that begins with `^`.
 */
export function requestCommandPlaces(command, names) {
	const pasted = new Set(placesRead(command, names, false).filter((place) => place.quoted).map((place) => place.at));
	const bang = command.search(/![^\s=]|^\^/m);
	return placesRead(command, names, true).map((place) => (bang !== -1 && place.at > bang ? { ...place, quoted: true, bang: true } : place.quoted || !pasted.has(place.at) ? place : { ...place, quoted: true, comment: true }));
}

function placesRead(command, names, comments) {
	const out = [];
	let quote = null;
	const place = (i, quoted) => {
		if (command[i] !== "{" || command[i - 1] === "$") return;
		const name = /^\{([a-z][a-z0-9-]{0,23})\}/.exec(command.slice(i, i + 26))?.[1];
		if (name !== undefined && names.includes(name)) out.push({ name, at: i, quoted });
	};
	for (let i = 0; i < command.length; i += 1) {
		const c = command[i];
		place(i, quote !== null);
		if (quote === "'") quote = c === "'" ? null : quote;
		// What a backslash stands before is passed over, and a place there would be filled in beside it.
		else if (c === "\\") place(i += 1, true);
		else if (quote !== null) quote = c === (quote === "$'" ? "'" : quote) ? null : quote;
		else if (c === "'" || c === '"' || c === "`") quote = c === "'" && command[i - 1] === "$" ? "$'" : c;
		else if (comments && c === "#" && (i === 0 || /[\s;&|(]/.test(command[i - 1]))) while (i + 1 < command.length && command[i + 1] !== "\n") i += 1;
	}
	return out;
}

/** The problem with a step's command, or null: its lines and length, and every character a person would not see for what it is. */
function commandProblem(path, command) {
	if (typeof command !== "string") return `${path} is text.`;
	const text = command.replace(/\n+$/, "");
	if (text.trim() === "") return `${path} is empty.`;
	if (!wellFormed(text)) return `${path} is not well formed.`;
	if (text.length > REQUEST_STEP_COMMAND_MAX) return `${path} is longer than ${count(REQUEST_STEP_COMMAND_MAX)} characters.`;
	if (text.split("\n").length > REQUEST_STEP_COMMAND_LINES) return `${path} holds at most ${REQUEST_STEP_COMMAND_LINES} lines.`;
	if (COMMAND_REFUSED_RE.test(text)) return `${path} holds a character a person cannot see or tell from another: use plain spaces and line breaks alone.`;
	return / (?:\n|$)/.test(text) ? `${path} ends a line with a space nobody sees.` : null;
}

/** The problem with the address of a step's page, or null: https alone, with no user or password in it. */
function stepUrlProblem(path, value) {
	if (typeof value !== "string") return value === undefined ? `${path} is missing.` : `${path} is text.`;
	if (value.length > REQUEST_LINK_URL_MAX) return `${path} is longer than ${count(REQUEST_LINK_URL_MAX)} characters.`;
	let url;
	try {
		url = new URL(value);
	} catch {
		return `${path} is not an address.`;
	}
	if (/[^\x21-\x7e]/.test(value) || url.protocol !== "https:") return `${path} is an https address, written with plain characters.`;
	return url.username || url.password ? `${path} holds a user or a password.` : null;
}

/** The problems with one step that is an object (issue #1743). `files` false is an asker that keeps no files; `wire` the form handed over, which a missing thing does not refuse. */
function stepProblems(at, step, { wire, files }) {
	if (!isObject(step)) return [`${at} is a line of text, or ${shape(REQUEST_STEP_KEYS)}.`];
	const out = unknownKeys(step, REQUEST_STEP_KEYS) ? [`${at} is a line of text, or ${shape(REQUEST_STEP_KEYS)}.`] : [];
	const say = (problem) => { if (problem) out.push(problem); };
	say(textProblem(`${at}.do`, step.do, { max: REQUEST_TODO_STEP_MAX }));
	const kind = isObject(step.where) && !unknownKeys(step.where, ["kind", "name"]) && REQUEST_STEP_KINDS.includes(step.where.kind) ? step.where.kind : null;
	if (kind === null) out.push(`${at}.where is ${shape(["kind", "name"])}, its kind one of ${REQUEST_STEP_KINDS.join(", ")}.`);
	else say(textProblem(`${at}.where.name`, step.where.name, { max: REQUEST_STEP_WHERE_MAX }));
	const only = (field, kinds) => { if (step[field] !== undefined && kind !== null && !kinds.includes(kind)) out.push(`${at}.${field} goes with where ${kinds.join(" or ")}.`); };
	only("command", ["computer"]);
	only("open", ["page", "place"]);
	only("message", ["message"]);
	only("parts", ["place"]);
	if (step.command !== undefined) say(commandProblem(`${at}.command`, step.command));
	else if (kind === "computer" && !wire) out.push(`${at}.command is missing: put the whole command in it.`);
	if (step.open !== undefined) {
		if (!isObject(step.open) || unknownKeys(step.open, ["url", "label"])) out.push(`${at}.open is ${shape(["url", "label"])}.`);
		else {
			say(stepUrlProblem(`${at}.open.url`, step.open.url));
			say(textProblem(`${at}.open.label`, step.open.label, { max: REQUEST_STEP_OPEN_LABEL_MAX }));
		}
	} else if (kind === "page" && !wire) out.push(`${at}.open is missing: put the exact page and the words on its button in it.`);
	if (step.message !== undefined) {
		const keys = files ? REQUEST_STEP_MESSAGE_KEYS : REQUEST_STEP_MESSAGE_KEYS.filter((key) => key !== "files");
		if (!isObject(step.message) || unknownKeys(step.message, keys)) out.push(`${at}.message is ${shape(keys)}.`);
		else {
			say(textProblem(`${at}.message.to`, step.message.to, { max: REQUEST_STEP_TO_MAX }));
			say(textProblem(`${at}.message.subject`, step.message.subject, { max: REQUEST_STEP_SUBJECT_MAX, required: false }));
			say(textProblem(`${at}.message.text`, step.message.text, { max: REQUEST_STEP_MESSAGE_MAX, body: true }));
			const list = step.message.files;
			if (list !== undefined) {
				if (!Array.isArray(list) || list.length > REQUEST_STEP_FILES_MAX) out.push(`${at}.message.files is a list of at most ${REQUEST_STEP_FILES_MAX}.`);
				else {
					if (list.some((file) => typeof file !== "string" || !REQUEST_IMAGE_FILE_RE.test(file))) out.push(`${at}.message.files are names of files in /artifacts, with no path or address.`);
					if (new Set(list).size !== list.length) out.push(`${at}.message.files names a file twice.`);
				}
			}
		}
	} else if (kind === "message" && !wire) out.push(`${at}.message is missing: put to whom and the whole text in it.`);
	if (step.parts !== undefined) {
		if (!Array.isArray(step.parts)) out.push(`${at}.parts is a list.`);
		else {
			if (step.parts.length > REQUEST_STEP_PARTS_MAX) out.push(`${at}.parts holds at most ${REQUEST_STEP_PARTS_MAX}.`);
			step.parts.slice(0, REQUEST_STEP_PARTS_MAX).forEach((part, i) => say(textProblem(`${at}.parts[${i}]`, part, { max: REQUEST_STEP_PART_MAX })));
		}
	}
	if (step.value !== undefined) {
		if (!isObject(step.value) || unknownKeys(step.value, ["name", "label"])) out.push(`${at}.value is ${shape(["name", "label"])}.`);
		else {
			if (typeof step.value.name !== "string" || !REQUEST_CHOICE_KEY_RE.test(step.value.name)) out.push(`${at}.value.name is lower case letters, digits and dashes, starting with a letter, 24 at most.`);
			say(textProblem(`${at}.value.label`, step.value.label, { max: REQUEST_STEP_VALUE_MAX }));
		}
	}
	for (const [field, max] of [["over", REQUEST_STEP_OVER_MAX], ["deletes", REQUEST_STEP_NOTE_MAX], ["changes", REQUEST_STEP_NOTE_MAX], ["then", REQUEST_STEP_THEN_MAX]]) say(textProblem(`${at}.${field}`, step[field], { max, required: false }));
	return out;
}

/** How many characters every text of a list of steps holds together. */
const stepsLength = (value) => (typeof value === "string" ? value.length : value !== null && typeof value === "object" ? Object.values(value).reduce((sum, part) => sum + stepsLength(part), 0) : 0);

/** The problems of steps with each other: a value nobody uses, uses too early or inside quotes, one name twice, and the length of them all. */
function stepsTogether(steps) {
	const out = [];
	if (stepsLength(steps) > REQUEST_TODO_STEPS_TOTAL) out.push(`todo.steps hold at most ${count(REQUEST_TODO_STEPS_TOTAL)} characters together: ask for the first part now, and for the rest once it is done.`);
	const named = steps.map((step) => (isObject(step) && typeof step.value?.name === "string" ? step.value.name : null));
	const names = named.filter((name) => name !== null);
	if (new Set(names).size !== names.length) out.push("todo.steps give one value name twice.");
	const used = new Set();
	steps.forEach((step, i) => {
		if (typeof step?.command !== "string") return;
		const places = requestCommandPlaces(step.command, names);
		if (places.length > 0 && /<<-?\s*['"\\]?\w/.test(step.command.replaceAll("<<<", ""))) out.push(`todo.steps[${i}].command has a value's place and a here document: use one of the two.`);
		else if (places.some((place) => place.bang)) out.push(`todo.steps[${i}].command has a ! or a line that begins with ^ before a value's place: a shell takes it for a command typed before and can leave a quote open, so leave it out.`);
		else if (places.some((place) => place.comment)) out.push(`todo.steps[${i}].command has a quote in a # comment before a value's place: a Mac's shell reads on inside that quote, so leave it out of the comment.`);
		else if (places.some((place) => place.quoted)) out.push(`todo.steps[${i}].command has a value's place inside quotes: let it stand outside them, since what is filled in is quoted.`);
		if (places.some((place) => named.indexOf(place.name) >= i)) out.push(`todo.steps[${i}].command needs a value that only a later step shows.`);
		for (const place of places) used.add(place.name);
	});
	named.forEach((name, i) => { if (name !== null && REQUEST_CHOICE_KEY_RE.test(name) && !used.has(name)) out.push(`todo.steps[${i}].value is used by no later command: hold its place there as {${name}}, or leave it out.`); });
	return out;
}

/** The problems with a To do's own object (issue #1470), as sentences, in field order. `wire` is the form a runner hands over; `photo` false is a worker that reads no photo in a report (issue #1475). */
function todoProblems(todo, { wire = false, photo = true, steps = undefined, files = true, tried = true } = {}) {
	const parts = photo ? REQUEST_TODO_REPORT : REQUEST_TODO_REPORT.filter((part) => part !== "photo");
	const keys = tried ? REQUEST_TODO_KEYS : REQUEST_TODO_KEYS.filter((key) => key !== "tried");
	if (!isObject(todo) || unknownKeys(todo, keys)) return [`todo is ${shape(keys)}.`];
	const out = [];
	if (todo.tried !== undefined) {
		if (!Array.isArray(todo.tried)) out.push("todo.tried is a list.");
		else {
			if (todo.tried.length > REQUEST_TRIED_MAX) out.push(`todo.tried holds at most ${REQUEST_TRIED_MAX}.`);
			todo.tried.slice(0, REQUEST_TRIED_MAX).forEach((one, i) => {
				if (!isObject(one) || unknownKeys(one, REQUEST_TRIED_KEYS)) return void out.push(`todo.tried[${i}] is ${shape(REQUEST_TRIED_KEYS)}.`);
				for (const [field, max] of [["did", REQUEST_TRIED_DID_MAX], ["ended", REQUEST_TRIED_ENDED_MAX]]) {
					const why = textProblem(`todo.tried[${i}].${field}`, one[field], { max });
					if (why) out.push(why);
				}
			});
		}
	}
	if (todo.steps !== undefined) {
		if (!Array.isArray(todo.steps)) out.push("todo.steps is a list.");
		else {
			if (todo.steps.length > REQUEST_TODO_STEPS_MAX) out.push(`todo.steps holds at most ${REQUEST_TODO_STEPS_MAX}.`);
			todo.steps.slice(0, REQUEST_TODO_STEPS_MAX).forEach((step, i) => {
				if (steps !== false && isObject(step)) out.push(...stepProblems(`todo.steps[${i}]`, step, { wire, files }));
				else {
					const problem = textProblem(`todo.steps[${i}]`, step, { max: REQUEST_TODO_STEP_MAX });
					if (problem) return void out.push(problem);
				}
				const points = steps === true && !wire ? requestStepPoints(step) : null;
				if (points !== null) out.push(`todo.steps[${i}] sends a person to ${{ address: "an address", file: "a file", folder: "a folder", item: "an issue or a comment", words: "another text" }[points.kind]} and holds nothing to do: put the command itself in command, or the page and its line in open.`);
			});
			if (steps !== false) out.push(...stepsTogether(todo.steps.slice(0, REQUEST_TODO_STEPS_MAX)));
		}
	}
	if (todo.neededBy !== undefined) {
		const by = todo.neededBy;
		if (!isObject(by) || unknownKeys(by, ["date", "why"])) out.push(`todo.neededBy is ${shape(["date", "why"])}.`);
		else {
			if (!requestDayValid(by.date)) out.push("todo.neededBy.date is a day, written YYYY-MM-DD.");
			const why = textProblem("todo.neededBy.why", by.why, { max: REQUEST_WHY_MAX });
			if (why) out.push(why);
		}
	}
	if (todo.outsideCost !== undefined) {
		const cost = todo.outsideCost;
		if (!isObject(cost) || unknownKeys(cost, ["amount", "currency", "note", "basis"])) out.push(`todo.outsideCost is ${shape(["amount", "currency", "note"])}.`);
		else {
			if (typeof cost.amount !== "string" || !REQUEST_TODO_AMOUNT_RE.test(cost.amount)) out.push("todo.outsideCost.amount is digits with at most two decimals after a dot, such as 38 or 12.50.");
			if (typeof cost.currency !== "string" || !REQUEST_TODO_CURRENCY_RE.test(cost.currency)) out.push("todo.outsideCost.currency is a currency's three letter code, such as EUR.");
			const note = textProblem("todo.outsideCost.note", cost.note, { max: REQUEST_TODO_COST_NOTE_MAX, required: false });
			if (note) out.push(note);
			if (cost.basis !== REQUEST_TODO_BASIS && (wire || cost.basis !== undefined)) out.push(`todo.outsideCost.basis is ${REQUEST_TODO_BASIS}.`);
		}
	}
	if (todo.report !== undefined) {
		if (!isObject(todo.report) || unknownKeys(todo.report, parts)) out.push(`todo.report is ${shape(parts)}.`);
		else {
			for (const part of parts) {
				const wants = todo.report[part];
				if (wants === undefined || wants === true || (wants === false && !wire)) continue;
				if (!REQUEST_TODO_REPORT_NAMED.includes(part)) out.push(`todo.report.${part} is true.`);
				else if (typeof wants !== "string") out.push(`todo.report.${part} is true, or what it is called.`);
				else {
					const name = textProblem(`todo.report.${part}`, wants, { max: REQUEST_TODO_REPORT_NAME_MAX });
					if (name) out.push(name);
				}
			}
		}
	}
	if (todo.for !== undefined) {
		const who = textProblem("todo.for", todo.for, { max: REQUEST_TODO_FOR_MAX });
		if (who) out.push(who);
	}
	if (todo.effects !== undefined) {
		if (!isObject(todo.effects) || unknownKeys(todo.effects, REQUEST_TODO_EFFECTS)) out.push(`todo.effects is ${shape(REQUEST_TODO_EFFECTS)}.`);
		else {
			for (const outcome of REQUEST_TODO_EFFECTS) {
				const problem = textProblem(`todo.effects.${outcome}`, todo.effects[outcome], { max: REQUEST_EFFECT_MAX, required: false });
				if (problem) out.push(problem);
			}
		}
	}
	return out;
}

const TABLE_ITEM_RE = /^(github|gitlab|forgejo|azure):([A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)+)#([1-9][0-9]{0,9})$/;
const TABLE_JOB_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;
const TABLE_TIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
/** One line that may say nothing: a cell without a word is an empty place in its table. */
const cellText = (path, value, max) => (value === "" ? null : typeof value === "string" && value.trim() === "" && !ONE_LINE_REFUSED_RE.test(value) && value.length <= max ? null : textProblem(path, value, { max }));

/** The problem with one cell of a table, as a sentence, or null. */
function cellProblem(path, cell) {
	const other = `${path} is text, a whole number, { item }, { job }, { time } or { status, text }.`;
	if (typeof cell === "string") return cellText(path, cell, REQUEST_TABLE_CELL_MAX);
	if (typeof cell === "number") return Number.isSafeInteger(cell) ? null : other;
	if (!isObject(cell)) return other;
	if (cell.status !== undefined) {
		if (unknownKeys(cell, ["status", "text"])) return other;
		if (!REQUEST_TABLE_TONES.includes(cell.status)) return `${path}.status is one of ${REQUEST_TABLE_TONES.join(", ")}.`;
		return cell.text === undefined ? null : cellText(`${path}.text`, cell.text, REQUEST_TABLE_STATUS_MAX);
	}
	const [key, ...more] = Object.keys(cell);
	if (more.length > 0 || !["item", "job", "time"].includes(key)) return other;
	if (key === "item") return typeof cell.item === "string" && TABLE_ITEM_RE.test(cell.item) ? null : `${path}.item names an item with its forge and repository, such as github:owner/repo#12.`;
	if (key === "job") return typeof cell.job === "string" && TABLE_JOB_RE.test(cell.job) ? null : `${path}.job is a run's id.`;
	return typeof cell.time === "string" && TABLE_TIME_RE.test(cell.time) && Number.isFinite(Date.parse(cell.time)) && new Date(cell.time).toISOString() === `${cell.time.slice(0, 19)}.000Z` ? null : `${path}.time is a UTC time to the second, such as 2026-12-30T14:31:00Z.`;
}

/** The problems with one detail's table (issue #1704), as sentences: its columns, its rows, and each cell that is none, the first few by name. */
function tableProblems(path, table) {
	if (!isObject(table) || unknownKeys(table, ["columns", "rows"]) || !Array.isArray(table.columns) || !Array.isArray(table.rows)) return [`${path} is ${shape(["columns", "rows"])}.`];
	const { columns, rows } = table;
	if (columns.length < 1 || columns.length > REQUEST_TABLE_COLUMNS_MAX) return [`${path}.columns holds 1 to ${REQUEST_TABLE_COLUMNS_MAX}.`];
	const out = columns.map((column, i) => textProblem(`${path}.columns[${i}]`, column, { max: REQUEST_TABLE_COLUMN_MAX })).filter((problem) => problem !== null);
	if (rows.length < 1 || rows.length > REQUEST_TABLE_ROWS_MAX) return [...out, `${path}.rows holds 1 to ${REQUEST_TABLE_ROWS_MAX}.`];
	const cells = [];
	rows.forEach((row, r) => {
		if (!Array.isArray(row) || row.length !== columns.length) return void cells.push(`${path}.rows[${r}] holds ${columns.length} cell${columns.length === 1 ? "" : "s"}, one for each column.`);
		row.forEach((cell, c) => { const problem = cellProblem(`${path}.rows[${r}][${c}]`, cell); if (problem) cells.push(problem); });
	});
	const more = cells.length - TABLE_CELLS_NAMED;
	return [...out, ...cells.slice(0, TABLE_CELLS_NAMED), ...(more > 0 ? [`${path} has ${more} more cell${more === 1 ? "" : "s"} like these.`] : [])];
}

/** A cell as text (issue #1704): an item without its forge, a time to the minute, a status in its own words, and a dash for nothing. */
export function requestCellText(cell) {
	const said = typeof cell === "number" ? String(cell) : typeof cell === "string" ? cell : typeof cell?.item === "string" ? cell.item.slice(cell.item.indexOf(":") + 1) : typeof cell?.job === "string" ? cell.job : typeof cell?.time === "string" ? `${cell.time.slice(0, 10)} ${cell.time.slice(11, 16)} UTC` : cell?.text || cell?.status || "";
	return said.trim() === "" ? "-" : said;
}

/** A table as plain lines, its columns first: what stands as the `body` of a stored detail that has one. */
export const requestTableText = (table) => [table.columns, ...table.rows].map((row) => row.map(requestCellText).join(" | ")).join("\n");

/** The tables a list of details holds, and the characters in the cells of all of them. One that is wrong has said so itself: only a right one is counted, whose every part is what it should be. */
const tablesIn = (details) => (Array.isArray(details) ? details : []).map((detail) => detail?.table).filter((table) => table !== undefined);
const tableChars = (tables) => tables.filter((table) => tableProblems("", table).length === 0).reduce((sum, { columns, rows }) => [columns, ...rows].flat().reduce((n, cell) => n + (typeof cell === "string" ? cell.length : isObject(cell) ? Object.values(cell).join("").length : String(cell).length), sum), 0);
/** The problems with all the tables of one request together: `says` is who holds them. */
const tablesProblems = (says, tables) => [...(tables.length > REQUEST_TABLES_MAX ? [`${says.many} at most ${REQUEST_TABLES_MAX} tables in all.`] : []), ...(tableChars(tables) > REQUEST_TABLES_TOTAL ? [`${says.long} of at most ${count(REQUEST_TABLES_TOTAL)} characters in all.`] : [])];

/** The problems with one list of details: how many, each one's title, body or table, and images. `max` is a request's or a set question's. */
function detailProblems(path, details, { max, bodyMax, keys }) {
	if (!Array.isArray(details)) return [`${path} is a list.`];
	const out = [];
	if (details.length > max) out.push(`${path} holds at most ${max}.`);
	details.slice(0, max).forEach((detail, i) => {
		if (!isObject(detail) || unknownKeys(detail, keys)) return void out.push(`${path}[${i}] is ${shape(keys)}.`);
		const title = textProblem(`${path}[${i}].title`, detail.title, { max: REQUEST_DETAIL_TITLE_MAX });
		if (title) out.push(title);
		if (detail.table !== undefined && detail.body !== undefined) out.push(`${path}[${i}] holds a body or a table, not both.`);
		else if (detail.table !== undefined) out.push(...tableProblems(`${path}[${i}].table`, detail.table));
		else {
			const body = textProblem(`${path}[${i}].body`, detail.body, { max: bodyMax, body: true });
			if (body) out.push(body);
		}
		if (detail.images !== undefined) out.push(...imageProblems(`${path}[${i}].images`, detail.images));
	});
	return out;
}

/** How many images a list of details names. */
const imagesIn = (details) => (Array.isArray(details) ? details : []).reduce((n, detail) => n + (isObject(detail) && Array.isArray(detail.images) ? detail.images.length : 0), 0);

/** The problems with a set's questions (issue #1566), as sentences, in order. `detailKeys` is what a detail of this runner may hold. */
function setProblems(questions, detailKeys) {
	if (!Array.isArray(questions)) return ["questions is a list."];
	const out = [];
	if (questions.length < 1 || questions.length > REQUEST_QUESTIONS_MAX) out.push(`questions holds 1 to ${REQUEST_QUESTIONS_MAX}.`);
	const seen = [];
	questions.slice(0, REQUEST_QUESTIONS_MAX).forEach((q, i) => {
		const at = `questions[${i}]`;
		if (!isObject(q) || unknownKeys(q, REQUEST_QUESTION_KEYS)) return void out.push(`${at} is ${shape(REQUEST_QUESTION_KEYS)}.`);
		if (typeof q.key !== "string" || !REQUEST_CHOICE_KEY_RE.test(q.key)) out.push(`${at}.key is lower case letters, digits and dashes, starting with a letter, 24 at most.`);
		else if (seen.includes(q.key)) out.push(`${at}.key repeats an earlier key.`);
		else seen.push(q.key);
		for (const [field, max, required, body] of [["name", REQUEST_QUESTION_NAME_MAX, true, false], ["question", REQUEST_QUESTION_LINE_MAX, true, false], ["text", REQUEST_QUESTION_TEXT_MAX, false, true], ["changed", REQUEST_CHANGED_MAX, false, false]]) {
			const problem = textProblem(`${at}.${field}`, q[field], { max, required, body });
			if (problem) out.push(problem);
		}
		if (q.details !== undefined) out.push(...detailProblems(`${at}.details`, q.details, { max: REQUEST_SET_DETAILS_MAX, bodyMax: REQUEST_SET_DETAIL_BODY_MAX, keys: detailKeys }));
		const keys = [];
		if (q.choices !== undefined) {
			if (!Array.isArray(q.choices)) out.push(`${at}.choices is a list.`);
			else {
				if (q.choices.length > REQUEST_SET_CHOICES_MAX) out.push(`${at}.choices holds at most ${REQUEST_SET_CHOICES_MAX}.`);
				q.choices.slice(0, REQUEST_SET_CHOICES_MAX).forEach((choice, k) => {
					const on = `${at}.choices[${k}]`;
					if (!isObject(choice) || unknownKeys(choice, REQUEST_SET_CHOICE_KEYS)) return void out.push(`${on} is ${shape(REQUEST_SET_CHOICE_KEYS)}.`);
					if (typeof choice.key !== "string" || !REQUEST_CHOICE_KEY_RE.test(choice.key)) out.push(`${on}.key is lower case letters, digits and dashes, starting with a letter, 24 at most.`);
					else if (keys.includes(choice.key)) out.push(`${on}.key repeats an earlier key.`);
					else keys.push(choice.key);
					for (const [field, max, required] of [["label", REQUEST_CHOICE_LABEL_MAX, true], ["note", REQUEST_NOTE_MAX, false], ["why", REQUEST_CHOICE_WHY_MAX, false], ["effect", REQUEST_EFFECT_MAX, false], ["undo", REQUEST_UNDO_MAX, false]]) {
						const problem = textProblem(`${on}.${field}`, choice[field], { max, required, trim: field === "label" });
						if (problem) out.push(problem);
					}
				});
			}
		}
		if (q.suggested !== undefined && (typeof q.suggested !== "string" || !keys.includes(q.suggested))) out.push(`${at}.suggested names no choice of this question.`);
	});
	if (questions.reduce((n, q) => n + imagesIn(q?.details), 0) > REQUEST_IMAGES_MAX) out.push(`questions show at most ${REQUEST_IMAGES_MAX} images in all.`);
	out.push(...tablesProblems({ many: "questions show", long: "questions show tables" }, questions.flatMap((q) => tablesIn(q?.details))));
	return out;
}

/** The forge context, normalized: `{ kind, base, repo }` with `base` an http(s) address and no trailing slash, or a folder's project with none, or null. */
export function requestForge(forge) {
	if (isObject(forge) && forge.kind === REQUEST_LOCAL_KIND) return !unknownKeys(forge, ["kind", "base", "repo"]) && forge.base === null && typeof forge.repo === "string" && LOCAL_PROJECT_RE.test(forge.repo) ? { kind: REQUEST_LOCAL_KIND, base: null, repo: forge.repo } : null;
	if (!isObject(forge) || unknownKeys(forge, ["kind", "base", "repo"]) || !REQUEST_FORGE_KINDS.includes(forge.kind)) return null;
	// The repository as the job names it, for the reader: never judged against a ref (a short ref names any repository
	// path of the same forge), and an Azure project's or repository's name may hold a space, so any one line will do.
	if (typeof forge.repo !== "string" || forge.repo.trim() === "" || forge.repo.length > 300 || ONE_LINE_REFUSED_RE.test(forge.repo)) return null;
	if (typeof forge.base !== "string" || forge.base.length > 512) return null;
	let url;
	try {
		url = new URL(forge.base);
	} catch {
		return null;
	}
	if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password || url.search || url.hash) return null;
	return { kind: forge.kind, base: `${url.origin}${url.pathname.replace(/\/+$/, "")}`, repo: forge.repo };
}

/**
 * What a ref names on the forge, `issue`, `pull`, `run` or `item` (an issue or a pull request, on a forge that numbers
 * both from one sequence), or null when it names nothing there. For a folder's project, `task`: one of its own tasks. A short ref is `#N`, or `!N` where the forge numbers
 * merge or pull requests apart (GitLab, Azure), optionally after a repository path of the same forge (`owner/repo#N`;
 * Azure's work items are numbered per organization, so `#N` alone). An address must sit on the forge's own base, and its
 * path must be an issue, a pull or merge request, or a CI run.
 */
export function forgeRefKind(ref, forge) {
	const f = requestForge(forge);
	if (!f || typeof ref !== "string" || ref.length === 0 || ref.length > REQUEST_REF_MAX || ONE_LINE_REFUSED_RE.test(ref) || /\s/.test(ref)) return null;
	if (f.kind === REQUEST_LOCAL_KIND) return ref.startsWith(`${f.repo}-`) && /^[1-9][0-9]{0,9}$/.test(ref.slice(f.repo.length + 1)) ? "task" : null;
	const bang = f.kind === "gitlab" || f.kind === "azure";
	const repoPath = f.kind === "gitlab" ? `${SEGMENT}(?:/${SEGMENT}){1,19}` : `${SEGMENT}/${SEGMENT}`;
	const short = ref.match(new RegExp(`^(?:(${repoPath}))?([#!])(${NUMBER})$`));
	if (short) {
		const [, path, sep] = short;
		if (sep === "!") return bang ? "pull" : null;
		if (f.kind === "azure" && path !== undefined) return null;
		// GitHub and Forgejo number issues and pull requests from one sequence, so `#N` names one of either: an item.
		return bang ? "issue" : "item";
	}
	let url;
	try {
		url = new URL(ref);
	} catch {
		return null;
	}
	const base = new URL(f.base);
	if (url.origin !== base.origin || url.username || url.password || !/^(?:#[A-Za-z0-9_-]{1,100})?$/.test(url.hash)) return null;
	const prefix = base.pathname.replace(/\/+$/, "");
	if (!url.pathname.startsWith(`${prefix}/`)) return null;
	const rest = url.pathname.slice(prefix.length).replace(/\/+$/, "");
	const query = url.search;
	const routes = {
		github: [[`^/${SEGMENT}/${SEGMENT}/issues/${NUMBER}$`, "issue"], [`^/${SEGMENT}/${SEGMENT}/pulls?/${NUMBER}(?:/[a-z-]{1,20})?$`, "pull"], [`^/${SEGMENT}/${SEGMENT}/actions/runs/${NUMBER}(?:/(?:job|jobs|attempts)/${NUMBER})?$`, "run"]],
		forgejo: [[`^/${SEGMENT}/${SEGMENT}/issues/${NUMBER}$`, "issue"], [`^/${SEGMENT}/${SEGMENT}/pulls?/${NUMBER}(?:/[a-z-]{1,20})?$`, "pull"], [`^/${SEGMENT}/${SEGMENT}/actions/runs/${NUMBER}(?:/(?:job|jobs)/${NUMBER})?$`, "run"]],
		gitlab: [[`^/${SEGMENT}(?:/${SEGMENT}){1,19}/-/(?:issues|work_items)/${NUMBER}$`, "issue"], [`^/${SEGMENT}(?:/${SEGMENT}){1,19}/-/merge_requests/${NUMBER}(?:/[a-z-]{1,20})?$`, "pull"], [`^/${SEGMENT}(?:/${SEGMENT}){1,19}/-/(?:pipelines|jobs)/${NUMBER}$`, "run"]],
		azure: [[`^/[^/?#]{1,200}/_workitems/edit/${NUMBER}$`, "issue"], [`^/[^/?#]{1,200}/_git/[^/?#]{1,200}/pullrequest/${NUMBER}$`, "pull"], [`^/[^/?#]{1,200}/_build/results$`, "run"]],
	}[f.kind];
	for (const [pattern, kind] of routes) {
		if (!new RegExp(pattern).test(rest)) continue;
		if (kind === "run" && f.kind === "azure") return new RegExp(`^\\?buildId=${NUMBER}(?:&[A-Za-z]+=[A-Za-z0-9_.-]{1,64}){0,4}$`).test(query) ? "run" : null;
		return query === "" ? kind : null;
	}
	return null;
}

/** The problem with one link's address, as a sentence for `links[i]`, or null. */
function linkUrlProblem(path, value, forge) {
	if (value === undefined) return `${path}.url is missing.`;
	if (typeof value !== "string") return `${path}.url is text.`;
	if (value.length > REQUEST_LINK_URL_MAX) return `${path}.url is longer than ${count(REQUEST_LINK_URL_MAX)} characters.`;
	if (value.trim() === "" || /\s/.test(value) || ONE_LINE_REFUSED_RE.test(value) || !wellFormed(value)) return `${path}.url holds a space or control character.`;
	let url;
	try {
		url = new URL(value);
	} catch {
		return `${path}.url is not an address.`;
	}
	const f = requestForge(forge);
	const httpForge = f !== null && f.base !== null && new URL(f.base).protocol === "http:" ? new URL(f.base).origin : null;
	if (!(url.protocol === "https:" || (url.protocol === "http:" && httpForge !== null && url.origin === httpForge))) return `${path} is not https.`;
	if (url.username || url.password) return `${path}.url holds a user or password.`;
	// Issue #1356: the address as it is stored and drawn, its letters outside ASCII written out (up to 9 bytes each), is
	// held to the same bound, so eight links cannot fill the question record's private request between them.
	if (url.href.length > REQUEST_LINK_URL_MAX) return `${path}.url is longer than ${count(REQUEST_LINK_URL_MAX)} characters once written out.`;
	return null;
}

/** The problems with one detail's images (issue #1405), as sentences: how many, each one's name, each one's caption. */
function imageProblems(path, images) {
	if (!Array.isArray(images)) return [`${path} is a list.`];
	const out = [];
	if (images.length > REQUEST_DETAIL_IMAGES_MAX) out.push(`${path} holds at most ${REQUEST_DETAIL_IMAGES_MAX}.`);
	images.slice(0, REQUEST_IMAGES_MAX).forEach((image, i) => {
		if (!isObject(image) || unknownKeys(image, ["file", "caption"])) return void out.push(`${path}[${i}] is ${shape(["file", "caption"])}.`);
		if (image.file === undefined) out.push(`${path}[${i}].file is missing.`);
		else if (typeof image.file !== "string" || !REQUEST_IMAGE_FILE_RE.test(image.file)) out.push(`${path}[${i}].file is the name of a file in /artifacts: letters, digits, dot, dash and underscore, starting with a letter or digit, 64 at most, with no path or address.`);
		const caption = textProblem(`${path}[${i}].caption`, image.caption, { max: REQUEST_IMAGE_CAPTION_MAX });
		if (caption) out.push(caption);
	});
	return out;
}

/**
 * Every bound the request fields of `args` break, as the sentences the agent reads, in field order; an empty list when
 * none is broken. `ctx` is `{ kind: "question" | "approval", options, forge }`: a question's `options` decide whether it
 * may name choices, and `forge` is the worker's `{ kind, base, repo }`. Fields this contract does not add are not judged
 * here (the tool's schema and the question contract judge those). `images` false (issue #1405) is a runner whose worker did
 * not say it reads a detail's images: a detail that has any is then refused as one with any unknown key is, and so is a report
 * that asks for a photo with `photo` false (issue #1475). `steps` (issue #1743) is true where the runner offers a step that is an object, and
 * then judges what a step points at; false refuses one that is not a line of text; left out it takes both and gives nothing back. `tried`
 * (issue #1745) false refuses what was tried, and a To do that names a site or says what changed. `tables` (issue #1704) false refuses a table in a
 * detail, and `files` false the files of a message, which an always-on automation can't send (left out, it follows `images`). A To do's object (issue #1470) comes with `options: "todo"` and only with it; `wire` true judges the form a runner handed over.
 */
export function requestFieldProblems(args, ctx = {}) {
	const out = [];
	if (!isObject(args)) return ["The arguments are an object."];
	const approval = ctx.kind === "approval";
	const options = ctx.options ?? "free-text";
	const forge = ctx.forge ?? null;
	const detailKeys = ["title", "body", ...(ctx.images === false ? [] : ["images"]), ...(ctx.tables === false ? [] : ["table"])];

	// Issue #1356: a question's summary, plain text that may break lines, under the approval summary's bound. An approval's
	// summary is its tool's own required argument, judged by that tool, so it is never judged here.
	if (!approval && args.summary !== undefined) {
		const summary = textProblem("summary", args.summary, { max: REQUEST_SUMMARY_MAX, body: true });
		if (summary) out.push(summary);
	}

	// Issue #1470: whether the runner offers a To do at all is its tool's to say (PI_REQUEST_TODO); here it is judged.
	if (args.todo !== undefined) {
		if (approval || options !== "todo") out.push("todo comes with options todo, and only with it.");
		else out.push(...todoProblems(args.todo, { wire: ctx.wire === true, photo: ctx.photo !== false, steps: ctx.steps, files: ctx.files ?? ctx.images !== false, tried: ctx.tried !== false }));
	}

	// Issue #1743: work for a person is a To do. Asked with a field for words, nobody can say Done.
	if (ctx.steps === true && ctx.wire !== true && !approval && options === "free-text" && args.egressHosts === undefined) {
		const work = "asks a person for work, and nobody can say Done in a field for words: ask for a To do, cue action with options todo.";
		if (Array.isArray(args.questions)) args.questions.slice(0, REQUEST_QUESTIONS_MAX).forEach((q, i) => { if (typeof q?.question === "string" && !(Array.isArray(q.choices) && q.choices.length > 0) && requestAsksForWork(q.question)) out.push(`questions[${i}] ${work}`); });
		else if (typeof args.question === "string" && requestAsksForWork(args.question)) out.push(`question ${work}`);
	}

	// Issue #1568: what changed since a settled answer. In a set it stands with the question that asks again. Issue #1745: and since a no
	// to a To do.
	const onTodo = options === "todo" && ctx.tried !== false;
	if (args.changed !== undefined) {
		if (approval || (options === "todo" && !onTodo)) out.push("changed comes with a question, and only with one.");
		else if (args.questions !== undefined) out.push("changed goes in each question of a set, not beside it.");
		else {
			const changed = textProblem("changed", args.changed, { max: REQUEST_CHANGED_MAX });
			if (changed) out.push(changed);
		}
	}

	// Issue #1416: hosts to reach, on one free-text question: any other answer could be read as a yes that opened them. Issue #1745: or on
	// a To do, whose report opens nothing either.
	if (args.egressHosts !== undefined) {
		if (approval || (options !== "free-text" && !onTodo)) out.push(`egressHosts comes with options free-text${ctx.tried === false ? "" : " or todo"}, and only with it.`);
		else if (args.questions !== undefined) out.push("egressHosts goes with one question, never with a set.");
		else if (!Array.isArray(args.egressHosts) || args.egressHosts.length < 1 || args.egressHosts.length > REQUEST_EGRESS_HOSTS_MAX) out.push(`egressHosts holds 1 to ${REQUEST_EGRESS_HOSTS_MAX} host names.`);
		else {
			args.egressHosts.forEach((host, i) => {
				const why = requestHostProblem(host);
				if (why !== null) out.push(`egressHosts[${i}] ${why}`);
			});
			if (new Set(args.egressHosts.map((host) => String(host).toLowerCase())).size !== args.egressHosts.length) out.push("egressHosts names a host twice.");
		}
	}

	// Issue #1706: the files it rests on, on a question or a set of them. A To do is an act and rests on none.
	if (args.read !== undefined) {
		if (approval || options === "todo") out.push("read comes with a question, and only with one.");
		else if (!Array.isArray(args.read)) out.push("read is a list.");
		else {
			if (args.read.length > REQUEST_READ_MAX) out.push(`read holds at most ${REQUEST_READ_MAX}.`);
			args.read.slice(0, REQUEST_READ_MAX).forEach((file, i) => {
				if (!isObject(file) || unknownKeys(file, REQUEST_READ_KEYS)) return void out.push(`read[${i}] is ${shape(REQUEST_READ_KEYS)}.`);
				for (const [field, max] of [["path", REQUEST_READ_PATH_MAX], ["found", REQUEST_READ_FOUND_MAX]]) {
					const why = textProblem(`read[${i}].${field}`, file[field], { max });
					if (why) out.push(why);
				}
			});
		}
	}

	// Issue #1566: a set, on a free-text question alone. Its details stand with the question each explains.
	if (args.questions !== undefined) {
		if (approval || options !== "free-text") out.push("questions comes with options free-text, and only with it.");
		else out.push(...setProblems(args.questions, detailKeys));
		if (args.details !== undefined) out.push("details go in each question of a set, not beside it.");
	}

	if (args.priority !== undefined && !REQUEST_PRIORITIES.includes(args.priority)) out.push(`priority is one of ${REQUEST_PRIORITIES.join(", ")}.`);

	if (args.blocks !== undefined) {
		if (!Array.isArray(args.blocks)) out.push("blocks is a list.");
		else {
			if (args.blocks.length > REQUEST_BLOCKS_MAX) out.push(`blocks holds at most ${REQUEST_BLOCKS_MAX}.`);
			args.blocks.slice(0, REQUEST_BLOCKS_MAX).forEach((block, i) => {
				if (!isObject(block) || unknownKeys(block, ["ref", "why"])) return void out.push(`blocks[${i}] is ${shape(["ref", "why"])}.`);
				if (block.ref === undefined) out.push(`blocks[${i}].ref is missing.`);
				else if (typeof block.ref !== "string") out.push(`blocks[${i}].ref is text.`);
				else if (block.ref.length > REQUEST_REF_MAX) out.push(`blocks[${i}].ref is longer than ${REQUEST_REF_MAX} characters.`);
				else if (forgeRefKind(block.ref, forge) === null) out.push(forge?.kind === REQUEST_LOCAL_KIND ? `blocks[${i}].ref is no task of this project, such as ${forge.repo}-12.` : `blocks[${i}].ref is not an item on this forge.`);
				const why = textProblem(`blocks[${i}].why`, block.why, { max: REQUEST_WHY_MAX });
				if (why) out.push(why);
			});
		}
	}

	const keys = [];
	if (args.choices !== undefined) {
		if (!Array.isArray(args.choices)) out.push("choices is a list.");
		else {
			if (approval && args.choices.length > REQUEST_APPROVAL_CHOICES_MAX) out.push(`choices holds at most ${REQUEST_APPROVAL_CHOICES_MAX} beside approve and decline.`);
			if (!approval && options !== "choice") out.push("choices comes with options choice, and only with it.");
			else if (!approval && (args.choices.length < REQUEST_QUESTION_CHOICES_MIN || args.choices.length > REQUEST_QUESTION_CHOICES_MAX)) out.push(`choices holds ${REQUEST_QUESTION_CHOICES_MIN} to ${REQUEST_QUESTION_CHOICES_MAX}.`);
			args.choices.slice(0, REQUEST_QUESTION_CHOICES_MAX).forEach((choice, i) => {
				if (!isObject(choice) || unknownKeys(choice, ["key", "label", "effect"])) return void out.push(`choices[${i}] is ${shape(["key", "label", "effect"])}.`);
				if (typeof choice.key !== "string" || !REQUEST_CHOICE_KEY_RE.test(choice.key)) out.push(`choices[${i}].key is lower case letters, digits and dashes, starting with a letter, 24 at most.`);
				else if (approval && REQUEST_APPROVAL_OWN.includes(choice.key)) out.push(`choices[${i}].key is taken: approve and decline are the gate's own.`);
				else if (keys.includes(choice.key)) out.push(`choices[${i}].key repeats an earlier key.`);
				else keys.push(choice.key);
				const label = textProblem(`choices[${i}].label`, choice.label, { max: REQUEST_CHOICE_LABEL_MAX, trim: true });
				if (label) out.push(label);
				const effect = textProblem(`choices[${i}].effect`, choice.effect, { max: REQUEST_EFFECT_MAX, required: false });
				if (effect) out.push(effect);
			});
		}
	} else if (!approval && options === "choice") out.push(`choices holds ${REQUEST_QUESTION_CHOICES_MIN} to ${REQUEST_QUESTION_CHOICES_MAX}.`);

	if (args.recommendation !== undefined) {
		const r = args.recommendation;
		if (!isObject(r) || unknownKeys(r, ["choice", "sure", "why", "change"])) out.push(`recommendation is ${shape(["choice", "sure", "why", "change"])}.`);
		else {
			const named = approval ? [...REQUEST_APPROVAL_OWN, ...keys] : options === "choice" ? keys : options === "approve-decline" ? [...REQUEST_APPROVAL_OWN] : [];
			if (!approval && options === "free-text") out.push("recommendation.choice names no choice: a free-text question has none.");
			else if (!approval && options === "todo") out.push("recommendation.choice names no choice: a To do has none.");
			else if (typeof r.choice !== "string" || !named.includes(r.choice)) out.push("recommendation.choice names no choice.");
			if (!REQUEST_SURE.includes(r.sure)) out.push(`recommendation.sure is one of ${REQUEST_SURE.join(", ")}.`);
			const why = textProblem("recommendation.why", r.why, { max: REQUEST_RECOMMENDATION_WHY_MAX });
			if (why) out.push(why);
			const change = textProblem("recommendation.change", r.change, { max: REQUEST_RECOMMENDATION_CHANGE_MAX, required: false });
			if (change) out.push(change);
		}
	}

	if (args.details !== undefined && args.questions === undefined) {
		out.push(...detailProblems("details", args.details, { max: REQUEST_DETAILS_MAX, bodyMax: REQUEST_DETAIL_BODY_MAX, keys: detailKeys }));
		if (imagesIn(args.details) > REQUEST_IMAGES_MAX) out.push(`details hold at most ${REQUEST_IMAGES_MAX} images in all.`);
		out.push(...tablesProblems({ many: "details hold", long: "details hold tables" }, tablesIn(args.details)));
	}

	if (args.links !== undefined) {
		if (!Array.isArray(args.links)) out.push("links is a list.");
		else {
			if (args.links.length > REQUEST_LINKS_MAX) out.push(`links holds at most ${REQUEST_LINKS_MAX}.`);
			args.links.slice(0, REQUEST_LINKS_MAX).forEach((link, i) => {
				if (!isObject(link) || unknownKeys(link, ["label", "url"])) return void out.push(`links[${i}] is ${shape(["label", "url"])}.`);
				const label = textProblem(`links[${i}].label`, link.label, { max: REQUEST_LINK_LABEL_MAX });
				if (label) out.push(label);
				const url = linkUrlProblem(`links[${i}]`, link.url, forge);
				if (url) out.push(url);
			});
		}
	}
	return out;
}

/** One step as sent (issue #1743): a line as it is, an object with an empty list left out and no line break after its command. */
function pickStep(step) {
	if (!isObject(step)) return step;
	const out = Object.fromEntries(REQUEST_STEP_KEYS.filter((key) => step[key] !== undefined && !(Array.isArray(step[key]) && step[key].length === 0)).map((key) => [key, step[key]]));
	if (out.command !== undefined) out.command = out.command.replace(/\n+$/, "");
	if (Array.isArray(out.message?.files) && out.message.files.length === 0) out.message = Object.fromEntries(Object.entries(out.message).filter(([key]) => key !== "files"));
	return out;
}

/**
 * A To do's object as the runner hands it over (issue #1470), or null when the call sent nothing in it: the parts sent alone,
 * an empty list as none, and its cost marked as the estimate it is.
 */
function pickTodo(todo) {
	if (!isObject(todo)) return null;
	const out = {};
	if (Array.isArray(todo.steps) && todo.steps.length > 0) out.steps = todo.steps.map(pickStep);
	if (todo.neededBy !== undefined) out.neededBy = { date: todo.neededBy.date, why: todo.neededBy.why };
	if (todo.outsideCost !== undefined) out.outsideCost = { amount: todo.outsideCost.amount, currency: todo.outsideCost.currency, ...(todo.outsideCost.note !== undefined ? { note: todo.outsideCost.note } : {}), basis: REQUEST_TODO_BASIS };
	const sent = (value, keys) => Object.fromEntries(keys.filter((key) => value?.[key] !== undefined && value[key] !== false).map((key) => [key, value[key]]));
	const report = sent(todo.report, REQUEST_TODO_REPORT);
	if (Object.keys(report).length > 0) out.report = report;
	if (todo.for !== undefined) out.for = todo.for;
	const effects = sent(todo.effects, REQUEST_TODO_EFFECTS);
	if (Object.keys(effects).length > 0) out.effects = effects;
	if (Array.isArray(todo.tried) && todo.tried.length > 0) out.tried = todo.tried.map((one) => ({ did: one.did.trim(), ended: one.ended.trim() }));
	return Object.keys(out).length > 0 ? out : null;
}

/** One list of details as sent, an empty image list left out. */
const pickDetails = (details) => details.map((d) => ({ title: d.title, ...(d.table !== undefined ? { table: { columns: [...d.table.columns], rows: d.table.rows.map((row) => row.map((cell) => (isObject(cell) ? { ...cell } : cell))) } } : { body: d.body }), ...(Array.isArray(d.images) && d.images.length > 0 ? { images: d.images.map((image) => ({ file: image.file, caption: image.caption })) } : {}) }));

/** A set's questions as the runner hands them over (issue #1566): the parts sent alone, an empty list as none. */
function pickQuestions(questions) {
	return questions.map((q) => ({
		key: q.key,
		name: q.name,
		question: q.question,
		...(q.text !== undefined ? { text: q.text } : {}),
		...(Array.isArray(q.details) && q.details.length > 0 ? { details: pickDetails(q.details) } : {}),
		...(Array.isArray(q.choices) && q.choices.length > 0 ? { choices: q.choices.map((c) => ({ ...Object.fromEntries(REQUEST_SET_CHOICE_KEYS.filter((key) => c[key] !== undefined).map((key) => [key, c[key]])), label: c.label.trim() })) } : {}),
		...(q.suggested !== undefined ? { suggested: q.suggested } : {}),
		...(q.changed !== undefined ? { changed: q.changed } : {}),
	}));
}

/**
 * Which question a text asks (issue #1568): its first line with words in it, on one line, at most `REQUEST_QUESTION_LINE_MAX`
 * characters. A mark of a heading, a list or a quote before it is not part of it. "" for a text with no such line.
 */
export function questionLine(text) {
	if (typeof text !== "string") return "";
	for (const raw of text.split("\n")) {
		const line = raw.replace(/^[\s#>*_-]+/, "").replace(/[*_`]+/g, "").replace(/\s+/g, " ").trim();
		if (/\p{L}/u.test(line)) return line.slice(0, REQUEST_QUESTION_LINE_MAX).trim();
	}
	return "";
}

/**
 * A set as one text (issue #1566): what the next run, a forge reader, an answer rule and a console of an earlier release read
 * of it. Every question with its name, its choices by key and label, and the one pi suggests. The longest set the bounds let
 * through is under 3,000 characters, inside the question's own bound of 4,000 (`worker/test/request-contract.test.mjs`).
 */
export function questionSetText(questions) {
	const one = (q, i) => [`${i + 1}. ${q.name}: ${q.question}`, ...(q.choices ?? []).map((c) => `   ${c.key}: ${c.label}${c.key === q.suggested ? " (suggested)" : ""}`)].join("\n");
	return [questions.length === 1 ? "One question, with its choices or in your own words." : `${questions.length} questions, answered together. Each takes a choice or your own words.`, ...questions.map(one)].join("\n\n");
}

/**
 * The request fields of a call, as the runner hands them over (the "wire form"), or null when the call sent none. Only
 * the fields sent appear, and an empty list counts as not sent. An approval keeps its `choices` (`{ key, label, effect? }`);
 * a question's choices already travel in its ask as `{ key, label }`, the rule every older reader holds, so its wire form
 * carries only what is new about them: `effects`, each choice's effect by its key. Judge the call with
 * `requestFieldProblems` first; this picks, it does not judge.
 */
export function pickRequestFields(args, { kind } = {}) {
	if (!isObject(args)) return null;
	const out = {};
	// Issue #1356: a question's summary rides its wire form; an approval's stays its tool's own argument.
	if (kind !== "approval" && args.summary !== undefined) out.summary = args.summary;
	if (kind !== "approval" && args.changed !== undefined) out.changed = args.changed;
	const todo = kind === "approval" ? null : pickTodo(args.todo);
	if (todo !== null) out.todo = todo;
	if (kind !== "approval" && Array.isArray(args.egressHosts) && args.egressHosts.length > 0) out.egressHosts = args.egressHosts.map((host) => host.toLowerCase());
	if (kind !== "approval" && Array.isArray(args.read) && args.read.length > 0) out.read = args.read.map((file) => ({ path: file.path.trim(), found: file.found.trim() }));
	if (args.priority !== undefined) out.priority = args.priority;
	if (Array.isArray(args.blocks) && args.blocks.length > 0) out.blocks = args.blocks.map((b) => ({ ref: b.ref, why: b.why }));
	if (Array.isArray(args.choices) && args.choices.length > 0) {
		if (kind === "approval") out.choices = args.choices.map((c) => ({ key: c.key, label: c.label.trim(), ...(c.effect !== undefined ? { effect: c.effect } : {}) }));
		else {
			const effects = Object.fromEntries(args.choices.filter((c) => c.effect !== undefined).map((c) => [c.key, c.effect]));
			if (Object.keys(effects).length > 0) out.effects = effects;
		}
	}
	if (args.recommendation !== undefined) out.recommendation = { choice: args.recommendation.choice, sure: args.recommendation.sure, why: args.recommendation.why, ...(args.recommendation.change !== undefined ? { change: args.recommendation.change } : {}) };
	if (kind !== "approval" && Array.isArray(args.questions) && args.questions.length > 0) out.questions = pickQuestions(args.questions);
	if (Array.isArray(args.details) && args.details.length > 0) out.details = pickDetails(args.details);
	if (Array.isArray(args.links) && args.links.length > 0) out.links = args.links.map((l) => ({ label: l.label, url: l.url }));
	return Object.keys(out).length > 0 ? out : null;
}

// Issue #1356: a question's wire form also carries `summary`, sent only by a runner whose worker wrote PI_REQUEST_SUMMARY,
// since a worker of an earlier release refuses a wire form with a key it does not know. Issue #1470: and `todo`, on the same
// terms, only under PI_REQUEST_TODO. Issue #1566: and `questions`, only under PI_REQUEST_QUESTIONS. Issue #1568:
// and `changed`, there and in a set's question, only under PI_REQUEST_SETTLED. Issue #1416: and `egressHosts`, only under PI_REQUEST_EGRESS.
// Issue #1475: and a photo in a To do's report, only under PI_REQUEST_PHOTO. Issue #1706: and `read`, only under PI_REQUEST_READ.
// Issue #1743: and a step that is an object, only under PI_REQUEST_STEPS. Issue #1745: and what was tried, with a To do's sites and what
// changed, only under PI_REQUEST_TRIED. Issue #1704: and a table in a detail, only under PI_REQUEST_TABLES.
const WIRE_KEYS = Object.freeze({ question: ["summary", "changed", "todo", "questions", "egressHosts", "read", "priority", "blocks", "effects", "recommendation", "details", "links"], approval: ["priority", "blocks", "choices", "recommendation", "details", "links"] });

/**
 * Every bound a wire form read back from a file breaks (the worker's check of what a runner handed over), as
 * `requestFieldProblems` words it; an empty list when it holds. `ctx` is the call's `{ kind, options, forge }`, and for a
 * question its ask's `choices` (`{ key, label }`), which the effects must name. A wire form with nothing in it, or with a
 * field this kind does not carry, is refused.
 */
export function requestWireProblems(request, ctx = {}) {
	const kind = ctx.kind === "approval" ? "approval" : "question";
	if (!isObject(request) || Object.keys(request).length === 0) return ["request holds no field."];
	if (unknownKeys(request, WIRE_KEYS[kind])) return [`request is ${shape(WIRE_KEYS[kind])}.`];
	// The wire form leaves an empty list out (`pickRequestFields`), so one read back is not one a runner of this contract
	// wrote; the stores' scripts would re-encode it as an object, too.
	const empty = ["egressHosts", "read", "blocks", "choices", "details", "links"].filter((field) => Array.isArray(request[field]) && request[field].length === 0);
	if (Array.isArray(request.details)) request.details.forEach((detail, i) => { if (Array.isArray(detail?.images) && detail.images.length === 0) empty.push(`details[${i}].images`); });
	if (Array.isArray(request.questions)) request.questions.forEach((q, i) => { for (const field of ["details", "choices"]) if (Array.isArray(q?.[field]) && q[field].length === 0) empty.push(`questions[${i}].${field}`); });
	if (isObject(request.todo)) {
		if (Object.keys(request.todo).length === 0) empty.push("todo");
		for (const list of ["steps", "tried"]) if (Array.isArray(request.todo[list]) && request.todo[list].length === 0) empty.push(`todo.${list}`);
		if (Array.isArray(request.todo.steps)) request.todo.steps.forEach((step, i) => { for (const [field, list] of [["parts", step?.parts], ["message.files", step?.message?.files]]) if (Array.isArray(list) && list.length === 0) empty.push(`todo.steps[${i}].${field}`); });
		for (const part of ["report", "effects"]) if (isObject(request.todo[part]) && Object.keys(request.todo[part]).length === 0) empty.push(`todo.${part}`);
	}
	if (empty.length > 0) return empty.map((field) => `request.${field} is empty.`);
	if (kind === "approval") return requestFieldProblems(request, { ...ctx, kind });
	const choices = Array.isArray(ctx.choices) ? ctx.choices : [];
	const { effects, ...rest } = request;
	if (effects !== undefined && (!isObject(effects) || Object.keys(effects).length === 0 || Object.keys(effects).some((key) => !choices.some((c) => c.key === key)))) return ["request.effects names a choice the question does not offer."];
	const merged = { ...rest, ...(choices.length > 0 ? { choices: choices.map((c) => ({ key: c.key, label: c.label, ...(effects && Object.hasOwn(effects, c.key) ? { effect: effects[c.key] } : {}) })) } : {}) };
	return requestFieldProblems(merged, { ...ctx, kind, wire: true });
}

/** Every detail a request holds: its own, or in a set (issue #1566) each question's, in order. */
export function requestDetailsOf(request) {
	const own = Array.isArray(request?.details) ? request.details : [];
	return [...own, ...(Array.isArray(request?.questions) ? request.questions : []).flatMap((q) => (Array.isArray(q?.details) ? q.details : []))];
}

/**
 * The run record's whole share of a request (INT-RUN-HISTORY-FILE-CONTRACT): its priority and how many blocks, choices,
 * details and links it carries, and, where it shows any, how many images (issue #1405: one held back is not shown, so not
 * counted, as a link held back is not). A set (issue #1566) says how many `questions` it holds; what each of them holds is not
 * counted, since a reader of an earlier release takes no record with more choices or details than one question may have. No
 * text, no key, no name, no address.
 */
export function requestCounts(request, { choices = 0 } = {}) {
	const n = (list) => (Array.isArray(list) ? list.length : 0);
	const questions = n(request?.questions);
	const images = requestDetailsOf(request).reduce((sum, detail) => sum + (Array.isArray(detail?.images) ? detail.images.filter((image) => image?.held === undefined).length : 0), 0);
	return { priority: REQUEST_PRIORITIES.includes(request?.priority) ? request.priority : REQUEST_DEFAULT_PRIORITY, blocks: n(request?.blocks), choices: Math.max(n(request?.choices), choices), details: n(request?.details), links: n(request?.links), ...(images > 0 ? { images } : {}), ...(questions > 0 ? { questions } : {}) };
}

/**
 * The file an approval's runner writes beside its session file at a completed `awaiting-approval` exit (issue #1238):
 * `{ version, action, toolCallId, summary, request?, patch? }`, the private copy of the summary and the request fields in their
 * wire form. Only its digest (`approvalDigest`, sha256 of its exact bytes, as `askDigestOf` makes it) rides the SIGNED exit
 * line, so the worker reads the file only when the runner it started wrote it. It is written only where the worker wrote
 * PI_REQUEST_FIELDS, so no older worker meets it.
 */
export const APPROVAL_FILE = "approval.json";
export const APPROVAL_FILE_VERSION = 1;
export const APPROVAL_FILE_MAX_BYTES = 262144;
/** Issue #1571: the one action whose file also holds `patch`, the change to protected files a run proposes, and its bound (protected-paths.mjs has both). */
export const APPROVAL_PATCH_ACTION = "protected-change";
export const APPROVAL_PATCH_MAX_BYTES = 65_536;
const APPROVAL_ACTION_RE = /^[a-z][a-z0-9-]*(?::[a-z][a-z0-9-]*)?$/;
const APPROVAL_CALL_ID_RE = /^[A-Za-z0-9_.:|/-]{1,256}$/;

/** The file's text. `request` is omitted when the call sent none. */
export function approvalFileText({ action, toolCallId, summary, request = null, patch = null }) {
	return JSON.stringify({ version: APPROVAL_FILE_VERSION, action, toolCallId, summary, ...(request ? { request } : {}), ...(patch !== null ? { patch } : {}) });
}

/**
 * The file, parsed and held to the contract, or null for anything else: a newer version, an unknown field, an action or
 * call id outside the gate grammar, a summary over its bound, or request fields that break a bound against `forge`.
 */
export function parseApprovalFile(text, { forge = null } = {}) {
	let doc;
	try {
		doc = JSON.parse(text);
	} catch {
		return null;
	}
	if (!isObject(doc) || doc.version !== APPROVAL_FILE_VERSION || unknownKeys(doc, ["version", "action", "toolCallId", "summary", "request", "patch"])) return null;
	if (typeof doc.action !== "string" || doc.action.length > 80 || !APPROVAL_ACTION_RE.test(doc.action) || typeof doc.toolCallId !== "string" || !APPROVAL_CALL_ID_RE.test(doc.toolCallId)) return null;
	if (typeof doc.summary !== "string" || doc.summary.length > REQUEST_SUMMARY_MAX || !wellFormed(doc.summary)) return null;
	if (doc.request !== undefined && (forge === null || requestWireProblems(doc.request, { kind: "approval", forge }).length > 0)) return null;
	// Issue #1571: the patch belongs to that one action, and a request for it without one is none.
	if ((doc.action === APPROVAL_PATCH_ACTION) !== (doc.patch !== undefined) || (doc.patch !== undefined && (typeof doc.patch !== "string" || !wellFormed(doc.patch) || new TextEncoder().encode(doc.patch).length > APPROVAL_PATCH_MAX_BYTES))) return null;
	return { version: APPROVAL_FILE_VERSION, action: doc.action, toolCallId: doc.toolCallId, summary: doc.summary, ...(doc.request !== undefined ? { request: doc.request } : {}), ...(doc.patch !== undefined ? { patch: doc.patch } : {}) };
}
