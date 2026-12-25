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
 * The three flags that are built of tag characters: England's, Scotland's and Wales's. No other run of them draws anything a reader
 * could tell from a plain black flag, so here a flag is one of these and no spelling of a word.
 */
const FLAGS_WHOLE = "\\u{1f3f4}\\u{e0067}\\u{e0062}(?:\\u{e0065}\\u{e006e}\\u{e0067}|\\u{e0073}\\u{e0063}\\u{e0074}|\\u{e0077}\\u{e006c}\\u{e0073})\\u{e007f}";
/** The scripts that spell with the two joiners. */
const JOINED = ["Arabic", "Syriac", "Devanagari", "Bengali", "Gurmukhi", "Gujarati", "Oriya", "Tamil", "Telugu", "Kannada", "Malayalam", "Sinhala", "Khmer", "Mongolian"].map((name) => `\\p{Script=${name}}`).join("");
const PICTURE = "\\p{Extended_Pictographic}";
/** What is drawn by what stands beside it: one joiner inside a word of those scripts or inside an emoji, one variation selector after what it picks a form of. */
const SEEN_BESIDE_RE = new RegExp(`${FLAGS_WHOLE}|(?<=[${PICTURE}\\p{Emoji_Modifier}\\ufe0f])\\u200d(?=${PICTURE})|(?<=[${JOINED}])[\\u200c\\u200d](?![\\u200c\\u200d])|(?<=[${PICTURE}0-9#*])[\\ufe0e\\ufe0f](?!\\p{Variation_Selector})|(?<=\\p{Script=Han})\\p{Variation_Selector}(?!\\p{Variation_Selector})`, "gu");
/** Everything else a reader does not see, or sees in another order: UNSEEN_RE, the controls, the fillers that draw a blank, private and half characters, the code points that are no character ever (U+FFFE), and the two separators. */
const HIDDEN_RE = /[\p{Default_Ignorable_Code_Point}\p{Noncharacter_Code_Point}\p{Cf}\p{Cc}\p{Cs}\p{Co}\p{Zl}\p{Zp}\ufffc\u05c2\u2800]/u;

/**
 * The first character of `text` that a reader does not see, as `U+E0041`, or null where there is none (issue #1242). For words one person
 * signs and a model reads: a sentence in tag characters, behind a direction mark or in a row of variation selectors is in the text
 * and on nobody's screen. A new line is a person's own and passes. Emoji, and the scripts that spell with joiners, pass as they are written.
 */
export function hiddenCharacter(text) {
	const found = HIDDEN_RE.exec(String(text).replace(/\n/g, " ").replace(SEEN_BESIDE_RE, ""));
	return found === null ? null : `U+${found[0].codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}`;
}

/**
 * Why `text` is not one a person can have read whole, or null (issue #1242): a character nobody sees, or a gap that puts what follows
 * out of sight. For the words a person signs and a model reads, judged where they are WRITTEN: what a screen does not show is refused
 * there and never taken out in silence, whoever drafted it.
 */
export function outOfSight(text) {
	const hidden = hiddenCharacter(text);
	if (hidden !== null) return `a character nobody sees (${hidden}), so nobody could read all of it; take it out`;
	if (/\n(?:[^\S\n]*\n){3}/.test(text)) return "more than two empty lines in a row, which puts what follows out of sight; take them out";
	return /[^\S\n]{9}/.test(text) ? "a gap of more than 8 spaces, which puts what follows out of sight; take them out" : null;
}

const SEEN_OR_HIDDEN_RE = new RegExp(`(${SEEN_BESIDE_RE.source}|\\n)|${HIDDEN_RE.source}`, "gu");
/**
 * `text` without the characters `hiddenCharacter` finds: how words that were stored before anything refused them are READ. A
 * deployment does not stop over them, and no model is given what its person cannot see.
 */
export function withoutHidden(text) {
	// Until nothing more goes: what is drawn by what stands beside it has nothing beside it once that was taken out (a joiner after a
	// variation selector that picked no form). A pass that changes anything takes a character out, so it ends.
	let left = String(text);
	for (let before = null; before !== left; ) {
		before = left;
		left = before.replace(SEEN_OR_HIDDEN_RE, (_, seen) => seen ?? "");
	}
	return left;
}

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
