/**
 * A resident's living page (issue #1164, `INT-RESIDENT-RUNTIME-CONTRACT` "Its page"): `page.json` in its `/pages`
 * folder, which the worker reads beside its other pages (resident-pages.mjs) and judges here, PURE, before it is
 * published for every console (`resident:page:<name>`, resident-state.mjs).
 *
 * THE FORMAT, version 1, and every rule is a refusal of the WHOLE page (`page-invalid`), the last good page staying:
 *   - the file at most `RESIDENT_PAGE_MAX_BYTES` (64 KiB, else `page-too-big`), valid UTF-8 JSON, one object of exactly
 *     `version` (1), `updatedAt` (a UTC time to the second, `...Z`), `tone` (one of `RESIDENT_PAGE_TONES`), `summary` (one
 *     line of at most 200 characters) and `blocks` (at most 20);
 *   - a block is `numbers` (1 to 6 items of `label` at most 40 characters, an integer `value` and an optional `tone`),
 *     `table` (a `title`, 1 to 6 `columns` and at most 50 `rows`, each as long as the columns, a cell a text of at most
 *     80 characters, an integer, `{ item }` (`<forge>:<owner>/<name>#<n>` on one of the four forges), `{ job }` (a run id),
 *     `{ time }` (a UTC time to the second) or `{ status, text? }` (a tone and at most 40 characters)), `list` (a
 *     `title` and at most 20 items of at most 2,000 characters) or `text` (at most 2,000 characters);
 *   - a `question` block is refused as `page-question-unsupported` until a release answers a page's questions;
 *   - every key strict (a field no block holds refuses it), no control character but a text block's line breaks.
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
import { FORGE_KINDS } from "./forges.mjs";
import { makeRedactor } from "./redact-secrets.mjs";

/** The largest `page.json` read, in bytes: past it the page is refused unread (`page-too-big`). */
export const RESIDENT_PAGE_MAX_BYTES = 65536;
export const RESIDENT_PAGE_VERSION = 1;
/** A page's tones, and a number's or a status cell's. */
export const RESIDENT_PAGE_TONES = Object.freeze(["ok", "attention", "failed", "idle"]);
/** The block types a page may hold in this release; a `question` block is refused by name until questions land. */
export const RESIDENT_PAGE_BLOCKS = Object.freeze(["numbers", "table", "list", "text"]);
/** Why a page was refused, each keeping the last good page. */
export const RESIDENT_PAGE_REFUSALS = Object.freeze(["page-too-big", "page-invalid", "page-question-unsupported"]);
/** The refusal of a page past `RESIDENT_PAGE_MAX_BYTES`, which the reader says without reading it. */
export const RESIDENT_PAGE_TOO_BIG = "page-too-big";
/** The caps, in characters (code points) or entries. */
export const RESIDENT_PAGE_CAPS = Object.freeze({ summary: 200, blocks: 20, numbers: 6, label: 40, columns: 6, rows: 50, cell: 80, title: 80, list: 20, text: 2000 });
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

/** Every string in `value`, cleaned by `redact`, the structure kept. */
function cleaned(value, redact) {
	if (typeof value === "string") return redact(value);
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

/** Why `b` is not a block this release takes: `page-question-unsupported`, `page-invalid`, or null. */
function blockProblem(b) {
	if (!isPlainObject(b) || typeof b.type !== "string") return "page-invalid";
	if (b.type === "question") return "page-question-unsupported";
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

/** A page's counts per kind, the only part of its blocks an agent reads: blocks, numbers, tables, rows, lists and texts. */
export function residentPageCounts(page) {
	const blocks = Array.isArray(page?.blocks) ? page.blocks : [];
	const of = (type) => blocks.filter((b) => b?.type === type);
	return { blocks: blocks.length, numbers: of("numbers").length, tables: of("table").length, rows: of("table").reduce((n, b) => n + (Array.isArray(b.rows) ? b.rows.length : 0), 0), lists: of("list").length, texts: of("text").length };
}

/**
 * Judge `bytes` (the whole `page.json`, a Buffer) against the format: `{ page, head }`, the page cleaned of
 * `secretValues` and frozen, `head` `{ tone, summary, updatedAt, counts }`; or `{ refused: reason }`, `reason` one of
 * `RESIDENT_PAGE_REFUSALS`. A larger file than `RESIDENT_PAGE_MAX_BYTES` is `page-too-big` (a caller that read no more
 * than one byte past the limit hands that in). PURE, never throws.
 */
export function judgeResidentPage(bytes, { secretValues = [] } = {}) {
	if (!Buffer.isBuffer(bytes)) return { refused: "page-invalid" };
	if (bytes.length > RESIDENT_PAGE_MAX_BYTES) return { refused: RESIDENT_PAGE_TOO_BIG };
	let raw;
	try {
		raw = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
	} catch {
		return { refused: "page-invalid" };
	}
	const page = cleaned(raw, makeRedactor({ values: secretValues }));
	if (!isPlainObject(page) || !keysOk(page, ["version", "updatedAt", "tone", "summary", "blocks"])) return { refused: "page-invalid" };
	if (page.version !== RESIDENT_PAGE_VERSION || !timeOk(page.updatedAt) || !RESIDENT_PAGE_TONES.includes(page.tone) || !lineOk(page.summary, RESIDENT_PAGE_CAPS.summary)) return { refused: "page-invalid" };
	if (!Array.isArray(page.blocks) || page.blocks.length > RESIDENT_PAGE_CAPS.blocks) return { refused: "page-invalid" };
	// A question anywhere names its own reason, whatever else the page holds; any other problem is `page-invalid`.
	const problems = page.blocks.map(blockProblem);
	if (problems.includes("page-question-unsupported")) return { refused: "page-question-unsupported" };
	if (problems.some((p) => p !== null)) return { refused: "page-invalid" };
	const frozen = deepFreeze(page);
	return { page: frozen, head: Object.freeze({ tone: page.tone, summary: page.summary, updatedAt: page.updatedAt, counts: Object.freeze(residentPageCounts(page)) }) };
}

function deepFreeze(value) {
	if (Array.isArray(value) || isPlainObject(value)) for (const v of Object.values(value)) deepFreeze(v);
	return Object.freeze(value);
}
