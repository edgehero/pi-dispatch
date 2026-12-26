/**
 * A drafted fix (issue #1314, `DES-FIX-DRAFT`, `INT-FIX-DRAFTS`): one sentence a model writes for an automation's instructions, from
 * the questions its runs keep asking. What may be asked for, how it is kept and what a draft may hold. The console and the worker
 * read this one module; the job is fix-draft-runtime.mjs.
 *
 * IT APPLIES NOTHING. A draft fills the Add to instructions field a person reads and edits, and only their Confirm of the exact
 * bytes writes `run.instructions` (`CONST-ISSUE-TEXT-IS-DATA`, its #60 clause). No tool of a model's reaches a draft or that field.
 *
 * IT IS BOUGHT ONCE (draft-store.mjs). The same group on the same trigger, as that trigger is now, is the same draft, whoever
 * presses. Another is bought only by a person who saw the last one end (`again`).
 *
 * IT NEVER SEES WHAT IT IS MEASURED BY. What the job reads is `input` in fix-draft-runtime.mjs: no count, no rate, no other fix.
 */
import { createHash } from "node:crypto";
import { TOKEN_NAME_RE } from "./console-tokens.mjs";
import { makeDraftStore } from "./draft-store.mjs";
import { isFixDraftId } from "./fix-draft-ref.mjs";
import { FIX_DRAFT_CAP_MAX_MICROS, FIX_DRAFT_MODEL_RE, GROUP_ID_RE, QUESTION_RUN_RE, QUESTION_SCOPE_RE } from "./question-groups.mjs";
import { isProjectId } from "./project-id.mjs";
import { memberRepo } from "./roadmap-items.mjs";
import { INSTRUCTIONS_MAX } from "./instructions-max.mjs";
import { withoutHidden } from "./unseen.mjs";

export { FIX_DRAFT_KIND, fixDraftJobId, isFixDraft, isFixDraftId, isFixDraftJobId } from "./fix-draft-ref.mjs";

export const FIX_DRAFTS_KEY = "zero-touch:drafts";
/** The most excerpts one draft reads, the newest first. */
export const FIX_DRAFT_EXCERPTS = 8;
/** What a draft may hold beside its sentence: why it helps, in characters. */
export const FIX_DRAFT_WHY_CHARS = 280;
/** With less room than this left under the instructions' cap no sentence is asked for: there is none worth its price. */
export const FIX_DRAFT_ROOM_MIN = 40;
export const FIX_DRAFT_MINUTES = 5;
/** How long a draft waits for a worker, how long one that began is waited for, and how long it is kept after it was asked for. */
export const FIX_DRAFT_WAIT_MS = 60 * 60_000;
export const FIX_DRAFT_RUN_MS = 15 * 60_000;
export const FIX_DRAFT_KEEP_MS = 7 * 24 * 60 * 60_000;
/** The most asked for in one UTC day, the most that wait or run at once, and the most kept, over the whole deployment. */
export const FIX_DRAFTS_DAY = 20;
export const FIX_DRAFTS_IN_HAND = 4;
export const FIX_DRAFTS_MAX = 64;

/** The states of a draft, each as task-draft.mjs's `TASK_DRAFT_STATES` words them. */
export const FIX_DRAFT_STATES = Object.freeze(["pending", "running", "drafted", "failed", "stopped", "expired", "lost"]);
/**
 * Why a draft failed, a closed word each, which the console says in its own words:
 *   cap       its cap had no room for it
 *   bound     a call was billed more than the most it could cost, so it stopped there
 *   budget    one of the deployment's limits had no room, so nothing was bought
 *   model     the model may not be used, or could not be reached as itself
 *   image     the job image is older than drafted fixes are, so nothing was bought
 *   changed   the trigger is not what it was at the confirm, so nothing was bought
 *   off       drafting was turned off, for the deployment or for the project, so nothing was bought
 *   gone      none of the group's questions is kept any more, so nothing was bought
 *   no-draft  it ended with no draft, or with one that is empty, too long, or does not read as one
 *   stopped   the run was stopped, or failed
 */
export const FIX_DRAFT_WHY = Object.freeze(["cap", "bound", "budget", "model", "image", "changed", "off", "gone", "no-draft", "stopped"]);

const DIGEST_RE = /^[a-f0-9]{64}$/;
const REASON_RE = /^[a-z][a-z0-9-]{0,63}$/;
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const timeOf = (v) => typeof v === "string" && Number.isFinite(Date.parse(v));
const iso = (ms) => new Date(ms).toISOString();
const sha256 = (text) => createHash("sha256").update(text).digest("hex");

/** A trigger as the console's plans know it: the digest of its entry in the triggers file, as it is written there. */
export const triggerDigestOf = (entry) => sha256(JSON.stringify(entry));
/** How many characters a sentence may have beside the instructions a trigger has now, on a line of its own. */
export const roomLeft = (instructions) => INSTRUCTIONS_MAX - (instructions ? instructions.length + 1 : 0);
/** What makes two presses the same draft: the group, and the trigger as it is. */
export const fixDraftDigest = ({ groupId, index, triggerDigest }) => sha256(JSON.stringify([groupId, index, triggerDigest]));

/** One line of text without what nobody sees, or null: a control character, a direction mark or nothing at all is no line. */
function lineOf(value, max) {
	if (typeof value !== "string") return null;
	const text = withoutHidden(value.replace(/[\p{Zl}\p{Zp}\u2800]/gu, " ")).trim();
	return text === "" || text.length > max || /[\p{Cc}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u.test(text) ? null : text;
}

/**
 * A draft a runner handed back, read strictly: `{ sentence, because, runs }` or null. `room` the most characters its sentence may
 * have and `keys` the excerpts it was given, by key. One thing out of place is no draft: nothing is cut to fit, since a sentence cut
 * in the middle says something else.
 */
export function fixDraftOf(value, { room, keys }) {
	if (!isObject(value) || Object.keys(value).sort().join() !== "runs,sentence,version,why" || value.version !== 1) return null;
	const sentence = lineOf(value.sentence, room);
	const because = lineOf(value.why, FIX_DRAFT_WHY_CHARS);
	if (sentence === null || because === null || !Array.isArray(value.runs) || value.runs.length === 0) return null;
	if (new Set(value.runs).size !== value.runs.length || !value.runs.every((key) => keys.includes(key))) return null;
	return { sentence, because, runs: [...value.runs] };
}

/**
 * A stored draft REBUILT from its closed fields, or null for one this release does not read, which nothing acts on. `runs` the
 * excerpts it was asked to read, `addresses` those its sentence is about.
 */
export function storedFixDraft(text) {
	let a;
	try { a = JSON.parse(text); } catch { return null; }
	if (!isObject(a) || a.v !== 1 || !isFixDraftId(a.id) || !FIX_DRAFT_STATES.includes(a.state) || !timeOf(a.at)) return null;
	if (!GROUP_ID_RE.test(a.groupId ?? "") || !QUESTION_SCOPE_RE.test(a.scopeId ?? "") || !TOKEN_NAME_RE.test(a.by ?? "") || !DIGEST_RE.test(a.same ?? "") || !DIGEST_RE.test(a.triggerDigest ?? "")) return null;
	if (!Number.isSafeInteger(a.index) || a.index < 0 || (a.project !== null && !isProjectId(a.project)) || memberRepo(a.member) === null) return null;
	const runs = (list, least) => Array.isArray(list) && list.length >= least && list.length <= FIX_DRAFT_EXCERPTS && list.every((run) => QUESTION_RUN_RE.test(run)) && new Set(list).size === list.length;
	if (!runs(a.runs, 1) || !FIX_DRAFT_MODEL_RE.test(a.model ?? "")) return null;
	if (!Number.isSafeInteger(a.capMicros) || a.capMicros <= 0 || a.capMicros > FIX_DRAFT_CAP_MAX_MICROS) return null;
	if (a.state === "running" && !timeOf(a.startedAt)) return null;
	let draft = {};
	if (a.state === "drafted") {
		const [sentence, because] = [lineOf(a.sentence, INSTRUCTIONS_MAX), lineOf(a.because, FIX_DRAFT_WHY_CHARS)];
		if (sentence === null || because === null || !runs(a.addresses, 1) || !a.addresses.every((run) => a.runs.includes(run))) return null;
		draft = { sentence, because, addresses: [...a.addresses], skill: a.skill === true };
	}
	return {
		v: 1, id: a.id, at: a.at, by: a.by, state: a.state, same: a.same, groupId: a.groupId, scopeId: a.scopeId, project: a.project, member: a.member,
		index: a.index, triggerDigest: a.triggerDigest, runs: [...a.runs], model: a.model, capMicros: a.capMicros, ...draft,
		...(typeof a.host === "string" && a.host.length <= 64 && { host: a.host }),
		...Object.fromEntries(["startedAt", "endedAt"].filter((k) => timeOf(a[k])).map((k) => [k, a[k]])),
		...(FIX_DRAFT_WHY.includes(a.why) && { why: a.why }),
		...(typeof a.reason === "string" && REASON_RE.test(a.reason) && { reason: a.reason }),
		...(Number.isSafeInteger(a.costMicros) && a.costMicros >= 0 && { costMicros: a.costMicros }),
	};
}

/** Where a draft stands at `at`, whatever its stored state says; null for one past its keep. */
export function fixDraftStands(d, at) {
	if (at - Date.parse(d.at) > FIX_DRAFT_KEEP_MS) return null;
	if (d.state === "pending" && at - Date.parse(d.at) > FIX_DRAFT_WAIT_MS) return { ...d, state: "expired", endedAt: iso(at) };
	if (d.state === "running" && at - Date.parse(d.startedAt) > FIX_DRAFT_RUN_MS) return { ...d, state: "lost", endedAt: iso(at) };
	return d;
}

/**
 * Whether a drafted sentence can go into the field now, judged against the trigger as it is: null, or why not. `changed`: the
 * trigger is another than the one it was drafted for. `room`: its instructions have no room for it.
 */
export function fixDraftUnusable(draft, entry) {
	if (draft?.state !== "drafted") return null;
	if (!isObject(entry) || triggerDigestOf(entry) !== draft.triggerDigest) return "changed";
	return draft.sentence.length > roomLeft(entry.run?.instructions) ? "room" : null;
}

/** The drafted fixes over one Valkey client (draft-store.mjs, whose steps these are). */
export function makeFixDrafts({ redis, now, newId, key = FIX_DRAFTS_KEY }) {
	return makeDraftStore({
		redis, ...(now && { now }), ...(newId && { newId }), key, isId: isFixDraftId, recordOf: storedFixDraft, digestOf: fixDraftDigest, standsAt: fixDraftStands,
		limits: { keepMs: FIX_DRAFT_KEEP_MS, max: FIX_DRAFTS_MAX, sameMs: FIX_DRAFT_KEEP_MS, day: FIX_DRAFTS_DAY, inHand: FIX_DRAFTS_IN_HAND },
	});
}
