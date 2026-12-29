/**
 * Ask pi for the steps (issue #1743, `REQ-QUESTION-LIFECYCLE`, `INT-STEPS-DRAFTS`): an open To do whose steps name a file, an issue or another text, or
 * whose command held a secret, gets steps a person can do where they stand. What a person may ask for, how it is kept and what an answer may
 * hold. The console and the worker read this one module; the job is steps-draft-runtime.mjs.
 *
 * THE REQUEST STAYS. Only the steps that hold nothing to do are written anew: every other step, what the request says, its day and its cost
 * are as they were, and a tick stays with its step. The new steps are the record's under a generation of its own, so a page drawn before
 * ticks nothing it did not show.
 *
 * IT IS BOUGHT ONCE (draft-store.mjs): the same request at the same generation is the same ask, whoever presses. Another is bought only by a
 * person who saw the last one end (`again`).
 */
import { createHash } from "node:crypto";
import { TOKEN_NAME_RE } from "./console-tokens.mjs";
import { makeDraftStore } from "./draft-store.mjs";
import { modelIdProblem, providerIdProblem } from "./model-ref.mjs";
import { requestStepPoints } from "./request-contract.mjs";
import { memberRepo } from "./roadmap-items.mjs";
import { TASK_DRAFT_CAP_MAX_MICROS } from "./task-draft-cap.mjs";
import { isTaskDraftId } from "./task-draft-ref.mjs";

export { isTaskDraftId as isStepsDraftId, stepsDraftJobId } from "./task-draft-ref.mjs";

export const STEPS_DRAFTS_KEY = "questions:steps-drafts";
export const STEPS_DRAFT_MINUTES = 5;
/** What the job reads at most: files of the repository, and bytes of each and of the issue. */
export const STEPS_DRAFT_FILES = 3;
export const STEPS_DRAFT_FILE_BYTES = 65_536;
export const STEPS_DRAFT_ITEM_BYTES = 32_768;
/** How long an ask waits for a worker, how long one that began is waited for, and how long it is kept after it was asked for. */
export const STEPS_DRAFT_WAIT_MS = 10 * 60_000;
export const STEPS_DRAFT_RUN_MS = 15 * 60_000;
export const STEPS_DRAFT_KEEP_MS = 24 * 60 * 60_000;
/** The most asked for in one UTC day, the most that wait or run at once, and the most kept, over the whole deployment. */
export const STEPS_DRAFTS_DAY = 20;
export const STEPS_DRAFTS_IN_HAND = 4;
export const STEPS_DRAFTS_MAX = 64;

/** The states of one, each as task-draft.mjs's `TASK_DRAFT_STATES` words them. */
export const STEPS_DRAFT_STATES = Object.freeze(["pending", "running", "drafted", "failed", "stopped", "expired", "lost"]);
/**
 * Why there are none, a closed word each, which the console says in its own words: `repository` what the step names could not be read,
 * `changed` the request was answered, asked again or its steps were since, or drafts were turned off, `no-draft` it ended with none a person
 * could do; the others as task-draft.mjs's `TASK_DRAFT_WHY` words them.
 */
export const STEPS_DRAFT_WHY = Object.freeze(["cap", "bound", "budget", "model", "image", "repository", "changed", "no-draft", "stopped"]);

const QUESTION_RE = /^[a-f0-9]{64}$/;
const DIGEST_RE = /^[a-f0-9]{64}$/;
const REASON_RE = /^[a-z][a-z0-9-]{0,63}$/;
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const timeOf = (v) => typeof v === "string" && Number.isFinite(Date.parse(v));
const count = (v) => Number.isSafeInteger(v) && v >= 1;
const iso = (ms) => new Date(ms).toISOString();

/**
 * The steps pi can be asked for, by their numbers from 1: each that is still to do and only names another place, or held a secret so that
 * nobody can use it. `todo` is a To do's words as `questionTodoOf` hands them out.
 */
export function stepsWanted(todo) {
	const steps = Array.isArray(todo?.steps) ? todo.steps : [];
	return steps.flatMap((step, i) => (step.done !== true && (step.lost !== undefined || (step.where === undefined && requestStepPoints(step.text) !== null)) ? [i + 1] : []));
}

/** The repository a To do stands in, as a project names its member, or null: a folder's request has none, and neither has an automation's that names no item. */
export function stepsDraftMember(todo) {
	const { forge, repo } = todo?.stands ?? {};
	const member = typeof forge === "string" && typeof repo === "string" ? `${forge}:${repo}` : null;
	return member !== null && memberRepo(member) !== null ? member : null;
}

/** What makes two presses the same ask. */
export const stepsDraftDigest = ({ question, generation }) => createHash("sha256").update(JSON.stringify([question, generation])).digest("hex");

/** A stored one REBUILT from its closed fields, or null for one this release does not read, which nothing acts on. */
export function storedStepsDraft(text) {
	let a;
	try { a = JSON.parse(text); } catch { return null; }
	if (!isObject(a) || a.v !== 1 || !isTaskDraftId(a.id) || !STEPS_DRAFT_STATES.includes(a.state) || !timeOf(a.at)) return null;
	if (!QUESTION_RE.test(a.question ?? "") || !count(a.generation) || !TOKEN_NAME_RE.test(a.by ?? "") || !DIGEST_RE.test(a.same ?? "") || memberRepo(a.member) === null) return null;
	if (modelIdProblem(a.model) || providerIdProblem(a.provider)) return null;
	if (!Number.isSafeInteger(a.capMicros) || a.capMicros <= 0 || a.capMicros > TASK_DRAFT_CAP_MAX_MICROS) return null;
	if (a.state === "running" && !timeOf(a.startedAt)) return null;
	return {
		v: 1, id: a.id, at: a.at, by: a.by, state: a.state, same: a.same, question: a.question, generation: a.generation, member: a.member, provider: a.provider, model: a.model, capMicros: a.capMicros,
		...(typeof a.host === "string" && a.host.length <= 64 && { host: a.host }),
		...Object.fromEntries(["startedAt", "endedAt"].filter((k) => timeOf(a[k])).map((k) => [k, a[k]])),
		...(STEPS_DRAFT_WHY.includes(a.why) && { why: a.why }),
		...(typeof a.reason === "string" && REASON_RE.test(a.reason) && { reason: a.reason }),
		...(Number.isSafeInteger(a.costMicros) && a.costMicros >= 0 && { costMicros: a.costMicros }),
	};
}

/** Where one stands at `at`, whatever its stored state says; null for one past its keep. */
export function stepsDraftStands(d, at) {
	if (at - Date.parse(d.at) > STEPS_DRAFT_KEEP_MS) return null;
	if (d.state === "pending" && at - Date.parse(d.at) > STEPS_DRAFT_WAIT_MS) return { ...d, state: "expired", endedAt: iso(at) };
	if (d.state === "running" && at - Date.parse(d.startedAt) > STEPS_DRAFT_RUN_MS) return { ...d, state: "lost", endedAt: iso(at) };
	return d;
}

/** The asks over one Valkey client (draft-store.mjs, whose steps these are). */
export function makeStepsDrafts({ redis, now, newId, key = STEPS_DRAFTS_KEY }) {
	return makeDraftStore({
		redis, ...(now && { now }), ...(newId && { newId }), key, isId: isTaskDraftId, recordOf: storedStepsDraft, digestOf: stepsDraftDigest, standsAt: stepsDraftStands,
		limits: { keepMs: STEPS_DRAFT_KEEP_MS, max: STEPS_DRAFTS_MAX, sameMs: STEPS_DRAFT_KEEP_MS, day: STEPS_DRAFTS_DAY, inHand: STEPS_DRAFTS_IN_HAND },
	});
}
