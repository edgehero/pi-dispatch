/**
 * pi's draft of a goal's tasks (issue #1707, `REQ-NEW-TASK` "A goal", `INT-PLAN-DRAFTS`): what a person may ask for, how it is kept and what a draft may hold. The console and the worker
 * read this one module; the job is plan-draft-runtime.mjs.
 *
 * IT MAKES NOTHING. A draft fills the form of a goal, which a person changes, looks at and confirms, and their confirm (`plan-create`) is the same as of tasks written by hand. It is bought
 * once for the same words on the same project (draft-store.mjs), and goes after a day.
 *
 * WHAT A MODEL WROTE IS HELD TO WHAT A PERSON MAY WRITE (`proposedTasksOf`): the same judge as a confirm (`goalOf`), so nothing stands in the form that its Confirm would refuse. A repository it
 * was not shown is none of the project's, and a task needs only what stands before it.
 */
import { createHash } from "node:crypto";
import { TOKEN_NAME_RE } from "./console-tokens.mjs";
import { makeDraftStore } from "./draft-store.mjs";
import { withCodeClosed } from "./finish-line.mjs";
import { PLAN_TASKS_MAX, goalOf, goalWordsOf } from "./goal-plan.mjs";
import { modelIdProblem, providerIdProblem } from "./model-ref.mjs";
import { isProjectId } from "./project-id.mjs";
import { memberRepo } from "./roadmap-items.mjs";
import { TASK_DRAFT_CAP_MAX_MICROS } from "./task-draft-cap.mjs";
import { isTaskDraftId } from "./task-draft-ref.mjs";
import { withoutHidden } from "./unseen.mjs";

export { isTaskDraftId as isPlanDraftId, planDraftJobId } from "./task-draft-ref.mjs";

export const PLAN_DRAFTS_KEY = "projects:plan-drafts";
/** The most repositories one draft reads, in the project's own order, and the most days a task of it is said to take. */
export const PLAN_DRAFT_REPOS = 5;
export const PLAN_DRAFT_DAYS_MAX = 60;
export const PLAN_DRAFT_MINUTES = 5;
/** How long an ask waits for a worker, how long one that began is waited for, and how long it is kept after it was asked for. */
export const PLAN_DRAFT_WAIT_MS = 10 * 60_000;
export const PLAN_DRAFT_RUN_MS = 15 * 60_000;
export const PLAN_DRAFT_KEEP_MS = 24 * 60 * 60_000;
/** The most asked for in one UTC day, the most that wait or run at once, and the most kept, over the whole deployment. */
export const PLAN_DRAFTS_DAY = 20;
export const PLAN_DRAFTS_IN_HAND = 4;
export const PLAN_DRAFTS_MAX = 64;

/** The states of one, each as task-draft.mjs's `TASK_DRAFT_STATES` words them. */
export const PLAN_DRAFT_STATES = Object.freeze(["pending", "running", "drafted", "failed", "stopped", "expired", "lost"]);
/**
 * Why there is none, a closed word each, which the console says in its own words: `repository` none of the project's could be read, `changed` the project's repositories are others since the
 * confirm, or drafts were turned off, `no-draft` it ended with none a person could confirm; the others as task-draft.mjs's `TASK_DRAFT_WHY` words them.
 */
export const PLAN_DRAFT_WHY = Object.freeze(["cap", "bound", "budget", "model", "image", "repository", "changed", "no-draft", "stopped"]);

const DIGEST_RE = /^[a-f0-9]{64}$/;
const REASON_RE = /^[a-z][a-z0-9-]{0,63}$/;
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const only = (v, keys) => isObject(v) && Object.keys(v).sort().join() === keys;
const timeOf = (v) => typeof v === "string" && Number.isFinite(Date.parse(v));
const iso = (ms) => new Date(ms).toISOString();
const isDays = (v) => Number.isSafeInteger(v) && v >= 1 && v <= PLAN_DRAFT_DAYS_MAX;

/** The repositories a draft for `project` reads: those of its members that are on a forge, the first few. A goal opens issues, so a folder takes none of its tasks. */
export const planDraftMembers = (project) => (project?.members ?? []).filter((m) => typeof m === "string" && memberRepo(m) !== null).slice(0, PLAN_DRAFT_REPOS);
/** What is asked: `{ project, members, goal, day? }`. `by` is who asks in every draft that is kept, so the goal's own day is `day`. */
export const planDraftAsk = (project, { goal, by = null }) => ({ project: project.id, members: planDraftMembers(project), goal, ...(by !== null && { day: by }) });
/** What makes two presses the same ask. */
export const planDraftDigest = ({ project, members, goal, day = null }) => createHash("sha256").update(JSON.stringify([project, [...members].sort(), goal, day])).digest("hex");

/** A task's text as the form has it: what is different, then each thing that is then true. */
const textOf = (say, done) => [done.length === 0 ? say : withCodeClosed(say), ...(done.length === 0 ? [] : [`\nDone when\n${done.map((line) => `- ${line}`).join("\n")}`])].join("\n");

/**
 * What a runner handed back, `{ version: 1, tasks: [{ title, repo, needs, days, text, done }] }`, as tasks the form can take, `[{ title, member, needs, text, days? }]`, or null for one that does not
 * read or that a confirm would refuse. `repositories` is what the model was given of each: `{ key, member }`; a task that names none of several is of the first, which a person sees and changes.
 */
export function proposedTasksOf(value, { repositories, goal, by = null }) {
	if (!only(value, "tasks,version") || value.version !== 1 || !Array.isArray(value.tasks) || value.tasks.length === 0 || value.tasks.length > PLAN_TASKS_MAX) return null;
	const seen = (text) => withoutHidden(text.replace(/[\p{Zl}\p{Zp}\u2800]/gu, " ")).trim();
	const tasks = [];
	for (const raw of value.tasks) {
		if (!only(raw, "days,done,needs,repo,text,title") || ![raw.title, raw.text].every((v) => typeof v === "string") || !Array.isArray(raw.done) || !raw.done.every((v) => typeof v === "string")) return null;
		if ((raw.repo !== null && typeof raw.repo !== "string") || (raw.days !== null && !isDays(raw.days)) || !Array.isArray(raw.needs)) return null;
		const on = raw.repo === null ? repositories[0] : repositories.find((r) => r.key === raw.repo);
		if (on === undefined) return null;
		tasks.push({ title: seen(raw.title), member: on.member, needs: raw.needs, text: textOf(seen(raw.text), raw.done.map(seen).filter((line) => line !== "")), days: raw.days });
	}
	const held = goalOf({ goal, by, tasks }, { members: repositories.map((r) => r.member) });
	return held.refusal ? null : held.tasks.map(({ n, ...t }) => ({ ...t, ...(tasks[n - 1].days !== null && { days: tasks[n - 1].days }) }));
}

/** The kept tasks of a draft rebuilt from their fields, or null. */
function keptTasks(raw, { goal, by, members }) {
	if (!Array.isArray(raw) || raw.length === 0 || raw.length > PLAN_TASKS_MAX || !raw.every((t) => isObject(t) && (t.days === undefined || isDays(t.days)))) return null;
	const held = goalOf({ goal, by, tasks: raw }, { members });
	return held.refusal ? null : held.tasks.map(({ n, ...t }) => ({ ...t, ...(raw[n - 1].days !== undefined && { days: raw[n - 1].days }) }));
}

/** A stored one REBUILT from its closed fields, or null for one this release does not read, which nothing acts on. `read` are the repositories it was made from. */
export function storedPlanDraft(text) {
	let a;
	try { a = JSON.parse(text); } catch { return null; }
	if (!isObject(a) || a.v !== 1 || !isTaskDraftId(a.id) || !PLAN_DRAFT_STATES.includes(a.state) || !timeOf(a.at)) return null;
	if (!isProjectId(a.project) || !TOKEN_NAME_RE.test(a.by ?? "") || !DIGEST_RE.test(a.same ?? "")) return null;
	const members = (list) => Array.isArray(list) && list.length > 0 && list.length <= PLAN_DRAFT_REPOS && list.every((m) => memberRepo(m) !== null);
	const words = goalWordsOf({ goal: a.goal, by: a.day ?? null });
	if (!members(a.members) || words.refusal || words.goal !== a.goal || words.by !== (a.day ?? null)) return null;
	if (modelIdProblem(a.model) || providerIdProblem(a.provider)) return null;
	if (!Number.isSafeInteger(a.capMicros) || a.capMicros <= 0 || a.capMicros > TASK_DRAFT_CAP_MAX_MICROS) return null;
	if (a.state === "running" && !timeOf(a.startedAt)) return null;
	let draft = {};
	if (a.state === "drafted") {
		const tasks = keptTasks(a.tasks, { goal: words.goal, by: words.by, members: a.members });
		if (tasks === null || !members(a.read)) return null;
		draft = { tasks, read: [...a.read] };
	}
	return {
		v: 1, id: a.id, at: a.at, by: a.by, state: a.state, same: a.same, project: a.project, members: [...a.members], goal: a.goal, ...(words.by !== null && { day: words.by }), provider: a.provider, model: a.model, capMicros: a.capMicros, ...draft,
		...(typeof a.host === "string" && a.host.length <= 64 && { host: a.host }),
		...Object.fromEntries(["startedAt", "endedAt"].filter((k) => timeOf(a[k])).map((k) => [k, a[k]])),
		...(PLAN_DRAFT_WHY.includes(a.why) && { why: a.why }),
		...(typeof a.reason === "string" && REASON_RE.test(a.reason) && { reason: a.reason }),
		...(Number.isSafeInteger(a.costMicros) && a.costMicros >= 0 && { costMicros: a.costMicros }),
	};
}

/** Where one stands at `at`, whatever its stored state says; null for one past its keep. */
export function planDraftStands(d, at) {
	if (at - Date.parse(d.at) > PLAN_DRAFT_KEEP_MS) return null;
	if (d.state === "pending" && at - Date.parse(d.at) > PLAN_DRAFT_WAIT_MS) return { ...d, state: "expired", endedAt: iso(at) };
	if (d.state === "running" && at - Date.parse(d.startedAt) > PLAN_DRAFT_RUN_MS) return { ...d, state: "lost", endedAt: iso(at) };
	return d;
}

/** The drafts over one Valkey client (draft-store.mjs, whose steps these are). */
export function makePlanDrafts({ redis, now, newId, key = PLAN_DRAFTS_KEY }) {
	return makeDraftStore({
		redis, ...(now && { now }), ...(newId && { newId }), key, isId: isTaskDraftId, recordOf: storedPlanDraft, digestOf: planDraftDigest, standsAt: planDraftStands,
		limits: { keepMs: PLAN_DRAFT_KEEP_MS, max: PLAN_DRAFTS_MAX, sameMs: PLAN_DRAFT_KEEP_MS, day: PLAN_DRAFTS_DAY, inHand: PLAN_DRAFTS_IN_HAND },
	});
}
