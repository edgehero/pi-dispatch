/**
 * What a reader does not see, as the worker judges it (`hiddenCharacter` and `outOfSight` in worker/src/unseen.mjs), so a model hears
 * early what its worker would refuse. A COPY, since the image cannot import the worker: a test holds the two equal, line by line and
 * over every code point. Change the worker's, then this.
 */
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
