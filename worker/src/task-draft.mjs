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
import { createHash, randomBytes } from "node:crypto";
import { TOKEN_NAME_RE } from "./console-tokens.mjs";
import { modelIdProblem, providerIdProblem } from "./model-ref.mjs";
import { SKILL_NAME_RE } from "./flow-gate.mjs";
import { folderMember } from "./folder-tasks.mjs";
import { valkeyClock } from "./new-task.mjs";
import { isProjectId } from "./project-id.mjs";
import { makeFieldsOf, unseenIn } from "./roadmap-asks.mjs";
import { memberRepo } from "./roadmap-items.mjs";
import { TASK_DRAFT_CAP_MAX_MICROS } from "./task-draft-cap.mjs";
import { isTaskDraftId } from "./task-draft-ref.mjs";
import { withoutHidden, withoutUnseen } from "./unseen.mjs";

export { TASK_DRAFT_CAP_MAX_MICROS, TASK_DRAFT_CAP_MICROS, taskDraftCap } from "./task-draft-cap.mjs";
export { isTaskDraftId, taskDraftJobId } from "./task-draft-ref.mjs";
export { redactAsRead } from "./unseen.mjs";

export const TASK_DRAFTS_KEY = "tasks:drafts";
export const draftSameKey = (same, key = TASK_DRAFTS_KEY) => `${key}:same:${same}`;
export const draftDayKey = (at, key = TASK_DRAFTS_KEY) => `${key}:day:${new Date(at).toISOString().slice(0, 10)}`;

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
export const TASK_DRAFT_OPEN = Object.freeze(["pending", "running"]);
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
/** What makes two presses the same draft: the repository, or the folder by its exact path, and the words, whoever presses. */
export const draftDigest = ({ member, words }) => sha256(JSON.stringify([folderMember(member) ?? String(member).toLowerCase(), words]));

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
	const fields = makeFieldsOf({ title, body, member: memberRepo(member) === null ? null : member });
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
	if (!isObject(a) || a.v !== 1 || !isTaskDraftId(a.id) || !TASK_DRAFT_STATES.includes(a.state) || !timeOf(a.at)) return null;
	if (!isProjectId(a.project) || draftPlaceOf(a.member) === null || !TOKEN_NAME_RE.test(a.by ?? "") || !DIGEST_RE.test(a.same ?? "")) return null;
	if (modelIdProblem(a.model) || providerIdProblem(a.provider)) return null;
	if (!Number.isSafeInteger(a.capMicros) || a.capMicros <= 0 || a.capMicros > TASK_DRAFT_CAP_MAX_MICROS) return null;
	const said = draftWordsOf(a.words, { stored: true });
	if (said.refusal || (a.state === "running" && !timeOf(a.startedAt))) return null;
	let draft = {};
	if (a.state === "drafted") {
		const read = draftOf({ version: 1, title: a.title, body: a.body, doneWhen: a.doneWhen, automation: null, ...(a.heldBack !== undefined && { heldBack: a.heldBack }) }, { member: a.member });
		if (read === null) return null;
		const auto = a.automation;
		draft = { title: read.title, body: read.body, doneWhen: read.doneWhen, ...(read.heldBack && { heldBack: true }), ...(isObject(auto) && Number.isSafeInteger(auto.index) && auto.index >= 0 && DIGEST_RE.test(auto.digest ?? "") && { automation: { index: auto.index, digest: auto.digest } }), ...(folderMember(a.member) !== null && SKILL_NAME_RE.test(a.skill ?? "") && { skill: a.skill }) };
	}
	return {
		v: 1, id: a.id, at: a.at, by: a.by, state: a.state, project: a.project, member: a.member, same: a.same,
		provider: a.provider, model: a.model, capMicros: a.capMicros, words: said.words, ...draft,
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

/**
 * Keep a draft, unless its words have one. KEYS: the drafts, the same words' key, the day's count. ARGV: the id, the record, how
 * long the drafts are kept, the most of them, how long the same words are one draft, the most a day, the most open at once, the
 * draft the person saw end and asks another of ("" for none). "ok", "full", "day", "busy", "used", or `same:<id>`.
 */
const ADD_SCRIPT = `-- task-draft-add
local held = redis.call('GET', KEYS[2])
if held then
  if held ~= ARGV[8] then return 'same:' .. held end
  local raw = redis.call('HGET', KEYS[1], held)
  if raw then
    local ok, was = pcall(cjson.decode, raw)
    if not ok or was['state'] == 'pending' or was['state'] == 'running' then return 'same:' .. held end
  end
end
if redis.call('HEXISTS', KEYS[1], ARGV[1]) == 1 then return 'used' end
if redis.call('HLEN', KEYS[1]) >= tonumber(ARGV[4]) then return 'full' end
local open = 0
for _, raw in ipairs(redis.call('HVALS', KEYS[1])) do
  local ok, was = pcall(cjson.decode, raw)
  if ok and (was['state'] == 'pending' or was['state'] == 'running') then open = open + 1 end
end
if open >= tonumber(ARGV[7]) then return 'busy' end
if tonumber(redis.call('GET', KEYS[3]) or '0') >= tonumber(ARGV[6]) then return 'day' end
redis.call('INCR', KEYS[3])
redis.call('PEXPIRE', KEYS[3], 172800000)
redis.call('HSET', KEYS[1], ARGV[1], ARGV[2])
redis.call('PEXPIRE', KEYS[1], ARGV[3])
redis.call('SET', KEYS[2], ARGV[1], 'PX', ARGV[5])
return 'ok'`;

/** Change one draft, only while it is as it was read. KEYS: the drafts. ARGV: the id, as read, as changed ("" to drop it), the keep. */
const SWAP_SCRIPT = `-- task-draft-swap
if redis.call('HGET', KEYS[1], ARGV[1]) ~= ARGV[2] then return 0 end
if ARGV[3] == '' then redis.call('HDEL', KEYS[1], ARGV[1]) else redis.call('HSET', KEYS[1], ARGV[1], ARGV[3]) end
redis.call('PEXPIRE', KEYS[1], ARGV[4])
return 1`;

const READ_TRIES = 4;
const contended = () => Object.assign(new Error("a draft that changes at every read"), { code: "contended" });

/**
 * The drafts over one Valkey client (`hgetall`, `hget`, `get`, `eval`, `time`). Throws only where Valkey did not answer. Every
 * age is judged by Valkey's own clock, as a new task's is.
 *   `read(id)`           one draft as it stands now, or null
 *   `sameAs(fields)`     the id of the draft these words on this repository have, or null
 *   `add(fields, { again })`  `{ outcome: "added", draft }`, `{ outcome: "same", id }`, or `{ outcome: "full" | "busy" | "day" }`
 *   `waiting()`          the drafts of a folder that nobody began, each as it is stored
 *   `claim(id, host)`    the one step that lets a host put a folder's draft in line: true for the one host that has it, as often as it asks
 *   `begin(id, host)`    the one step that lets it be bought: the draft, now `running`, or null where it is not `pending` any more
 *   `end(id, next)`      write its end; true where this write is the one that ended it. A late end of one called `lost` counts, and
 *                        one that never began cost nothing, whatever ended it
 *   `stop(id)`           a person's stop: "stopped" (it never begins), "running" (its run has to be stopped), or null
 */
export function makeTaskDrafts({ redis, now = valkeyClock(redis), newId = () => randomBytes(8).toString("hex"), key = TASK_DRAFTS_KEY }) {
	const swap = async ({ id, raw }, next) => Number(await redis.eval(SWAP_SCRIPT, 1, key, id, raw, next === null ? "" : JSON.stringify(next), String(TASK_DRAFT_KEEP_MS))) === 1;
	const rowOf = async (id) => {
		const raw = isTaskDraftId(id) ? await redis.hget(key, id) : null;
		const draft = typeof raw === "string" ? taskDraftOf(raw) : null;
		return draft === null ? null : { id, raw, draft };
	};
	/** Change a draft by `step(draft, at)`: the next record, or undefined to leave it. Answers the record as written, or null. */
	async function change(id, step) {
		for (let tries = 0; tries < READ_TRIES; tries += 1) {
			const row = await rowOf(id);
			if (row === null) return null;
			const at = await now();
			const next = step(row.draft, at);
			if (next === undefined) return null;
			if (await swap(row, next)) return next;
		}
		throw contended();
	}
	/** Every one past its time is written as it stands, and room is made: the oldest that ended go first. */
	async function tidy() {
		const at = await now();
		const rows = Object.entries((await redis.hgetall(key)) ?? {}).map(([id, raw]) => ({ id, raw, draft: taskDraftOf(raw) }));
		const kept = [];
		for (const row of rows) {
			const next = row.draft === null ? null : draftStands(row.draft, at);
			if (next !== row.draft || row.draft === null) await swap(row, next);
			else kept.push(row);
		}
		const ended = kept.filter((row) => !TASK_DRAFT_OPEN.includes(row.draft.state)).sort((a, b) => Date.parse(a.draft.at) - Date.parse(b.draft.at));
		for (const row of ended.slice(0, Math.max(0, kept.length - TASK_DRAFTS_MAX + 1))) await swap(row, null);
	}
	return {
		key,
		now: async () => now(),
		tidy,
		async read(id) {
			for (let tries = 0; tries < READ_TRIES; tries += 1) {
				const row = await rowOf(id);
				if (row === null) return null;
				const stands = draftStands(row.draft, await now());
				// An end that only the clock gives it is written before it is said, as a new task's is.
				if (stands === row.draft || (await swap(row, stands))) return stands;
			}
			throw contended();
		},
		async sameAs(fields) {
			return (await redis.get(draftSameKey(draftDigest(fields), key))) ?? null;
		},
		async add(fields, { again = null } = {}) {
			await tidy();
			const at = await now();
			const draft = { v: 1, id: newId(), ...fields, same: draftDigest(fields), at: iso(at), state: "pending" };
			const text = JSON.stringify(draft);
			if (taskDraftOf(text) === null) throw Object.assign(new Error("a draft that does not read back"), { code: "invalid" });
			const said = String(await redis.eval(ADD_SCRIPT, 3, key, draftSameKey(draft.same, key), draftDayKey(at, key), draft.id, text, String(TASK_DRAFT_KEEP_MS), String(TASK_DRAFTS_MAX), String(TASK_DRAFT_SAME_MS), String(TASK_DRAFTS_DAY), String(TASK_DRAFTS_IN_HAND), isTaskDraftId(again) ? again : ""));
			if (said === "ok") return { outcome: "added", draft };
			if (said.startsWith("same:")) return { outcome: "same", id: said.slice(5) };
			if (["full", "busy", "day"].includes(said)) return { outcome: said };
			throw Object.assign(new Error("a draft that could not be kept"), { code: "used" });
		},
		async waiting() {
			const rows = Object.values((await redis.hgetall(key)) ?? {}).map(taskDraftOf).filter((d) => d !== null && d.state === "pending" && folderMember(d.member) !== null);
			if (rows.length === 0) return [];
			const at = await now();
			return rows.filter((d) => draftStands(d, at) === d).map((d) => ({ ...d, waited: at - Date.parse(d.at) }));
		},
		async claim(id, host) {
			const row = await rowOf(id);
			if (row?.draft.host === host && row.draft.state === "pending") return true;
			return (await change(id, (d, at) => (d.state === "pending" && d.host === undefined && draftStands(d, at) === d ? { ...d, host } : undefined))) !== null;
		},
		async begin(id, host) {
			return change(id, (d, at) => (d.state === "pending" && draftStands(d, at) === d ? { ...d, state: "running", startedAt: iso(at), host } : undefined));
		},
		async end(id, next) {
			const open = next.state === "drafted" ? [...TASK_DRAFT_OPEN, "lost"] : TASK_DRAFT_OPEN;
			return (await change(id, (d, at) => (open.includes(d.state) ? { ...d, ...(d.state === "pending" && { costMicros: 0 }), ...next, endedAt: iso(at) } : undefined))) !== null;
		},
		async stop(id) {
			const ended = await change(id, (d, at) => (d.state === "pending" ? { ...d, state: "stopped", endedAt: iso(at) } : undefined));
			if (ended !== null) return "stopped";
			return (await rowOf(id))?.draft.state === "running" ? "running" : null;
		},
	};
}
