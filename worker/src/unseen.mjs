/**
 * Characters a reader does not see, and the redaction of text that may hold them (issue #1238, "what nobody sees").
 *
 * A redactor looks for a secret whole. One character that draws nothing, in the middle of a secret, hid it from that look,
 * while the person who reads the text, or copies it, has the secret. So a text is judged as it is READ, with none of them in
 * it. They are no reason to change a text that holds no secret: Persian, Hindi, Bengali and Sinhala spell with two of them,
 * an emoji of several parts and the flags of England and Scotland are built of them.
 *
 * It imports nothing.
 */

/**
 * What shapes the characters beside it, as the inside of a character class (with the `u` flag): the two joiners and the
 * variation selectors. The one list of what a cleaning of text spares (`escapeControls` in projects.mjs reads it too).
 */
export const SHAPING = "\\u200c\\u200d\\p{Variation_Selector}";

/**
 * What draws nothing between two letters: Unicode's default ignorable characters and its format characters, the object
 * mark U+FFFC and the Hebrew dot U+05C2. MEASURED over every code point in Chrome (2026-12-13): with the controls the answer
 * scrub takes out, nothing else is drawn as nothing. A few format characters do draw (the Arabic number signs); they are
 * here since a secret is judged without them, never taken out of a text for it.
 */
const UNSEEN_RE = /[\p{Default_Ignorable_Code_Point}\p{Cf}\ufffc\u05c2]/gu;

/** `text` as it is read: without a character that draws nothing. */
export const withoutUnseen = (text) => text.replace(UNSEEN_RE, "");

/** A flag built of tag characters: the black flag, the letters of a region (three to six) and the end mark. */
const FLAG = "\\u{1f3f4}[\\u{e0030}-\\u{e0039}\\u{e0061}-\\u{e007a}]{3,6}\\u{e007f}";
const IDLE_RE = new RegExp(`(${FLAG})|(?![${SHAPING}])\\p{Default_Ignorable_Code_Point}`, "gu");

/**
 * `text` without what is there for nothing: a zero width space, a word joiner, a soft hyphen, a byte order mark, a filler, a
 * direction mark, and the tag characters outside a flag, which spell letters nobody sees. What shapes a letter or an emoji
 * stays (`SHAPING`), and so does a flag.
 */
export const withoutIdle = (text) => text.replace(IDLE_RE, (_, flag) => flag ?? "");

/**
 * `text` with its secrets taken out by `redact`, judged as it is read (`asRead`). Where that reading holds a secret, the
 * redacted reading is the answer: putting the characters back around a mark would need to know where the secret was, and
 * redacting the text as written first left the end of a split key behind. Where it holds none, the text stays as written,
 * redacted as written too: a token with a letter drawn against it is one only as it was written.
 */
export function redactAsRead(text, redact, asRead = withoutUnseen) {
	const read = asRead(text);
	const redacted = redact(read);
	return redacted === read ? redact(text) : redacted;
}
