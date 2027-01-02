/**
 * The decisions a project's goal waits for (issue #1573, `INT-ROADMAP-CONTRACT` `decisions`, `INT-ROADMAP-STATE`): what a roadmap
 * update asks a person, what is open of it, and what a person decided. Pure: the store (`roadmap-store.mjs`) keeps the record this
 * module makes, under the roadmap's own lock.
 *
 * WHOSE WORDS. A decision is the flow's text, read from a repository's own document: a stranger's (CONST-ISSUE-TEXT-IS-DATA). The
 * judge holds it to one line a field, its lengths, its choices and the project's open items, and a page draws it as text to an operator alone.
 *
 * AN UPDATE'S LIST IS THE WHOLE LIST. One it leaves out goes, and is kept a while in `left`, for What changed. An update with no `decisions`
 * at all says nothing of them, so the list stands as it was: a flow written before #1573 must not empty what another update asked.
 *
 * A DECISION IS A PERSON'S. No update, council, job or agent writes `decided`. One that was decided comes back only when the update names the
 * fact that changed (`changed`), and not for the fact it was decided under.
 *
 * AN ANSWER STANDS FOR THE WORDS IT WAS GIVEN TO (`sameWords`): the question and its choices, whatever id an update puts over them. Nothing here
 * can tell a reworded question from a new one on an old id, and a question shown once too often costs a person less than one they never see. So
 * other words are open, and what was decided under that id is said beside them.
 */
import { createHash } from "node:crypto";
import { questionWords } from "./settled.mjs";
import { outOfSight } from "./unseen.mjs";

/** The version of the record under `roadmap:<p>:decisions`. */
export const DECISIONS_VERSION = 1;
/** The most decisions one update may ask, and the bounds of each. A question fits the list of settled answers (`settled.mjs`). */
export const DECISIONS_MAX = 20;
export const DECISION_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,23}$/;
export const DECISION_QUESTION_MAX = 200;
export const DECISION_WHY_MAX = 280;
export const DECISION_LABEL_MAX = 80;
export const DECISION_EFFECT_MAX = 140;
export const DECISION_CHOICES = Object.freeze({ min: 2, max: 4 });
export const DECISION_UNBLOCKS_MAX = 20;
/** The most a person writes in their own words, in characters. */
export const DECISION_WORDS_MAX = 1400;
/** How many decided ones are kept, and how many that an update left out are named. */
export const DECIDED_MAX = 100;
export const DECISIONS_LEFT_MAX = 10;

const DECISION_KEYS = new Set(["id", "question", "why", "choices", "suggested", "unblocks", "changed"]);
const CHOICE_KEYS = new Set(["label", "effect"]);
/** More marks on one letter than any script writes: they would draw over the lines around it. */
export const STACKED_MARKS = /\p{M}{9}/u;
const REFUSED_CHARACTERS = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}]/u;

const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
/** Whether `text` is one line a person reads whole: something in it, at most `max` characters, and nothing in it that is not drawn. */
export const oneLine = (text, max) => typeof text === "string" && text.trim() !== "" && text.length <= max && !REFUSED_CHARACTERS.test(text) && outOfSight(text) === null;

const bad = (field, rule) => ({ field, rule });
const sameId = (a, b) => a.toLowerCase() === b.toLowerCase();
/** A decision's line as `oneLine`, with no pile of marks on a letter. */
const asLine = (text, max) => oneLine(text, max) && !STACKED_MARKS.test(text);

/** A line as it is compared: white space and letter case are no words, and everything else is. */
const plainly = (line) => line.replace(/\s+/gu, " ").trim().toLowerCase();
export const sameLine = (a, b) => plainly(a) === plainly(b);
/** The words a person answers, as a digest: the question and its choices in their order, each with what it means. */
export const wordsOf = (d) => createHash("sha256").update(JSON.stringify([plainly(d.question), d.choices.map((c) => [plainly(c.label), c.effect === undefined ? null : plainly(c.effect)])])).digest("hex").slice(0, 16);
/**
 * THE SAME WORDS, the one rule of what is decided (issue #1573): of two decisions, or of one and an answer, which keeps the digest of the words
 * it was given to (`asked`). Why it is asked, what is suggested and what it unblocks are not in it, nor is its id.
 */
export const sameWords = (a, b) => (a.asked ?? wordsOf(a)) === (b.asked ?? wordsOf(b));
/** Whether a run would take two questions for one: it compares them by their letters and digits alone (`questionWords`). */
const readAlike = (a, b) => questionWords(a.question) === questionWords(b.question);

/** One choice as the record keeps it, `{ label, effect? }`, or the rule it broke. A choice may be its label alone. */
function choiceOf(raw) {
	const c = typeof raw === "string" ? { label: raw } : raw;
	if (!plain(c)) return bad("decisions.choices", "type");
	if (Object.keys(c).some((k) => !CHOICE_KEYS.has(k))) return bad("decisions.choices", "unknown-key");
	if (!asLine(c.label, DECISION_LABEL_MAX)) return bad("decisions.choices", c.label === undefined ? "missing" : "text");
	if (c.effect !== undefined && !asLine(c.effect, DECISION_EFFECT_MAX)) return bad("decisions.choices", "text");
	return { label: c.label, ...(c.effect !== undefined && { effect: c.effect }) };
}

/** One decision of an update held to its shape, `{ decision }`, or `{ field, rule }`. `open` the project's open items; null takes any reference. */
function decisionOf(raw, open) {
	if (!plain(raw)) return bad("decisions", "shape");
	if (Object.keys(raw).some((k) => !DECISION_KEYS.has(k))) return bad("decisions", "unknown-key");
	if (typeof raw.id !== "string" || !DECISION_ID_RE.test(raw.id)) return bad("decisions.id", raw.id === undefined ? "missing" : "text");
	for (const [key, max] of [["question", DECISION_QUESTION_MAX], ["why", DECISION_WHY_MAX]]) if (!asLine(raw[key], max)) return bad(`decisions.${key}`, raw[key] === undefined ? "missing" : "text");
	if (!Array.isArray(raw.choices)) return bad("decisions.choices", raw.choices === undefined ? "missing" : "type");
	if (raw.choices.length < DECISION_CHOICES.min || raw.choices.length > DECISION_CHOICES.max) return bad("decisions.choices", "range");
	const choices = [];
	for (const one of raw.choices) {
		const choice = choiceOf(one);
		if (choice.rule !== undefined) return choice;
		if (choices.some((c) => c.label.trim().toLowerCase() === choice.label.trim().toLowerCase())) return bad("decisions.choices", "duplicate");
		choices.push(choice);
	}
	const suggested = raw.suggested ?? null;
	if (suggested !== null && !choices.some((c) => c.label === suggested)) return bad("decisions.suggested", "range");
	const changed = raw.changed ?? null;
	if (changed !== null && !asLine(changed, DECISION_WHY_MAX)) return bad("decisions.changed", "text");
	const unblocks = raw.unblocks ?? [];
	if (!Array.isArray(unblocks)) return bad("decisions.unblocks", "type");
	if (unblocks.length > DECISION_UNBLOCKS_MAX) return bad("decisions.unblocks", "range");
	if (unblocks.some((ref) => typeof ref !== "string" || (open !== null && !open.has(ref)))) return bad("decisions.unblocks", "unknown-ref");
	if (new Set(unblocks).size !== unblocks.length) return bad("decisions.unblocks", "duplicate-ref");
	return { decision: { id: raw.id, question: raw.question, why: raw.why, choices, ...(suggested !== null && { suggested }), unblocks: [...unblocks], ...(changed !== null && { changed }) } };
}

/**
 * An update's `decisions`, judged: `{ decisions }`, null for an update that says nothing of them, or `{ field, rule }`. `open` is the
 * references of the project's open items: what a decision unblocks is one of them, as every reference of an update is.
 */
export function parseDecisions(raw, open) {
	if (raw === undefined || raw === null) return { decisions: null };
	if (!Array.isArray(raw)) return bad("decisions", "type");
	if (raw.length > DECISIONS_MAX) return bad("decisions", "range");
	const decisions = [];
	for (const one of raw) {
		const got = decisionOf(one, open);
		if (got.rule !== undefined) return got;
		if (decisions.some((d) => sameId(d.id, got.decision.id) || readAlike(d, got.decision))) return bad("decisions", "duplicate");
		decisions.push(got.decision);
	}
	return { decisions };
}

/**
 * A person's own words as an answer (issue #1573), `{ answer }`, or `{ why }`: `empty`, `long`, `ask` for a question back, which nothing would
 * answer here, or a sentence for what a person could not have read. A new line stays.
 */
export function ownAnswer(text) {
	const answer = typeof text === "string" ? text.replace(/\r\n?/g, "\n").trim() : "";
	if (answer === "") return { why: "empty" };
	if (answer.length > DECISION_WORDS_MAX) return { why: "long" };
	const unseen = outOfSight(answer) ?? (/[\p{Cc}\p{Cs}\p{Cn}\p{Zl}\p{Zp}]/u.test(answer.replaceAll("\n", "")) ? "a character that is not text; take it out" : null);
	return unseen !== null ? { why: unseen } : /[?？؟]$/u.test(answer) ? { why: "ask" } : { answer };
}

/** What a person saw of a decision as they answered it: an update that asks it otherwise since makes another digest. What it unblocks is not in it. */
export function decisionDigest(d) {
	return createHash("sha256").update(JSON.stringify([d.id, d.question, d.why, d.choices.map((c) => [c.label, c.effect ?? null]), d.suggested ?? null, d.changed ?? null])).digest("hex").slice(0, 16);
}

/**
 * The id a decided one has in the project's settled answers (`PROJECT_SETTLED_SOURCES.goal`): its own id and its question's words, since an
 * update that numbers its decisions anew may ask two questions under one id, and neither answer may take the other's place unseen.
 */
export const settledIdOf = (d) => `goal-${d.id.toLowerCase()}-${createHash("sha256").update(questionWords(d.question)).digest("hex").slice(0, 8)}`;

// ---- the record ------------------------------------------------------------------------------------------------------------------

const EMPTY = Object.freeze({ at: null, jobId: null, list: Object.freeze([]), left: Object.freeze([]), decided: Object.freeze([]) });
const time = (v) => Number.isSafeInteger(v) && v >= 0;
const words = (v, max) => typeof v === "string" && v.length > 0 && v.length <= max;

/** What an answer took off the project's settled list as it was given: another answer to the question, or the oldest one of a full list. */
export const DECISION_TOOK = Object.freeze(["same", "full"]);

/** An answer of the record held to its shape, or null: anything with the Valkey's URL can write the key. */
function decidedOf(e, inner = false) {
	if (!plain(e) || typeof e.id !== "string" || !DECISION_ID_RE.test(e.id) || !words(e.question, DECISION_QUESTION_MAX) || !words(e.answer, DECISION_WORDS_MAX) || !["choice", "words"].includes(e.way) || !time(e.at) || !words(e.by, 128)) return null;
	if (typeof e.asked !== "string" || !/^[0-9a-f]{16}$/.test(e.asked)) return null;
	const took = Array.isArray(e.took) ? DECISION_TOOK.filter((why) => e.took.includes(why)) : [];
	const before = inner || e.before === undefined ? null : decidedOf(e.before, true);
	return { id: e.id, question: e.question, asked: e.asked, answer: e.answer, way: e.way, at: e.at, by: e.by, ...(words(e.changed, DECISION_WHY_MAX) && { changed: e.changed }), ...(took.length > 0 && { took }), ...(before !== null && { before }) };
}

/**
 * The stored record read back: `{ at, jobId, list, left, decided }`, empty for none; `{ newer: true }` for a later release's, which this one
 * neither reads nor writes over, and `{ corrupt: true }` for one it cannot read whole. A part it cannot read is never "none".
 */
export function decisionsOf(raw) {
	if (raw === null || raw === undefined) return EMPTY;
	let v;
	try {
		v = JSON.parse(raw);
	} catch {
		return { corrupt: true };
	}
	if (!plain(v)) return { corrupt: true };
	if (Number.isSafeInteger(v.v) && v.v > DECISIONS_VERSION) return { newer: true };
	if (v.v !== DECISIONS_VERSION || !Array.isArray(v.list) || !Array.isArray(v.left) || !Array.isArray(v.decided)) return { corrupt: true };
	const list = v.list.map((d) => { const { since, ...asked } = plain(d) ? d : {}; const got = decisionOf(asked, null); return got.rule === undefined && time(since) ? { ...got.decision, since } : null; });
	const left = v.left.map((d) => (plain(d) && typeof d.id === "string" && DECISION_ID_RE.test(d.id) && words(d.question, DECISION_QUESTION_MAX) && time(d.at) ? { id: d.id, question: d.question, at: d.at } : null));
	const decided = v.decided.map((e) => decidedOf(e));
	if ([...list, ...left, ...decided].includes(null)) return { corrupt: true };
	return { at: time(v.at) ? v.at : null, jobId: typeof v.jobId === "string" ? v.jobId : null, list, left, decided };
}

/** The record as it is stored. */
export const decisionsText = (record) => JSON.stringify({ v: DECISIONS_VERSION, at: record.at, jobId: record.jobId, list: record.list, left: record.left, decided: record.decided });

/** What a person decided of `d` in these very words, or null. */
const standing = (record, d) => record.decided.find((e) => sameWords(e, d)) ?? null;

/** What a person decided of `d`, or null where it is open: never decided in these words, or asked again for a fact it was not decided under. */
export function answerOf(record, d) {
	const got = standing(record, d);
	return got === null || (d.changed !== undefined && !(got.changed !== undefined && sameLine(got.changed, d.changed))) ? null : got;
}

/** The answer that one to `d` takes the place of, or null: to these words, or to a question a run reads as this one. One under its id alone stays. */
export const replacedBy = (record, d) => standing(record, d) ?? record.decided.find((e) => readAlike(e, d)) ?? null;

/**
 * What was decided that a person reads beside `d` as they answer it, or null where `d` is not open or nothing was: what its answer would take the
 * place of, else what stands under its id in other words, unless the list asks that very question under another id.
 */
export const answerBefore = (record, d) =>
	answerOf(record, d) !== null ? null : (replacedBy(record, d) ?? record.decided.find((e) => sameId(e.id, d.id) && !record.list.some((o) => sameWords(o, e))) ?? null);

/**
 * Whether a run would read the answer `e` under a question that is open: the roadmap asks it in other words now, in its choices or its marks,
 * which a run does not tell apart. One asked again for a named fact is the same question, and runs keep its answer until a person gives another.
 */
export const misread = (record, e) => record.list.some((d) => readAlike(d, e) && standing(record, d) === null);

/**
 * What a project keeps for its runs, as they are told it now (`makeSettled`'s `goalAnswers`): `(project, list)` without a goal's answer that is
 * `misread`. `decisions(project)` reads the record. Where that fails, or this release cannot read it, every goal's answer is left out: one left
 * out costs a question more at most, and one under another question misleads. Read only where the list holds a goal's answer.
 */
export function makeGoalAnswers({ decisions, log = () => {} }) {
	return async (project, list) => {
		if (!list.some((e) => e.source === "goal")) return list;
		const record = await decisions(project).catch(() => null);
		const known = Array.isArray(record?.list);
		if (!known) log("settled_unread", { reason: "goal-decisions" });
		return list.filter((e) => e.source !== "goal" || (known && !misread(record, e)));
	};
}

/**
 * The open decisions, the one that holds up the most first: by how many items it unblocks that are still open (`isOpen`), then the one asked
 * longest ago, then the update's own order. Each with `unblocks` as those items alone.
 */
export function openDecisions(record, isOpen = () => true) {
	return record.list.filter((d) => answerOf(record, d) === null)
		.map((d, i) => ({ d: { ...d, unblocks: d.unblocks.filter((ref) => isOpen(ref)) }, i }))
		.sort((a, b) => b.d.unblocks.length - a.d.unblocks.length || a.d.since - b.d.since || a.i - b.i)
		.map(({ d }) => d);
}

/** The record once an update asked `decisions`: the whole list, each open question that is not in it any more named in `left`. */
export function askedNow(record, decisions, { at, jobId = null }) {
	const askedIn = (d) => decisions.some((e) => sameLine(e.question, d.question));
	const list = decisions.map((d) => {
		const was = record.list.find((e) => sameLine(e.question, d.question));
		// One in other words, or open again, is new to a person from now; any other waits as long as it did.
		return { ...d, since: was !== undefined && (answerOf(record, was) === null) === (answerOf(record, d) === null) ? was.since : at };
	});
	const gone = openDecisions(record).filter((d) => !askedIn(d)).map((d) => ({ id: d.id, question: d.question, at }));
	return { ...record, at, jobId, list, left: [...gone, ...record.left.filter((d) => !askedIn(d))].slice(0, DECISIONS_LEFT_MAX) };
}

/** The record once a person decided `d` (one of its list): what it took the place of is kept for the Undo, and `took` says what the project's list lost. */
export function decidedNow(record, d, { answer, way, at, by, took = [] }) {
	const before = replacedBy(record, d);
	const { before: _older, ...was } = before ?? {};
	const entry = { id: d.id, question: d.question, asked: wordsOf(d), answer, way, at, by, ...(d.changed !== undefined && { changed: d.changed }), ...(took.length > 0 && { took }), ...(before !== null && { before: was }) };
	const decided = [entry, ...record.decided.filter((e) => e !== before)];
	// Past the bound the oldest that no update asks any more goes: one still asked would come back as if nobody had decided it.
	while (decided.length > DECIDED_MAX) {
		const old = decided.findLastIndex((e) => !record.list.some((q) => sameWords(q, e)));
		decided.splice(old === -1 ? decided.length - 1 : old, 1);
	}
	return { ...record, decided };
}

/** The record once a person took `entry` (one of its decided) back: the one that stood before it stands again, or none does. */
export function undecidedNow(record, entry) {
	return { ...record, decided: record.decided.flatMap((e) => (e !== entry ? [e] : entry.before === undefined ? [] : [entry.before])) };
}

/** A decided one as the project's settled answers keep it (`keepForProject`, source `goal`). */
export const settledOfDecision = (e) => ({ id: settledIdOf(e), question: e.question, answer: e.answer, at: e.at, by: "operator" });
/** The same of the one that stood before it, or null. */
export const settledBefore = (e) => (e.before === undefined ? null : settledOfDecision(e.before));
