/**
 * pi's draft of a task (issue #1358 part 2, `DES-TASK-DRAFT`, `INT-TASK-DRAFTS`): what a person may ask for, how it is kept,
 * and what a draft may hold. The console and the worker read this one module; the job is task-draft-runtime.mjs.
 *
 * A DRAFT IS BOUGHT ONCE. A person's confirm keeps one record of their words here and queues one job that names it. The record
 * is the one thing that says whether a draft may still be bought: it goes from `pending` to `running` in one compare and set,
 * right before the job's cap is reserved, and never back, so a job that is picked up again, by a worker that took over or by
 * one that was only slow, buys nothing. The same words on the same repository are the same draft, whoever presses: a second
 * press, a second tab and a lost answer find the one there is. A new one is bought only by a person who saw the last end
 * (`again`), and only once for each they saw.
 *
 * WHAT IT HOLDS IS PRIVATE: the person's words, and text a model wrote from them and from the repository's code. It is kept
 * `TASK_DRAFT_KEEP_MS` for the operator's own page, and goes to no log, no run record, no agent and no other page.
 *
 * WHAT A MODEL WROTE IS NOT TRUSTED (`CONST-ISSUE-TEXT-IS-DATA`). `draftOf` is the one reading of it, used by the runner
 * in its own spelling, by the worker and by the console: plain text under a length, no control character, no more lines than a
 * person would read, and an automation only by a key the worker gave. It is never written anywhere but in the form a person
 * reads and edits; what could reach someone or close something from there is named beside it (`draftMarks`), never taken out.
 */
import { createHash } from "node:crypto";
import { TOKEN_NAME_RE } from "./console-tokens.mjs";
import { DRAFT_OPEN, draftDayKey as dayKeyOf, draftSameKey as sameKeyOf, makeDraftStore } from "./draft-store.mjs";
import { modelIdProblem, providerIdProblem } from "./model-ref.mjs";
import { SKILL_NAME_RE } from "./flow-gate.mjs";
import { folderMember } from "./folder-tasks.mjs";
import { isProjectId } from "./project-id.mjs";
import { makeFieldsOf, unseenIn } from "./roadmap-asks.mjs";
import { memberRepo } from "./roadmap-items.mjs";
import { TASK_DRAFT_CAP_MAX_MICROS } from "./task-draft-cap.mjs";
import { isTaskDraftId } from "./task-draft-ref.mjs";
import { picturesDigestParts, taskPicturesOf } from "./task-pictures.mjs";
import { withoutHidden, withoutUnseen } from "./unseen.mjs";

export { TASK_DRAFT_CAP_MAX_MICROS, TASK_DRAFT_CAP_MICROS, TASK_DRAFT_PICTURES_CAP_MICROS, goalsLookCap, stepsDraftCap, taskDraftCap, taskDraftPicturesCap } from "./task-draft-cap.mjs";
export { isTaskDraftId, taskDraftJobId } from "./task-draft-ref.mjs";
export { redactAsRead } from "./unseen.mjs";

export const TASK_DRAFTS_KEY = "tasks:drafts";
export const draftSameKey = (same, key = TASK_DRAFTS_KEY) => sameKeyOf(same, key);
export const draftDayKey = (at, key = TASK_DRAFTS_KEY) => dayKeyOf(at, key);

/** A person's words: at most this many bytes of UTF-8, as an issue's text. */
export const TASK_DRAFT_WORDS_BYTES = 8192;
/** The minutes of one draft: a few reads and an answer, "about half a minute". */
export const TASK_DRAFT_MINUTES = 5;
/** How long a draft waits for a worker. Past it nothing is bought: the person has long written it themselves. */
export const TASK_DRAFT_WAIT_MS = 10 * 60_000;
/** How long one that began is waited for: its minutes, the image's pull and the repository's fetch. */
export const TASK_DRAFT_RUN_MS = 15 * 60_000;
/** How long a draft is kept, with its words, after it was asked for. */
export const TASK_DRAFT_KEEP_MS = 24 * 60 * 60_000;
/** How long the same words are the same draft, unless the person asks for another of one they saw end. */
export const TASK_DRAFT_SAME_MS = 60 * 60_000;
/** The most drafts asked for in one UTC day, and the most that wait or run at once, over the whole deployment. */
export const TASK_DRAFTS_DAY = 50;
export const TASK_DRAFTS_IN_HAND = 4;
/** The most kept at all; the oldest ended go first. */
export const TASK_DRAFTS_MAX = 64;

/** What a draft may hold. */
export const DRAFT_BODY_BYTES = 4096;
export const DRAFT_BODY_LINES = 200;
export const DRAFT_DONE_WHEN = 10;
export const DRAFT_DONE_WHEN_CHARS = 300;

/**
 * `pending` (its job waits), `running` (a worker took it up; its cap is reserved), and the ends: `drafted`, `failed` (`why`),
 * `stopped` (a person stopped it before it began), `expired` (no worker took it in time), `lost` (it began and nobody said how
 * it ended, so its whole cap counts as spent).
 */
export const TASK_DRAFT_STATES = Object.freeze(["pending", "running", "drafted", "failed", "stopped", "expired", "lost"]);
export const TASK_DRAFT_OPEN = DRAFT_OPEN;
/**
 * Why pi saw fewer pictures than came with the words (issue #1697), a closed word each: `model` (it cannot look at one), `cost` (the draft's cap had
 * no room for more, or the model's own window), `image` (the job image is older than this), `gone` (they were not kept any more) and `unread` (Valkey
 * did not say).
 */
export const TASK_DRAFT_UNSEEN_WHY = Object.freeze(["model", "cost", "image", "gone", "unread"]);
/** A record with pictures, which an earlier release reads as none and leaves alone: it would draft without them and say nothing of it. */
export const TASK_DRAFT_PICTURES_V = 2;
/**
 * Why a draft failed, a closed word each, which the console says in its own words:
 *   cap         its cap had no room for it, or none left before it was done
 *   bound       a call was billed more than the most it could cost, so it stopped there
 *   budget      one of the deployment's limits had no room, so nothing was bought
 *   model       the model may not be used, or could not be reached as itself
 *   image       the job image is older than drafts are, so nothing was bought
 *   repository  the repository could not be read, so nothing was bought
 *   changed     the repository left the project since the confirm, or drafts were turned off, so nothing was bought
 *   secret      the words held a key of that worker's, so they were sent nowhere
 *   no-draft    it ended with no draft, or with one that does not read as one
 *   stopped     the run was stopped, or failed
 */
export const TASK_DRAFT_WHY = Object.freeze(["cap", "bound", "budget", "model", "image", "repository", "changed", "secret", "no-draft", "stopped"]);

const DIGEST_RE = /^[a-f0-9]{64}$/;
const REASON_RE = /^[a-z][a-z0-9-]{0,63}$/;
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const iso = (ms) => new Date(ms).toISOString();
const timeOf = (v) => typeof v === "string" && Number.isFinite(Date.parse(v));
const bytes = (text) => Buffer.byteLength(text, "utf8");
const sha256 = (text) => createHash("sha256").update(text).digest("hex");

/**
 * A person's words for a draft, `{ words }` or `{ refusal }`: text, some of it, and not more than an issue's. All of it goes to the model, so
 * a character nobody sees is refused at the press, as New task refuses it (issue #1242): the preview shows the words, and a sentence in
 * tag characters would be bought with them and stand on nobody's screen. `stored`: words that were taken before are read as they are.
 */
export function draftWordsOf(raw, { stored = false } = {}) {
	const text = typeof raw === "string" ? raw.replace(/\r\n?/g, "\n").trim() : "";
	if (withoutUnseen(text).trim() === "") return { refusal: "write what should happen first: pi drafts from your words" };
	if (bytes(text) > TASK_DRAFT_WORDS_BYTES) return { refusal: `your words must be at most 8 KiB (${TASK_DRAFT_WORDS_BYTES} bytes); they are ${bytes(text)}` };
	if (/\p{Cc}/u.test(text.replace(/[\n\t]/g, ""))) return { refusal: "your words hold a control character; they may hold line breaks and tabs" };
	const unseen = stored ? null : unseenIn("what you wrote", text);
	if (unseen !== null) return { refusal: unseen };
	return { words: text };
}

/** Where a draft is for, `{ kind, repo }` of a repository on a forge or `{ folder }`, or null for neither: a member of a project, as projects.json has it. */
export function draftPlaceOf(member) {
	const repo = memberRepo(member);
	return repo ?? (folderMember(member) === null ? null : { folder: member });
}
/** What makes two presses the same draft: the repository, or the folder by its exact path, the words and, where there are any, the pictures, whoever presses. */
export const draftDigest = ({ member, words, pictures = [] }) => sha256(JSON.stringify([folderMember(member) ?? String(member).toLowerCase(), words, ...(pictures.length > 0 ? [picturesDigestParts(pictures)] : [])]));

// ---- what a model wrote --------------------------------------------------------------------------------------------------

/**
 * `text` without what nobody sees (`withoutHidden`), a space where one was drawn as a blank or as another line's end. New task refuses each
 * of these from a person (`makeFieldsOf`, issue #1242), so a draft that kept one would be bought and thrown away, or stand in the form where
 * nobody could find what is refused. What is drawn stays as it was written: the joiner inside a Persian word, an emoji of several parts and
 * a flag. A control character stays too, since it is no draft (below).
 */
const seenOf = (text) => text.replace(/[\p{Zl}\p{Zp}\u2800]/gu, " ").split(/(\p{Cc})/u).map((part, i) => (i % 2 === 1 ? part : withoutHidden(part))).join("");

/**
 * A draft a runner handed back, read strictly: `{ title, body, doneWhen, automation }` or null, with `heldBack` true where the
 * runner kept something of the repository from the model that looked like a key. `keys` the automations the
 * worker offered it, by the key it gave each; `automation` is one of them or null for none. One thing out of place is no draft:
 * nothing is cut to fit, since a text cut in the middle says something else. Only what nobody sees is taken out (`seenOf`: a
 * zero width space, a direction mark, a tag character, an icon font's own), so what the person reads in the form is all there is.
 */
export function draftOf(value, { member, keys = [] } = {}) {
	if (!isObject(value)) return null;
	const { heldBack, ...said } = value;
	if (Object.keys(said).sort().join() !== "automation,body,doneWhen,title,version" || value.version !== 1 || (heldBack !== undefined && heldBack !== true)) return null;
	const { doneWhen, automation } = value;
	if (typeof value.title !== "string" || typeof value.body !== "string" || bytes(value.body) > DRAFT_BODY_BYTES) return null;
	const [title, body] = [seenOf(value.title), seenOf(value.body)];
	if (body.split("\n").length > DRAFT_BODY_LINES) return null;
	if (automation !== null && !keys.includes(automation)) return null;
	if (!Array.isArray(doneWhen) || doneWhen.length > DRAFT_DONE_WHEN) return null;
	const lines = [];
	for (const line of doneWhen) {
		const text = typeof line === "string" ? seenOf(line).trim() : "";
		if (text === "" || [...text].length > DRAFT_DONE_WHEN_CHARS || /\p{Cc}/u.test(text)) return null;
		lines.push(text);
	}
	// A folder's task is kept here, so it has no forge's rules for a title.
	const fields = makeFieldsOf({ title, body, member: memberRepo(member) === null ? null : member }, { commands: false });
	if (fields.refusal) return null;
	return { title: fields.title, body: fields.body ?? "", doneWhen: lines, automation, ...(heldBack === true && { heldBack: true }) };
}

/** A name after an @, wherever no letter or digit stands before it. Inside a pair of backticks a forge tells no one. */
const MENTION_RE = /(?<![\p{L}\p{N}])@([A-Za-z0-9][A-Za-z0-9_.-]{0,62}(?:\/[A-Za-z0-9][A-Za-z0-9_.-]{0,62}){0,8})/gu;
const CLOSING_WORD = "close[sd]?|closing|fix(?:e[sd]|ing)?|resolve[sd]?|resolving|implement(?:s|ed|ing)?";
const ITEM = "(?:[\\w.-]{1,64}(?:\\/[\\w.-]{1,64}){1,8})?[#!]\\d+|GH-\\d+|AB#\\d+|https?:\\/\\/[^\\s<>()]{1,300}\\/(?:issues|work_items|_workitems\\/edit|merge_requests|pull|pulls|pullrequest)\\/\\d+";
/** A closing word, what may stand around a reference (a colon, a list's or a link's marks, "issue"), and the reference. */
const CLOSING_RE = new RegExp(`(?<![\\p{L}\\p{N}])(?:${CLOSING_WORD})(?![\\p{L}\\p{N}])[\\s:*_~\`[(-]{0,10}(?:(?:issue|bug|task|item|pr|request)s?[\\s:*_~\`[(]{1,10})?(?:${ITEM})`, "giu");
/** A comment of HTML's, which a forge reads past: a closing word before one closes the reference after it. */
const COMMENT_RE = /<!--[\s\S]*?-->/g;
/** A text as a forge reads it: without the characters nobody sees, and with the marks HTML writes another way. */
const asForge = (text) => withoutUnseen(text).replace(/&(?:#0*64|#x0*40|commat);/gi, "@").replace(/&(?:#0*35|#x0*23|num);/gi, "#").replace(/&(?:nbsp|#160|#x0*a0);/gi, " ");

/**
 * What a text would do by itself once it is on a forge: the accounts it names, who are told, and the phrases that close
 * something where the text, or a commit message or a pull request made from it, is merged. Read as a forge reads it, so a
 * character nobody sees hides neither, and in doubt it marks: a phrase marked for nothing costs a look, one missed tells
 * someone or closes something. `{ mentions, closing }`, each once, in order, at most ten.
 */
export function draftMarks({ title = "", body = "", doneWhen = [] } = {}) {
	const read = asForge([title, body, ...doneWhen].join("\n"));
	// Both with its comments and without them: in doubt it marks.
	const bare = read.replace(COMMENT_RE, " ");
	const text = bare === read ? read : `${read}\n${bare}`;
	const first = (found) => [...new Set(found)].slice(0, 10);
	const code = [...text.matchAll(/(?<!`)`[^`\n]+`(?!`)/g)].map((m) => [m.index, m.index + m[0].length]);
	return {
		mentions: first([...text.matchAll(MENTION_RE)].filter((m) => !code.some(([from, to]) => m.index > from && m.index < to)).map((m) => `@${m[1].replace(/[._-]+$/, "")}`)),
		closing: first([...text.matchAll(CLOSING_RE)].map((m) => m[0].replace(/\s+/g, " "))),
	};
}

// ---- the record, as it is stored -------------------------------------------------------------------------------------------

/**
 * A stored draft REBUILT from its closed fields, or null for one this release does not read, which nothing acts on: as an ask
 * of a new task is (new-task.mjs `askOf`).
 */
export function taskDraftOf(text) {
	let a;
	try {
		a = JSON.parse(text);
	} catch {
		return null;
	}
	if (!isObject(a) || a.v !== (a.pictures === undefined ? 1 : TASK_DRAFT_PICTURES_V) || !isTaskDraftId(a.id) || !TASK_DRAFT_STATES.includes(a.state) || !timeOf(a.at)) return null;
	if (!isProjectId(a.project) || draftPlaceOf(a.member) === null || !TOKEN_NAME_RE.test(a.by ?? "") || !DIGEST_RE.test(a.same ?? "")) return null;
	if (modelIdProblem(a.model) || providerIdProblem(a.provider)) return null;
	if (!Number.isSafeInteger(a.capMicros) || a.capMicros <= 0 || a.capMicros > TASK_DRAFT_CAP_MAX_MICROS) return null;
	const said = draftWordsOf(a.words, { stored: true });
	if (said.refusal || (a.state === "running" && !timeOf(a.startedAt))) return null;
	const pictures = a.pictures === undefined ? null : taskPicturesOf(a.pictures);
	if (a.pictures !== undefined && pictures === null) return null;
	let draft = {};
	if (a.state === "drafted") {
		const read = draftOf({ version: 1, title: a.title, body: a.body, doneWhen: a.doneWhen, automation: null, ...(a.heldBack !== undefined && { heldBack: a.heldBack }) }, { member: a.member });
		if (read === null) return null;
		const auto = a.automation;
		draft = { title: read.title, body: read.body, doneWhen: read.doneWhen, ...(read.heldBack && { heldBack: true }), ...(isObject(auto) && Number.isSafeInteger(auto.index) && auto.index >= 0 && DIGEST_RE.test(auto.digest ?? "") && { automation: { index: auto.index, digest: auto.digest } }), ...(folderMember(a.member) !== null && SKILL_NAME_RE.test(a.skill ?? "") && { skill: a.skill }) };
	}
	return {
		v: a.v, id: a.id, at: a.at, by: a.by, state: a.state, project: a.project, member: a.member, same: a.same,
		provider: a.provider, model: a.model, capMicros: a.capMicros, words: said.words, ...(pictures !== null && { pictures }), ...draft,
		// How many of them pi saw, in the person's order, and why no more.
		...(pictures !== null && a.state === "drafted" && Number.isSafeInteger(a.saw) && a.saw >= 0 && a.saw <= pictures.length && { saw: a.saw, ...(a.saw < pictures.length && TASK_DRAFT_UNSEEN_WHY.includes(a.sawWhy) && { sawWhy: a.sawWhy }) }),
		...(typeof a.host === "string" && a.host.length <= 64 && { host: a.host }),
		...Object.fromEntries(["startedAt", "endedAt"].filter((k) => timeOf(a[k])).map((k) => [k, a[k]])),
		...(TASK_DRAFT_WHY.includes(a.why) && { why: a.why }),
		...(typeof a.reason === "string" && REASON_RE.test(a.reason) && { reason: a.reason }),
		...(Number.isSafeInteger(a.costMicros) && a.costMicros >= 0 && { costMicros: a.costMicros }),
	};
}

/**
 * Where a draft stands at `at`, whatever its stored state says: one nobody took in time expired, one that began and whose end
 * nobody said is lost, and one past its keep goes (null).
 */
export function draftStands(d, at) {
	if (at - Date.parse(d.at) > TASK_DRAFT_KEEP_MS) return null;
	if (d.state === "pending" && at - Date.parse(d.at) > TASK_DRAFT_WAIT_MS) return { ...d, state: "expired", endedAt: iso(at) };
	if (d.state === "running" && at - Date.parse(d.startedAt) > TASK_DRAFT_RUN_MS) return { ...d, state: "lost", endedAt: iso(at) };
	return d;
}

/** The drafts of tasks over one Valkey client (draft-store.mjs, whose steps these are). `waiting()` here is the drafts of a folder. */
export function makeTaskDrafts({ redis, now, newId, key = TASK_DRAFTS_KEY }) {
	const store = makeDraftStore({
		redis, ...(now && { now }), ...(newId && { newId }), key, isId: isTaskDraftId, recordOf: taskDraftOf, digestOf: draftDigest, versionOf: ({ pictures }) => (pictures === undefined ? 1 : TASK_DRAFT_PICTURES_V), standsAt: draftStands,
		limits: { keepMs: TASK_DRAFT_KEEP_MS, max: TASK_DRAFTS_MAX, sameMs: TASK_DRAFT_SAME_MS, day: TASK_DRAFTS_DAY, inHand: TASK_DRAFTS_IN_HAND },
	});
	return { ...store, waiting: async () => (await store.waiting()).filter((d) => folderMember(d.member) !== null) };
}
