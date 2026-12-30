/**
 * What is kept of what people said on an item (issue #1792, `INT-WORK-SAID`), as its page reads it: item-said.mjs fills it.
 * A module of its own, since telling a person's comment from pi-dispatch's reaches the worker's whole approval path, and pi's
 * model clients with it, which no console carries.
 */
import { makeRedactor } from "./redact-secrets.mjs";
import { WORK_FORGE_ITEM_RE, WORK_PREFIX, workLoginOf, workSaidKey, workTitleOf } from "./work-record.mjs";

export const ITEM_SAID_VERSION = 1;
/** The newest replies kept, and the most characters of one. */
export const ITEM_SAID_REPLIES = 5;
export const ITEM_SAID_MAX = 160;
/** The most of one text that is looked at, and of one of its lines. */
const READ_MAX = 16_384;
const LINE_MAX = 2_000;

/**
 * The first sentence a person wrote in `raw`, markdown taken off, at most `ITEM_SAID_MAX` characters, or null where there is
 * none: a text of code, a picture or a quote alone. Headings are left out, since an issue form's are its own questions.
 */
export function firstWordsOf(raw, redact = makeRedactor()) {
	if (typeof raw !== "string") return null;
	const lines = redact(raw).slice(0, READ_MAX).replace(/\r\n?/g, "\n").replace(/<!--[^]*?(?:-->|$)/g, " ").split("\n").map((line) => line.slice(0, LINE_MAX));
	const said = [];
	let fence = null;
	for (const raw of lines) {
		// A block of code ends at a mark of its own kind that is as long, or never.
		const mark = /^ {0,3}(?:(`{3,})[^`]*|(~{3,}).*)$/.exec(raw);
		const at = mark?.[1] ?? mark?.[2] ?? null;
		const line = fence !== null || at !== null ? "" : raw;
		if (fence === null) fence = at;
		else if (at !== null && at[0] === fence[0] && at.length >= fence.length && raw.trim() === at) fence = null;
		const text = line
			.replace(/!\[[^\]]*\]\([^)]*\)/g, " ").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/<\/?[a-z][^<>]*>/gi, " ")
			.replace(/^\s*(?:(?:[-*+]|\d{1,3}[.)])\s+)+(?:\[[ xX]\]\s+)?/, "").replace(/[*_`~]{1,3}(?=\S)|(?<=\S)[*_`~]{1,3}/g, (mark, at, whole) => (/\w/.test(whole[at - 1] ?? "") && /\w/.test(whole[at + mark.length] ?? "") ? mark : "")).trim();
		const none = text === "" || /^\s*(?:>|#{1,6}\s|\|)/.test(line) || /^(?:>|#{1,6}\s|\|)/.test(text) || /^(?:[-=*_]\s*){3,}$/.test(line.trim()) || !/[\p{L}\p{N}]/u.test(text) || /^no response$/i.test(text);
		if (none && said.length > 0) break;
		if (!none) said.push(text);
	}
	if (said.length === 0) return null;
	const whole = said.join(" ");
	// From the first letter on, so the dot of a list's number ends no sentence.
	const from = Math.max(0, whole.search(/\p{L}/u));
	const end = /[.!?](?=["')\]]{0,8}\s{1,8}[\p{Lu}\p{N}"'([])/u.exec(whole.slice(from));
	const line = workTitleOf(end === null ? whole : whole.slice(0, from + end.index + 1), redact);
	if (line === null) return null;
	const chars = [...line];
	return chars.length <= ITEM_SAID_MAX ? line : `${chars.slice(0, ITEM_SAID_MAX - 1).join("").trimEnd()}\u2026`;
}

const isTime = (v) => Number.isSafeInteger(v) && v > 0;
/** A key's value as it is drawn, each part judged and cleaned again (anything with the Valkey's URL can write it), or null. */
export function itemSaidOf(raw, redact = makeRedactor()) {
	let got;
	try {
		got = typeof raw === "string" ? JSON.parse(raw) : null;
	} catch {
		return null;
	}
	if (got === null || typeof got !== "object" || got.v !== ITEM_SAID_VERSION) return null;
	const replies = Array.isArray(got.replies)
		? got.replies.filter((r) => r !== null && typeof r === "object" && isTime(r.at)).slice(-ITEM_SAID_REPLIES).map((r) => ({ by: workLoginOf(r.by), at: r.at, say: firstWordsOf(r.say, redact) }))
		: null;
	return { stamp: typeof got.stamp === "string" ? got.stamp : null, etag: typeof got.etag === "string" ? got.etag : null, readAt: isTime(got.readAt) ? got.readAt : null, openedAt: isTime(got.openedAt) ? got.openedAt : null, say: firstWordsOf(got.say, redact), replies, more: Number.isSafeInteger(got.more) && got.more >= 0 ? got.more : null };
}

/** What was said on an item, null where nothing is kept of it, or `{ error }`. */
export function itemSaidReader({ redis, prefix = WORK_PREFIX, redact = makeRedactor() }) {
	return async (item) => {
		if (typeof item !== "string" || !WORK_FORGE_ITEM_RE.test(item)) return null;
		try {
			return itemSaidOf(await redis.get(workSaidKey(item, prefix)), redact);
		} catch (error) {
			return { error: error?.code ?? "valkey" };
		}
	};
}
