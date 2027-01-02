/**
 * The words of a thing a person gives pi (issue #1895, `DES-GIVEN-THINGS`): judged and cleaned where they are written, before anything is kept.
 * A leaf the console and the worker both read: no Valkey, no file system.
 *
 * WHAT IS LEFT OUT of a pasted mail, and said: its headers, the mail it answers, mail addresses and phone numbers. None of it helps pi, and it is
 * somebody else's. Each rule is narrow on purpose: an order number taken for a phone number would change what a supplier wrote, which is worse than
 * a number that stays. Whoever pastes sees what went, and may keep the text as it is.
 *
 * A SECRET IS REFUSED AND NEVER TAKEN OUT. A text with a hole in it reads as if nothing was there, and the person would not learn that a password
 * belongs somewhere else. Tokens by their shape (redact-secrets.mjs), a private key by its first line, an address with a login in it, and a
 * password where the text itself calls it one, also by the name a settings file gives it (`DB_PASSWORD=`).
 */
import { scrubAnswerText } from "./console-answer.mjs";
import { holdsTokenShape } from "./redact-secrets.mjs";
import { outOfSight, withoutIdle, withoutUnseen } from "./unseen.mjs";

/** The most characters of a text that stands in a record. A longer one goes along as a file, whole. */
export const GIVEN_TEXT_MAX = 20_000;
/** The most characters of the one it came from, as a page shows it. */
export const GIVEN_FROM_MAX = 80;
/** What stands where something was left out of the middle of a line. */
export const GIVEN_LEFT = Object.freeze({ address: "[address left out]", phone: "[number left out]" });

/** The header names of a pasted mail, in the languages whose mail programs the owner's people use: English, Dutch, German, French, Italian and Spanish. */
const HEADER = /^[ >*]*(from|to|cc|bcc|sent|date|subject|reply-to|van|aan|verzonden|datum|onderwerp|von|an|gesendet|betreff|de|à|envoyé|objet|da|a|inviato|data|oggetto|para|enviado|fecha|asunto)[ *]*:[ *]*(.*)$/i;
const SENDER = new Set(["from", "van", "von", "de", "da"]);
/** The short ones, which are words of their own too: they count beside a name that only such a mail has. */
const SHORT_HEADER = new Set(["a", "da", "data"]);
const ITALIAN = new Set(["inviato", "oggetto"]);
/** A sender alone: one address, or a name with it in brackets, and nothing behind it. A sentence that starts with "From:" goes on, or has a second address. */
const ONE_SENDER = /^(?:[^@＠]{0,200}[<(])?[^\s@＠<(]{1,100}[@＠][^\s@＠,;]{1,255}$/u;
/** A word of a day or a time, in the languages of `HEADER`. */
const TIME_WORD = new RegExp(`^(?:${[
	"(?:mon|tue|wed|thu|fri|sat|sun|maa|din|woe|don|vri|zat|zon|lun|mar|mer|mi[eé]|jeu|jue|gio|ven|vie|sam|s[aá]b|dim|dom|die|mit|fre|son)\\p{L}{0,8}",
	"(?:jan|feb|f[eé]v|mrt|maart|m[aä]r|apr|avr|abr|may|mei|mai|mag|jun|jui|giu|jul|lug|aug|ao[uû]|ago|sep|set|oct|okt|ott|nov|dec|d[eé]c|dez|dic|ene|gen)\\p{L}{0,7}",
	"ma|di|wo|do|vr|za|zo|mo|mi|fr|sa|so|am|pm|at|om|um|[aà]|alle|ore|de|le|il|el|y|days?|hours?|hrs?|minutes?|mins?|geleden|dag(?:en)?|uur|uhr|vor|tage?n?|stunden?|jours?|heures?|d[ií]as?|horas?|hace|giorni|fa",
].join("|")})$`, "iu");
/**
 * Whether this is the line under the sender's on a mail page: a day and a time and no other word. "Meeting is Monday 10:30" is a sentence, and stays the
 * person's own with the line above it. Word by word, so that no line is slow.
 */
function pageTime(line) {
	if (line.length > 80 || !/[0-9]{1,2}[:.h][0-9]{2}/.test(line)) return false;
	return line.split(/[^\p{L}\p{N}]+/u).every((word) => word === "" || /^[0-9]+(?:h[0-9]*|st|nd|rd|th|am|pm)?$/i.test(word) || /^[apm]$/i.test(word) || TIME_WORD.test(word));
}
/** The line a mail page puts on top of a mail that is copied without its headers. */
const NAMED_SENDER = /^[^@＠<>:]{1,100}<[^\s@＠<>]{1,100}[@＠][^\s@＠<>]{1,255}>$/u;
/** The lines only a mail program writes, each with what it writes there, and others that stand among them. */
const MACHINE_HEADER = /^(?:(?:return-path|message-id|in-reply-to) ?: *<|received ?: *(?:from|by)\b|received-spf ?: *(?:pass|fail|softfail|neutral|none|temperror|permerror)\b|delivered-to ?: *\S+@\S+$|mime-version ?: *[0-9]|dkim-signature ?: *[a-z]=|authentication-results ?: *[^\s;]+;|arc-[a-z-]+ ?: *i=)/i;
const OTHER_HEADER = /^(?:return-path|received(?:-spf)?|delivered-to|message-id|in-reply-to|mime-version|dkim-signature|authentication-results|arc-[a-z-]+|references|content-[a-z-]+|list-[a-z-]+|x-[a-z0-9-]+|user-agent|importance|priority|thread-[a-z]+) ?:/i;
/** The line a mail program puts over a mail that is passed on: what stands under it is what the person means to give. */
const FORWARDED = /^[ >*]*(?:-{2,} ?(?:forwarded message|doorgestuurd bericht|weitergeleitete nachricht|message transféré) ?-{2,}|begin forwarded message:|begin doorgestuurd bericht:|anfang der weitergeleiteten nachricht:|début du message (?:transféré|réexpédié) :)$/iu;
/** The line a mail program puts over the mail that is answered. */
const ANSWERED = /^[ >*]*(?:-{2,} ?(?:original message|oorspronkelijk bericht|ursprüngliche nachricht|message d'origine) ?-{2,}|_{10,}|(?:on|op|am|le)\b.{6,200}\b(?:wrote|schreef|schrieb|écrit)\b.{0,120}:)\s*$/iu;
const ADDRESS = /[\p{L}\p{N}][\p{L}\p{N}._%+-]{0,63}(?:[@＠]|%40)((?:[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,61}[\p{L}\p{N}])?\.)+[\p{L}]{2,24})/gu;
/** A number a person dials: with its country in front, or behind a word that says it is one. A bare row of digits stays: it may be an order. */
const DIALLED = /(?<![\p{L}\p{N}+])\+[1-9][0-9]{0,2}(?:[\s().\/-]{0,2}[0-9]){7,12}(?![\p{N}])/gu;
const CALLED = /(\b(?:tel(?:ephone|efoon|efon)?|phone|mobile?|mobiel|fax|mob)\b\.?(?:[^\S\n]{0,2}(?:no|nr|number|nummer)\b\.?)?(?:[^\S\n]|:){1,3})(\(?[0-9](?:(?:[^\S\n]|[().\/-]){0,2}[0-9]){6,13})(?![\p{N}])/giu;
/** Who it is from has no order number: a row of eight digits or more there is one a person dials. */
const FROM_NUMBER = /\+?(?:[0-9][\s().\/-]{0,2}){7,14}[0-9]/gu;

const PRIVATE_KEY = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/;
const URL_LOGIN = /[a-z0-9+.-]:\/\/[^\s/?#:@"'`<>]+:[^\s/?#@"'`<>]+@/i;
/** A line of a program's own settings: `DB_PASSWORD=`, `aws_secret_access_key: `, `spring.datasource.password=`. Its value is a secret where its name says so, unless it says where the value is. */
const SETTING = /(?<![\p{L}\p{N}_])([A-Za-z][A-Za-z0-9_.-]{2,80})["']? ?[:=] ?["'`]?(?!\$|<|%|\*{3}|\/\^)([^\s"'`,;]{6,300})/gu;
const SECRET_NAME = /(?:^|_)[A-Z0-9]*(?:PASSWORD|PASSWD|PASSPHRASE|SECRET|TOKEN|API_?KEY|ACCESS_?KEY|PRIVATE_?KEY|SECRET_?KEY)[0-9]{0,2}(?:_(.+))?$/;
/** What such a name ends in where it is about a secret and holds none. */
const ABOUT_ONE = /(?:^|_)(?:FILE|PATH|DIR|LIMIT|RE|REGEX|PATTERN|NAME|URL|URI|HOST|LENGTH|SIZE|MAX|MIN|TTL|AGE|EXPIRY|EXPIRES(?:_(?:IN|AT))?|COUNT|TYPE|HEADER|POLICY|VERSION|ENV|VAR|ID|ARN|REF|FIELD|KEYS|USAGE|BUDGET)$/;
/** Whether a setting of that name holds a secret. One word in small letters is a sentence's ("the token: see docs"), and the words below judge that. */
function secretName(name) {
	const at = name.replace(/[.-]/g, "_").toUpperCase(), said = SECRET_NAME.exec(at);
	return said !== null && (at.includes("_") || name === at) && !(said[1] !== undefined && ABOUT_ONE.test(said[1]));
}
const SENT_KEYS = [/(?<![A-Za-z0-9_])(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}/, /(?<![A-Za-z0-9_-])AIza[A-Za-z0-9_-]{35}/, /(?<![A-Za-z0-9_])xapp-[A-Za-z0-9-]{16,}/, /\bauthorization["']?\s*[:=]\s*["']?(?:bearer|basic|token)\s+[A-Za-z0-9._~+\/=-]{8,}/i];
const NAMED = /\b(?:password|passwd|passphrase|wachtwoord|passwort|kennwort|mot de passe|api[ _-]?key|secret[ _-]?key|client[ _-]?secret|access[ _-]?token)\b["'*_]{0,3} ?(?:is\b ?:?|[:=|])["'*_]{0,3} ?["'`]?([^\s"'`,;]{6,200})/giu;
/** The same with the value on the line under it. An empty setting has the next setting there, and a sentence a link. */
const NAMED_ABOVE = /\b(?:password|passwd|passphrase|wachtwoord|passwort|kennwort|mot de passe|api[ _-]?key|secret[ _-]?key|client[ _-]?secret|access[ _-]?token)\b["'*_]{0,3} ?(?:is\b ?:?|[:=])["'*_]{0,3} ?\n(?!https?:|\[[^\]\n]*\] *(?:\n|$)|[A-Za-z_][A-Za-z0-9_.-]{0,80}(?: ?=(?![=\n]|$)|:(?:\s|$))|(?:[A-Za-z.-]{1,80}|(?=[A-Za-z0-9.-]*_)[A-Za-z_][A-Za-z0-9_.-]{0,80}) ?=(?:\n|$))["'`]?([^\s"'`,;]{6,200})/giu;
/** What stands where a secret would: an example's words for one, and in a table's next column an address, a day or a page. */
const PLACE_FOR_ONE = /^(?:your[-_][a-z_-]+|change[-_]?(?:me|this|it)|[a-z_-]+[-_]here|placeholder|x{4,}|\.{3,})$/i;
const NEXT_COLUMN = /^(?:[^\s@]+@[^\s@]+\.[a-z]{2,24}|[0-9]{4}-[0-9]{2}-[0-9]{2}|https?:\/\/.*)$/i;
/** A program that reads it from somewhere. */
const READ_ELSEWHERE = /^(?:os|process|self|this|config|settings|env|args|options|secrets|import|getenv)\b[.[(]/;
/** Whether what stands behind such a word can be one: a word of letters alone ("password: unchanged") is a sentence going on. */
const secretLike = (value) => /\p{N}/u.test(value) || /[^\p{L}\p{N}.)(]/u.test(value.replace(/[.)]+$/u, ""));

/** Why a text may not be given, one of the closed words the console has a sentence for, or null. Judged as it is read. */
export function givenSecret(text) {
	// One blank for a row of them: a table pads its columns, and a row of any length is then read at once.
	const read = withoutUnseen(String(text ?? "")).replace(/\s+/gu, (row) => (row.includes("\n") ? "\n" : " "));
	if (PRIVATE_KEY.test(read)) return "private-key";
	if (holdsTokenShape(read) || SENT_KEYS.some((shape) => shape.test(read))) return "token";
	if (URL_LOGIN.test(read)) return "address-login";
	const holds = (value) => secretLike(value) && !PLACE_FOR_ONE.test(value) && !READ_ELSEWHERE.test(value);
	for (const named of [NAMED, NAMED_ABOVE]) for (const [all, value] of read.matchAll(named)) if (holds(value) && !(all.includes("|") && NEXT_COLUMN.test(value))) return "password";
	for (const [, name, value] of read.matchAll(SETTING)) if (secretName(name) && holds(value)) return "password";
	return null;
}

/**
 * The same of a file's bytes, in whatever a program wrote them: as UTF-8, and where they are none, as UTF-16 and byte by byte. A file that is no
 * text, by what its reader says (`text`) and by its own bytes, is judged for a private key and a token's shape alone, since any row of bytes may look
 * like a word and a value.
 */
export function givenFileSecret(bytes, { text = true } = {}) {
	const read = [];
	try { read.push(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); } catch { read.push(bytes.toString("latin1")); }
	// Letters of two bytes: nearly every second byte of a western text is empty then, and never of any other file.
	const head = bytes.subarray(0, 4096), empty = [0, 0];
	let plain = true;
	head.forEach((byte, i) => { if (byte === 0) empty[i % 2] += 1; if (byte < 9 || (byte > 13 && byte < 32)) plain = false; });
	const wide = (head[0] === 0xff && head[1] === 0xfe) || (head[0] === 0xfe && head[1] === 0xff) || (Math.max(...empty) > head.length * 0.3 && Math.min(...empty) < head.length * 0.1);
	if (wide) for (const name of ["utf-16le", "utf-16be"]) read.push(new TextDecoder(name).decode(bytes));
	for (const said of read) {
		const why = givenSecret(said);
		if (why !== null && (text || plain || wide || !["password", "address-login"].includes(why))) return why;
	}
	return null;
}

/** Who wrote a text that is somebody's mail and does not say whose. */
export const GIVEN_SOMEBODY = "somebody else";
/** A name without an address or a number. What is left of it reads the same when it is read again, so a name that was kept is never taken for nobody's. */
function bareName(name) {
	let at = name;
	for (let i = 0; i < 6; i += 1) {
		const next = at.replace(/["“”„«»]/gu, "").replace(/[<>()]/g, " ").replace(/\S*(?:[@＠]|%40)\S*/giu, " ").replace(FROM_NUMBER, " ").replace(/\s+/gu, " ").replace(/^[\s,;:+-]+|[\s,;:+-]+$/gu, "");
		if (next === at) return at;
		at = next;
	}
	return "";
}

/** One line that says who wrote it, `{ from }` (null for the person who adds it) or `{ refusal }`. Whoever is named only by an address or a number is never the person. */
export function givenFromOf(raw) {
	if (raw === undefined || raw === null) return { from: null };
	if (typeof raw !== "string") return { refusal: "who it is from must be text" };
	const from = withoutIdle(scrubAnswerText(raw)).replace(/\s+/gu, " ").trim();
	if (from === "") return { from: null };
	if ([...from].length > GIVEN_FROM_MAX) return { refusal: `who it is from takes at most ${GIVEN_FROM_MAX} characters` };
	if (outOfSight(from) !== null) return { refusal: "who it is from holds a character nobody sees" };
	return { from: bareName(from) || bareName([...from.matchAll(ADDRESS)][0]?.[1]?.toLowerCase() ?? "") || GIVEN_SOMEBODY };
}

/**
 * The one a pasted mail is from, read out of its headers: `{ name, domain }`, each null where it is not there. A name too long or with something
 * hidden in it is cut and cleaned, and never left out: a sender must not be able to make their mail the person's own words by what they call themselves.
 */
function senderOf(line) {
	const value = line.slice(0, 1000);
	const domain = [...value.replace(/["“”„«»]/gu, "").matchAll(ADDRESS)][0]?.[1]?.toLowerCase() ?? null;
	const plain = bareName(withoutUnseen(value.replace(/mailto:/gi, "").replace(/\[[^\]]{0,300}\]/g, "")).replace(/\s+/gu, " ").trim());
	return { name: bareName([...plain].slice(0, GIVEN_FROM_MAX).join("")) || null, domain: domain !== null && domain.length <= GIVEN_FROM_MAX && bareName(domain) === domain ? domain : null };
}

/** Whose words a cleaned text is where the person left that open: its sender's by name, by their mail's domain or as somebody else, and null (the person's own) only where nothing says it is a mail. */
export const givenWriter = ({ sender, left }) => (sender !== null ? sender.name ?? sender.domain ?? GIVEN_SOMEBODY : left.answered > 0 || left.headers > 0 ? GIVEN_SOMEBODY : null);

/**
 * A pasted text as it is given: `{ text, sender, left }`. `sender` is who its first header says it is from, or null; `left` what was left out,
 * `{ headers, answered, addresses, phones }`, the first two in lines. `whole` keeps it as it was pasted, but for what nobody can see.
 */
export function cleanGivenText(raw, { whole = false } = {}) {
	const pasted = withoutIdle(scrubAnswerText(raw)).split("\n").map((line) => line.trimEnd()).join("\n").replace(/\n{4,}/g, "\n\n\n").trim();
	const left = { headers: 0, answered: 0, addresses: 0, phones: 0 };
	const lines = pasted.split("\n");
	const first = topOf(lines, 0), { top } = first;
	let { sender } = first;
	// A mail that is passed on is what the person gives: the line over it and its headers go, and it stays, also where it was passed on before. Whoever wrote it, unless a mail stands on top.
	const kept = [];
	let passedHeaders = 0, at = top;
	for (;;) {
		let passed = at;
		while (passed < lines.length && !FORWARDED.test(lines[passed])) passed += 1;
		if (passed === lines.length) break;
		// One that is quoted whole is read without its marks.
		if (/^\s*>/.test(lines[passed])) for (let i = passed; i < lines.length && /^\s*>/.test(lines[i]); i += 1) lines[i] = lines[i].replace(/^\s*>[ \t]?/, "");
		const inner = topOf(lines, passed + 1);
		sender ??= inner.sender ?? { name: null, domain: null };
		for (let i = at; i < passed; i += 1) kept.push(lines[i]);
		passedHeaders += inner.top - passed;
		at = inner.top;
	}
	if (whole) return { text: pasted, sender: sender ?? (top > 0 || lines.some((line, i) => ANSWERED.test(line) || (i > 0 && headersAt(lines, i) >= 3)) ? { name: null, domain: null } : null), left };
	let body = [...kept, ...lines.slice(at)];
	left.headers = top + passedHeaders;
	// The mail that is answered: from the line over it to the end, or a last block that is quoted whole. Never where nothing would be left.
	let cut = body.findIndex((line, i) => ANSWERED.test(line) || (i > 0 && headersAt(body, i) >= 3));
	if (cut === -1) {
		let first = body.length;
		while (first > 0 && (/^\s*>/.test(body[first - 1]) || body[first - 1] === "")) first -= 1;
		if (body.slice(first).some((line) => /^\s*>/.test(line))) cut = first;
	}
	if (cut > 0 && body.slice(0, cut).some((line) => line.trim() !== "")) {
		left.answered = body.slice(cut).filter((line) => line.trim() !== "").length;
		body = body.slice(0, cut);
	}
	const text = body.join("\n")
		.replace(ADDRESS, () => { left.addresses += 1; return GIVEN_LEFT.address; })
		.replace(DIALLED, () => { left.phones += 1; return GIVEN_LEFT.phone; })
		.replace(CALLED, (_, word) => { left.phones += 1; return `${word}${GIVEN_LEFT.phone}`; })
		.trim();
	return { text, sender, left };
}

/**
 * The headers from line `from` on, `{ top, sender }`: the first line after them, `from` itself where there are none, and who the mail says it is from. Each stands
 * on a line of its own. Two make a mail, and so does one that holds a sender and nothing else or that only a program writes: another one alone ("Date: Monday") is a sentence.
 */
function topOf(lines, from) {
	let at = from, known = 0, short = 0, italian = false, sure = false, sender = null;
	while (at < lines.length && lines[at] === "" && at > 0) at += 1;
	if (NAMED_SENDER.test(lines[at] ?? "") && lines.slice(at + 1, at + 3).some(pageTime)) return { top: at + 1, sender: senderOf(lines[at]) };
	for (; at < lines.length; at += 1) {
		const said = HEADER.exec(lines[at]);
		if (said !== null) {
			if (SHORT_HEADER.has(said[1].toLowerCase())) short += 1; else known += 1;
			italian ||= ITALIAN.has(said[1].toLowerCase());
			if (sender === null && SENDER.has(said[1].toLowerCase())) { sender = senderOf(said[2]); sure ||= ONE_SENDER.test(said[2].replace(/\[mailto:[^\]]{0,300}\]/gi, "").trim()); }
		} else if (MACHINE_HEADER.test(lines[at])) sure = true;
		else if (!OTHER_HEADER.test(lines[at]) && (!(known + short > 0 || sure) || !/^[ \t]\S/.test(lines[at]))) break;
	}
	return known >= 2 || (italian && short > 0) || sure ? { top: at, sender } : { top: from, sender: null };
}

/** How many header lines stand in a row at `i`, at most three: a mail program that writes no line over the mail it answers puts that mail's headers there. */
function headersAt(lines, i) {
	let n = 0, short = 0, italian = false;
	for (let said; n < 3 && i + n < lines.length && (said = HEADER.exec(lines[i + n])) !== null; n += 1) {
		const name = said[1].toLowerCase();
		if (SHORT_HEADER.has(name)) short += 1;
		italian ||= ITALIAN.has(name);
	}
	return short > 0 && !italian ? 0 : n;
}

/** Whether anything was left out. */
export const givenLeftAny = (left) => Object.values(left ?? {}).some((n) => n > 0);

/** The name a file goes by on a disk, from the one it came with: letters, digits, dot, dash and underscore, at most 64, its ending kept. */
export function givenSafeName(raw) {
	const plain = String(raw ?? "").normalize("NFKD").replace(/\p{M}/gu, "").split(/[\\/]/).at(-1).replace(/[^A-Za-z0-9._-]+/g, "-");
	// The ending first: a name with no letter of ours in front of it ("報告.pdf") still says what the file is.
	const ending = /\.[A-Za-z0-9]{1,10}$/.exec(plain)?.[0] ?? "";
	const stem = plain.slice(0, plain.length - ending.length).replace(/^[^A-Za-z0-9]+/, "").slice(0, 64 - ending.length).replace(/[._-]+$/, "");
	return stem === "" ? `file${ending}` : `${stem}${ending}`;
}

/** The name as a page shows it, one line with nothing hidden in it, at most 120 characters, its ending kept. */
export function givenShownName(raw) {
	const name = withoutUnseen(scrubAnswerText(String(raw ?? "").split(/[\\/]/).at(-1))).replace(/\s+/gu, " ").trim();
	const chars = [...name];
	return chars.length === 0 ? "file" : chars.length <= 120 ? name : `${chars.slice(0, 100).join("")}…${chars.slice(-19).join("")}`;
}
