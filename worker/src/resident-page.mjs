/**
 * A resident's living page (issue #1164, `INT-RESIDENT-RUNTIME-CONTRACT` "Its page"): `page.json` in its `/pages`
 * folder, which the worker reads beside its other pages (resident-pages.mjs) and judges here, PURE, before it is
 * published for every console (`resident:page:<name>`, resident-state.mjs).
 *
 * THE FORMAT, version 1 to 5 (issue #1462: 2 is 1 and a To do; issue #1743: 3 is 2 and a step that is an object; issue #1704: 4 is 3 and a picture or a table;
 * issue #1653: 5 is 4 and a photo in a report), and every rule is a refusal of the WHOLE page
 * (`page-invalid`), the last good page staying:
 *   - the file at most `RESIDENT_PAGE_MAX_BYTES` (64 KiB) and `RESIDENT_PAGE_QUESTION_BYTES` (8 KiB) more for each
 *     `question` block it holds, the page without them at most 64 KiB written compactly (else `page-too-big`), valid
 *     UTF-8 JSON, one object of exactly `version` (the first of those that knows what the page holds, or a later one), `updatedAt`
 *     (a UTC time to the second, `...Z`), `tone` (one of `RESIDENT_PAGE_TONES`), `summary` (one line of at most 200
 *     characters) and `blocks` (at most 20 besides its question blocks, which have their own cap);
 *   - a block is `numbers` (1 to 6 items of `label` at most 40 characters, an integer `value` and an optional `tone`),
 *     `table` (a `title`, 1 to 6 `columns` and at most 50 `rows`, each as long as the columns, a cell a text of at most
 *     80 characters, an integer, `{ item }` (`<forge>:<owner>/<name>#<n>` on one of the four forges), `{ job }` (a run id),
 *     `{ time }` (a UTC time to the second) or `{ status, text? }` (a tone and at most 40 characters)), `list` (a
 *     `title` and at most 20 items of at most 2,000 characters) or `text` (at most 2,000 characters);
 *   - a `question` block (issue #1166) is taken only where the entry asks questions (`pages.questions`, the reader's
 *     `questions`), else the page is refused as `page-question-unsupported`: `key` (a question key, distinct on the
 *     page), `cue` and `options` as a skill's question uses them (`choice` with its `choices`), `question` (the text, 1
 *     to 4,000 characters), an optional `item` (an item cell's shape) and, since issue #1495, an optional `request` (a
 *     job's question's request fields, judged by its contract against the item's forge: `questionBlockOk`). More than
 *     `RESIDENT_PAGE_QUESTIONS_MAX` (50) refuses the page as `page-questions-too-many`;
 *   - a To do (issue #1462) is a `question` block of `cue: "action"` and `options: "todo"`, the two together, on a page of
 *     version 2 or later; its `request` may carry `todo`, a job's To do's object in its bounds (steps, the day it is needed by,
 *     a cost outside, what it wants back, whom it is for, what it does next), and no choice. A version 1 page that holds one
 *     is refused as before, so version 1 means on this worker what it meant on the one before;
 *   - a step of a To do (issue #1743) is a line of text, or on a page of version 3 an object that holds the command, the page or
 *     the message itself, in a job's bounds, its `message` with no `files` (a resident keeps none that a console serves). A step
 *     that only names a file or an address is taken, since nobody writes it anew while a person waits, and the worker's log says
 *     which one (`resident_todo_points`);
 *   - a detail of a question's or a To do's `request` (issue #1704), on a page of version 4, may show `images`, each the name of a
 *     file at the top of `/pages`, and may hold a `table` in place of its `body`, both in a job's bounds. The pictures are kept with
 *     the question when it is asked (resident-pictures.mjs), for an operator alone;
 *   - a To do's `report` (issue #1653), on a page of version 5, may ask for a `photo`, which reaches the resident as a file beside its answer;
 *   - every key strict (a field no block holds refuses it), no control character but a text block's line breaks.
 *
 * VERSION 2 AND AN OLDER WORKER (issue #1462). A worker before this one takes version 1 alone and refuses any other number
 * as `page-invalid`, keeping the last good page, so a page that asks for a To do is refused WHOLE there, its other questions
 * with it. Its worker therefore says which versions it reads: `PI_RESIDENT_PAGE_VERSION` in the resident's environment
 * (resident-container.mjs) is the newest, 5 here, set beside `PI_RESIDENT_QUESTIONS`; an older worker sets none, which a
 * resident reads as 1 and asks no To do. A resident that writes 2 all the same meets that older worker's refusal, said on its
 * page and its feed like any other, and nothing it asked before is lost: the last good page's questions stay open.
 * REJECTED: a To do in its own file beside page.json, which an older worker never reads, so the To do would be asked of
 * nobody and the resident would wait in silence; and a page-level flag inside version 1, which an older worker refuses
 * exactly as it refuses a new version, while saying less.
 * Where issue #1164 leaves a rule open, the design's example checker fills it (no fractional seconds, a text cell of at
 * most 80 characters, items on the four forges), and a title is at most 80 characters and a column's name 40.
 *
 * WHAT IS KEPT. Every string is cleaned of the resident's own secret values (`makeRedactor`) before the rules are
 * judged, so a value a key held never reaches a console, and a structured field it touched (an item, a run id, a time)
 * no longer matches its rule and refuses the page. Links are NOT decided here: an item and a run id are kept as written,
 * and a reader of the full page links an item only for a repository the entry `reads` and a run only where it exists
 * (`residentPageView`, admin). The page is data, never served as a file: no HTML of the resident's is ever rendered, so
 * HTML in a cell is text.
 *
 * `head` is what every console's live state carries: the tone, the summary, the resident's time and the counts per kind,
 * never the rest of the page.
 */
import { createHash } from "node:crypto";
import { FORGE_KINDS } from "./forges.mjs";
import { normalizeChoices, QUESTION_CUES, QUESTION_KEY_RE, QUESTION_OPTIONS, QUESTION_TODO_CUE, QUESTION_TODO_OPTIONS, questionTextValid } from "./question-contract.mjs";
import { makeRedactor } from "./redact-secrets.mjs";
import { REQUEST_BLOCKS_MAX, REQUEST_LINK_LABEL_MAX, REQUEST_LINK_URL_MAX, REQUEST_LINKS_MAX, REQUEST_REF_MAX, REQUEST_TODO_BASIS, REQUEST_WHY_MAX, requestForge, requestWireProblems } from "./request-contract.mjs";
import { redactAsRead } from "./unseen.mjs";

/**
 * The largest `page.json` of an entry that asks no questions, in bytes, past which it is refused unread
 * (`page-too-big`); and, for one that asks, the room of everything but its question blocks, written compactly, so the
 * blocks a console draws whole stay as large as they were and only the questions' own room grows with their count.
 */
export const RESIDENT_PAGE_MAX_BYTES = 65536;
/**
 * The bytes each `question` block brings to its page beside `RESIDENT_PAGE_MAX_BYTES` (issue #1166, the cap raised from
 * three): twice a question's 4,000 characters, so a page of the longest plain-text questions, each with four choices and
 * an item, fits at any count, while the room is still a fixed bound of the questions it asks. Rejected: one larger cap
 * for every page that asks, which let a page that asks few questions, or none, grow to the most a page may hold, and let
 * its other blocks (which a console draws whole) take the room its questions bring.
 */
export const RESIDENT_PAGE_QUESTION_BYTES = 8192;
/** The newest page version this worker reads (issue #1462), which it tells its residents (`PI_RESIDENT_PAGE_VERSION`). */
export const RESIDENT_PAGE_VERSION = 5;
/** The versions a page may declare, each a superset of the one before it. */
export const RESIDENT_PAGE_VERSIONS = Object.freeze([1, 2, 3, 4, 5]);
/** The first version a To do may stand on (issue #1462). */
export const RESIDENT_PAGE_TODO_VERSION = 2;
/** The first version a step of a To do may be an object on (issue #1743), and a To do may say what was tried, name a site and say what changed (#1745). */
export const RESIDENT_PAGE_STEPS_VERSION = 3;
/** The first version a detail of a question's request may show pictures or hold a table on (issue #1704). */
export const RESIDENT_PAGE_PICTURES_VERSION = 4;
/** The first version a To do's report may ask for a photo on (issue #1653). */
export const RESIDENT_PAGE_PHOTO_VERSION = 5;
/** A page's tones, and a number's or a status cell's. */
export const RESIDENT_PAGE_TONES = Object.freeze(["ok", "attention", "failed", "idle"]);
/**
 * The block types a page may hold; a `question` block (issue #1166) only where the entry asks questions, and refused by
 * name where it does not.
 */
export const RESIDENT_PAGE_BLOCKS = Object.freeze(["numbers", "table", "list", "text", "question"]);
/** Why a page was refused, each keeping the last good page. */
export const RESIDENT_PAGE_REFUSALS = Object.freeze(["page-too-big", "page-invalid", "page-question-unsupported", "page-questions-too-many"]);
/**
 * The most `question` blocks one page holds (issue #1166). It was three, which made a resident that has more waiting on
 * its owner leave the rest off its page, so the owner never saw them; the resident that needed more waits on about 30.
 * Fifty leaves it room, and every cost a page's questions carry is a small multiple of it: the bytes a page may hold
 * (`residentPageMaxBytes`), what a console draws of them (their words cut, admin `RESIDENT_WORDS_SHOWN`), the residents'
 * own bound on a console's read of open questions (admin `OPEN_RESIDENT_QUESTIONS_MAX`, two residents at the cap; a test
 * pins that one always fits), the questions a resident may open an hour and the records it may keep
 * (`QUESTION_RESIDENT_OPENS_MAX`). Two hundred, the console's whole read, was tried first and refused in review: one
 * resident filled that read, and a page of its longest questions outgrew a console's live stream. Rejected: a per-entry
 * setting under `pages`, a triggers file field an earlier loader refuses by name, for a number every one of those bounds
 * would then have to follow. The question store's per-resident open cap (`QUESTION_CAP_PER_RESIDENT`) is this, so a
 * page's questions never supersede one another (a test pins the pair).
 */
export const RESIDENT_PAGE_QUESTIONS_MAX = 50;
/** The refusal of a page past its bytes (`residentPageMaxBytes`, then its questions' own), which the reader says without reading it. */
export const RESIDENT_PAGE_TOO_BIG = "page-too-big";
/**
 * The caps, in characters (code points) or entries. `blocks` counts the page's blocks besides its `question` blocks
 * (issue #1166), which `RESIDENT_PAGE_QUESTIONS_MAX` bounds: a page asks everything that waits without giving up a block.
 */
export const RESIDENT_PAGE_CAPS = Object.freeze({ summary: 200, blocks: 20, numbers: 6, label: 40, columns: 6, rows: 50, cell: 80, title: 80, list: 20, text: 2000 });

/**
 * The most bytes a `page.json` is read to: `RESIDENT_PAGE_MAX_BYTES`, or where the entry asks questions (`questions`),
 * that and `RESIDENT_PAGE_QUESTION_BYTES` for each of the most question blocks a page holds (464 KiB in all). The
 * judge then holds a page to its own count of question blocks.
 */
export function residentPageMaxBytes({ questions = false } = {}) {
	return RESIDENT_PAGE_MAX_BYTES + (questions === true ? RESIDENT_PAGE_QUESTIONS_MAX * RESIDENT_PAGE_QUESTION_BYTES : 0);
}
/** The forges an item may name: the four the worker runs jobs on (`FORGE_KINDS`), the name a `reads` repository starts with. */
export const RESIDENT_PAGE_FORGES = FORGE_KINDS;

const TIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const ITEM_RE = new RegExp(`^(${RESIDENT_PAGE_FORGES.join("|")}):([A-Za-z0-9._-]+(?:/[A-Za-z0-9._-]+)+)#([1-9][0-9]{0,9})$`);
const JOB_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;
/** Every C0 and C1 control and DEL; a text block's own line breaks are allowed by `TEXT_CONTROL`. */
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
const TEXT_CONTROL = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/;

const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const length = (s) => [...s].length;
/** Whether `obj`'s keys are all among `allowed` and include every one of `required`. */
const keysOk = (obj, allowed, required = allowed) => Object.keys(obj).every((k) => allowed.includes(k)) && required.every((k) => Object.hasOwn(obj, k));
/** Whether `s` is a UTC time to the second that names a real instant. */
const timeOk = (s) => typeof s === "string" && TIME_RE.test(s) && new Date(s).toISOString() === `${s.slice(0, 19)}.000Z`;
const lineOk = (s, max) => typeof s === "string" && !CONTROL.test(s) && length(s) <= max;

/** An item cell's parts, or null: `{ forge, repo, number }`, `repo` the forge-qualified repository a `reads` entry names. */
export function residentPageItemOf(item) {
	const m = typeof item === "string" ? ITEM_RE.exec(item) : null;
	return m === null ? null : { forge: m[1], repo: `${m[1]}:${m[2]}`, number: Number(m[3]) };
}

/**
 * Every string in `value`, cleaned by `redact` as a reader reads it (`redactAsRead`, issue #1238), the structure kept. One
 * with no secret stays as written, a control character or a direction mark with it, so the page's own rules judge that.
 */
function cleaned(value, redact) {
	if (typeof value === "string") return redactAsRead(value, redact);
	if (Array.isArray(value)) return value.map((v) => cleaned(v, redact));
	if (isPlainObject(value)) return Object.fromEntries(Object.keys(value).map((k) => [k, cleaned(value[k], redact)]));
	return value;
}

function cellOk(c) {
	if (typeof c === "string") return lineOk(c, RESIDENT_PAGE_CAPS.cell);
	if (typeof c === "number") return Number.isSafeInteger(c);
	if (!isPlainObject(c)) return false;
	if (Object.hasOwn(c, "status")) return keysOk(c, ["status", "text"], ["status"]) && RESIDENT_PAGE_TONES.includes(c.status) && (c.text === undefined || lineOk(c.text, RESIDENT_PAGE_CAPS.label));
	const keys = Object.keys(c);
	if (keys.length !== 1) return false;
	if (keys[0] === "item") return residentPageItemOf(c.item) !== null;
	if (keys[0] === "job") return typeof c.job === "string" && JOB_RE.test(c.job);
	if (keys[0] === "time") return timeOk(c.time);
	return false;
}

/**
 * The cues and options a page's question may name, by the page's version: a skill's, but for a To do's (issue #1470) on a
 * version 1 page, which an older worker reads the same way; version 2 (issue #1462) takes the To do too. Its report reaches
 * the resident's /inbox as an answer does, and starts no run (resident-questions.mjs).
 */
const PAGE_CUES_V1 = Object.freeze(QUESTION_CUES.filter((cue) => cue !== QUESTION_TODO_CUE));
const PAGE_OPTIONS_V1 = Object.freeze(QUESTION_OPTIONS.filter((options) => options !== QUESTION_TODO_OPTIONS));
const pageCues = (version) => (version >= RESIDENT_PAGE_TODO_VERSION ? QUESTION_CUES : PAGE_CUES_V1);
const pageOptions = (version) => (version >= RESIDENT_PAGE_TODO_VERSION ? QUESTION_OPTIONS : PAGE_OPTIONS_V1);

/** The web base of GitHub's own pages; the other forges' are the instances the worker is configured with (`forgeHosts`). */
const GITHUB_BASE = "https://github.com";

/**
 * The forge a question block's `request` is judged against (issue #1495): its `item`'s, `{ kind, base, repo }`, as a job's
 * request is judged against the job's (`request-fields.mjs` `requestForgeOf`), or null where the block names no item or the
 * item's forge has no instance configured on this worker. Without one a `blocks` entry names nothing and refuses the page,
 * and a link must be https.
 */
export function residentRequestForge(item, forgeHosts = {}) {
	const m = typeof item === "string" ? ITEM_RE.exec(item) : null;
	if (!m) return null;
	const base = m[1] === "github" ? GITHUB_BASE : forgeHosts?.[m[1]];
	return typeof base === "string" ? requestForge({ kind: m[1], base: base.trim(), repo: m[2] }) : null;
}

/**
 * Whether `b` is a `question` block this release takes (issue #1166): exactly its fields, a key and the cue and options of
 * a skill's question, `choices` with `choice` and only with it, the text by the question store's own rule (and no control
 * character but a line break) and an item of a cell's shape. Issue #1495: and an optional `request`, the request fields of a
 * job's question in the form its runner hands the worker (`summary`, `priority`, `blocks`, `effects`, `recommendation`,
 * `details`, `links`), judged by the same contract (`requestWireProblems`) against its item's forge, a detail with its pictures or its
 * table only on a version 4 page (issue #1704). Issue #1462: on a version 2 page a To do too, its `request.todo` judged
 * by the same contract as a job's.
 */
function questionBlockOk(b, { forgeHosts = {}, stored = false, version = 1 } = {}) {
	if (!keysOk(b, ["type", "key", "cue", "options", "question", "item", "choices", "request"], ["type", "key", "cue", "options", "question"])) return false;
	// The text by the page's own rule too: no control character but a line break, as a text block's.
	if (typeof b.key !== "string" || !QUESTION_KEY_RE.test(b.key) || !pageCues(version).includes(b.cue) || !pageOptions(version).includes(b.options) || !questionTextValid(b.question) || TEXT_CONTROL.test(b.question)) return false;
	// Issue #1462: a To do is its cue and its options together, as a job's is (`normalizedAsk`).
	if ((b.cue === QUESTION_TODO_CUE) !== (b.options === QUESTION_TODO_OPTIONS)) return false;
	if (b.item !== undefined && residentPageItemOf(b.item) === null) return false;
	const choices = b.options === "choice" ? normalizeChoices(b.choices) : null;
	if ((b.options === "choice") !== (choices !== null) || (b.options !== "choice" && b.choices !== undefined)) return false;
	if (b.request === undefined) return true;
	const newest = version >= RESIDENT_PAGE_STEPS_VERSION;
	const steps = newest ? undefined : false;
	// Issue #1416: a resident asks for no host of its own: what it may reach is its entry's, and a person changes that there. Issue #1745: on a To
	// do about an item it may name what was closed to that item's runs, since that opens for the automation that works on it. On an older page all
	// three are refused, so a worker of 5.9.0 and this one agree on what a page of its version holds.
	const todo = b.options === QUESTION_TODO_OPTIONS;
	if (!isPlainObject(b.request) || b.request.read !== undefined || (b.request.egressHosts !== undefined && !(todo && newest && b.item !== undefined))) return false;
	// Issue #1704: a picture or a table on a page of version 4; a message sends no files on any, since a resident keeps none to download.
	const pictures = version >= RESIDENT_PAGE_PICTURES_VERSION;
	const parts = { images: pictures, tables: pictures, files: false, photo: version >= RESIDENT_PAGE_PHOTO_VERSION, steps, tried: newest };
	// A page its worker judged and stored (`stored`): what depends on the item's forge, a block's ref and a link's host, was judged
	// against the instance that worker is configured with, which a reader elsewhere (a console) may not know; so here a block and a
	// link are held to their shape, and every other field to the contract as before. Rejected: refusing a stored page whose forge this
	// reader cannot name, which dropped a GitLab, Forgejo or Azure resident's page and every question on it from the console.
	if (stored) {
		const { blocks, links, ...rest } = b.request;
		const shaped = (list, max, ok) => list === undefined || (Array.isArray(list) && list.length > 0 && list.length <= max && list.every((e) => isPlainObject(e) && ok(e)));
		const blockOk = (e) => keysOk(e, ["ref", "why", "kind"], ["ref", "why"]) && typeof e.ref === "string" && e.ref.length <= REQUEST_REF_MAX && !/\s/.test(e.ref) && lineOk(e.why, REQUEST_WHY_MAX);
		// A link as the full check parses it (`linkUrlProblem`), its host aside: an address, http or https, with no user or
		// password. Rejected: a pattern of its own, which refused what the full check takes (an `@` in a path, `HTTPS:`) and
		// so dropped a page its worker had taken.
		const urlOk = (u) => {
			if (typeof u !== "string" || u.length > REQUEST_LINK_URL_MAX || !lineOk(u, REQUEST_LINK_URL_MAX) || /\s/.test(u)) return false;
			try {
				const url = new URL(u);
				return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password;
			} catch {
				return false;
			}
		};
		const linkOk = (e) => keysOk(e, ["label", "url"]) && lineOk(e.label, REQUEST_LINK_LABEL_MAX) && urlOk(e.url);
		return shaped(blocks, REQUEST_BLOCKS_MAX, blockOk) && shaped(links, REQUEST_LINKS_MAX, linkOk) && (Object.keys(rest).length === 0 || requestWireProblems(rest, { kind: "question", options: b.options, choices: choices ?? [], forge: null, ...parts }).length === 0);
	}
	return requestWireProblems(b.request, { kind: "question", options: b.options, choices: choices ?? [], forge: residentRequestForge(b.item, forgeHosts), ...parts }).length === 0;
}

/** Why `b` is not a block this release takes on a page of `version`: `page-question-unsupported`, `page-invalid`, or null. */
function blockProblem(b, { questions = false, forgeHosts = {}, stored = false, version = 1 } = {}) {
	if (!isPlainObject(b) || typeof b.type !== "string") return "page-invalid";
	if (b.type === "question") return !questions ? "page-question-unsupported" : questionBlockOk(b, { forgeHosts, stored, version }) ? null : "page-invalid";
	const C = RESIDENT_PAGE_CAPS;
	if (b.type === "numbers") {
		if (!keysOk(b, ["type", "items"]) || !Array.isArray(b.items) || b.items.length < 1 || b.items.length > C.numbers) return "page-invalid";
		return b.items.every((i) => isPlainObject(i) && keysOk(i, ["label", "value", "tone"], ["label", "value"]) && lineOk(i.label, C.label) && Number.isSafeInteger(i.value) && (i.tone === undefined || RESIDENT_PAGE_TONES.includes(i.tone))) ? null : "page-invalid";
	}
	if (b.type === "table") {
		if (!keysOk(b, ["type", "title", "columns", "rows"]) || !lineOk(b.title, C.title) || !Array.isArray(b.columns) || b.columns.length < 1 || b.columns.length > C.columns || !Array.isArray(b.rows) || b.rows.length > C.rows) return "page-invalid";
		if (!b.columns.every((col) => lineOk(col, C.label))) return "page-invalid";
		return b.rows.every((r) => Array.isArray(r) && r.length === b.columns.length && r.every(cellOk)) ? null : "page-invalid";
	}
	if (b.type === "list") {
		if (!keysOk(b, ["type", "title", "items"]) || !lineOk(b.title, C.title) || !Array.isArray(b.items) || b.items.length > C.list) return "page-invalid";
		return b.items.every((i) => lineOk(i, C.text)) ? null : "page-invalid";
	}
	if (b.type === "text") return keysOk(b, ["type", "text"]) && typeof b.text === "string" && !TEXT_CONTROL.test(b.text) && length(b.text) <= C.text ? null : "page-invalid";
	return "page-invalid";
}

/**
 * A page's counts per kind, the only part of its blocks an agent reads: blocks, numbers, tables, rows, lists, texts and
 * questions (issue #1166).
 */
export function residentPageCounts(page) {
	const blocks = Array.isArray(page?.blocks) ? page.blocks : [];
	const of = (type) => blocks.filter((b) => b?.type === type);
	return { blocks: blocks.length, numbers: of("numbers").length, tables: of("table").length, rows: of("table").reduce((n, b) => n + (Array.isArray(b.rows) ? b.rows.length : 0), 0), lists: of("list").length, texts: of("text").length, questions: of("question").length };
}

/**
 * A judged page's questions (issue #1166), in page order, each as the question store asks it: `{ key, cue, options,
 * choices?, question, item?, request?, digest }`, `choices` normalized (labels trimmed), `request` as the page wrote it
 * (issue #1495), and `digest` the sha256 of those fields in a fixed order, which the record keeps as its `askedRunId`: the
 * same block always gives the same digest, so a page read every minute asks nothing new, and any change to it asks again.
 * A block without a request digests as it did before issue #1495, so an upgrade asks none of them again.
 */
export function residentPageQuestions(page) {
	const blocks = Array.isArray(page?.blocks) ? page.blocks : [];
	return blocks.filter((b) => b?.type === "question").map((b) => {
		const choices = b.options === "choice" ? normalizeChoices(b.choices) : null;
		const fields = { key: b.key, cue: b.cue, options: b.options, ...(choices !== null ? { choices } : {}), question: b.question, ...(b.item !== undefined ? { item: b.item } : {}), ...(b.request !== undefined ? { request: b.request } : {}) };
		const digest = createHash("sha256").update(JSON.stringify([fields.key, fields.cue, fields.options, fields.choices ?? null, fields.question, fields.item ?? null, ...(fields.request !== undefined ? [fields.request] : [])])).digest("hex");
		return { ...fields, digest };
	});
}

/**
 * Judge `bytes` (the whole `page.json`, a Buffer) against the format: `{ page, head }`, the page cleaned of
 * `secretValues` and frozen, `head` `{ tone, summary, updatedAt, counts }`; or `{ refused: reason }`, `reason` one of
 * `RESIDENT_PAGE_REFUSALS`. A larger file than `residentPageMaxBytes` is `page-too-big` (a caller that read no more
 * than one byte past the limit hands that in), and so is one past `RESIDENT_PAGE_MAX_BYTES` and
 * `RESIDENT_PAGE_QUESTION_BYTES` for each question block it holds, or whose other blocks, written compactly, are past
 * `RESIDENT_PAGE_MAX_BYTES`. `questions` (issue #1166): whether the entry asks
 * questions (`pages.questions`), without which a `question` block refuses the page. PURE, never throws: its worker judges a page while it
 * stops the automation that wrote it, so whatever stands in one is a refusal and nothing more.
 */
export function judgeResidentPage(bytes, options = {}) {
	try {
		return judged(bytes, options);
	} catch {
		// Nested deeper than there is room for, or anything else no rule below thought of.
		return { refused: "page-invalid" };
	}
}

function judged(bytes, { secretValues = [], questions = false, forgeHosts = {}, stored = false, reads = RESIDENT_PAGE_VERSION } = {}) {
	if (!Buffer.isBuffer(bytes)) return { refused: "page-invalid" };
	if (bytes.length > residentPageMaxBytes({ questions })) return { refused: RESIDENT_PAGE_TOO_BIG };
	let raw;
	try {
		raw = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
	} catch {
		return { refused: "page-invalid" };
	}
	const page = withTodoBasis(cleaned(raw, makeRedactor({ values: secretValues })));
	if (!isPlainObject(page) || !keysOk(page, ["version", "updatedAt", "tone", "summary", "blocks"])) return { refused: "page-invalid" };
	// Issue #1462: a version this reader does not read (`reads`, the newest it takes; an older worker's is 1) is `page-invalid`,
	// as every worker before this one refuses a number other than 1.
	if (!RESIDENT_PAGE_VERSIONS.includes(page.version) || page.version > reads || !timeOk(page.updatedAt) || !RESIDENT_PAGE_TONES.includes(page.tone) || !lineOk(page.summary, RESIDENT_PAGE_CAPS.summary)) return { refused: "page-invalid" };
	if (!Array.isArray(page.blocks)) return { refused: "page-invalid" };
	// Issue #1166: a question block counts toward its own cap, never toward the other blocks' 20.
	const asked = page.blocks.filter((b) => isPlainObject(b) && b.type === "question");
	if (page.blocks.length - asked.length > RESIDENT_PAGE_CAPS.blocks) return { refused: "page-invalid" };
	// A question anywhere names its own reason, whatever else the page holds; any other problem is `page-invalid`.
	const problems = page.blocks.map((b) => blockProblem(b, { questions, forgeHosts, stored, version: page.version }));
	if (problems.includes("page-question-unsupported")) return { refused: "page-question-unsupported" };
	// Issue #1166: too many questions names its own reason too, before any one of them is judged; and so do the page's
	// bytes past the room its questions bring, so a page of fewer questions stays as small as its count says.
	if (asked.length > RESIDENT_PAGE_QUESTIONS_MAX) return { refused: "page-questions-too-many" };
	if (bytes.length > RESIDENT_PAGE_MAX_BYTES + asked.length * RESIDENT_PAGE_QUESTION_BYTES) return { refused: RESIDENT_PAGE_TOO_BIG };
	// Its other blocks, which a console draws whole, keep the room a page had before it asked: the questions' room is theirs.
	if (asked.length > 0 && Buffer.byteLength(JSON.stringify({ ...page, blocks: page.blocks.filter((b) => !asked.includes(b)) })) > RESIDENT_PAGE_MAX_BYTES) return { refused: RESIDENT_PAGE_TOO_BIG };
	if (problems.some((p) => p !== null)) return { refused: "page-invalid" };
	// One record per key: two blocks of one key would ask two questions of one record.
	if (new Set(asked.map((b) => b.key)).size !== asked.length) return { refused: "page-invalid" };
	const frozen = deepFreeze(page);
	return { page: frozen, head: Object.freeze({ tone: page.tone, summary: page.summary, updatedAt: page.updatedAt, counts: Object.freeze(residentPageCounts(page)) }) };
}

/**
 * Issue #1462: a To do's cost outside as its wire form carries it, `basis: "estimate"` beside the amount, where the page left
 * the word out: a runner adds it for a job's agent, and a resident writes its page by hand. A page that names another basis is
 * judged as it is, and refused.
 */
function withTodoBasis(page) {
	if (!isPlainObject(page) || !Array.isArray(page.blocks)) return page;
	for (const b of page.blocks) {
		const cost = isPlainObject(b) && b.type === "question" && b.options === QUESTION_TODO_OPTIONS && isPlainObject(b.request) && isPlainObject(b.request.todo) ? b.request.todo.outsideCost : null;
		if (isPlainObject(cost) && cost.basis === undefined) cost.basis = REQUEST_TODO_BASIS;
	}
	return page;
}

function deepFreeze(value) {
	if (Array.isArray(value) || isPlainObject(value)) for (const v of Object.values(value)) deepFreeze(v);
	return Object.freeze(value);
}
