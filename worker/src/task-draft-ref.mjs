/**
 * How a draft of a task is named (issue #1358 part 2), by its id in the store and by its one job's. A LEAF that imports nothing,
 * apart from the draft (task-draft.mjs), so what only names one, the queue's builder, the run record and the receiver with them,
 * takes in none of the rest.
 */
export const TASK_DRAFT_KIND = "task-draft";
const ID_RE = /^[a-f0-9]{16}$/;
export const isTaskDraftId = (id) => typeof id === "string" && ID_RE.test(id);
/** The id of a draft's one job. */
export const taskDraftJobId = (id) => `task-draft-${id}`;
/** Whether queue data is a draft of a task, its reference or the local job it resolved to (a deferral may persist either). */
export const isTaskDraft = (data) => data?.kind === TASK_DRAFT_KIND || (data?.kind === "local" && data?.purpose === TASK_DRAFT_KIND);
/** The id of the one job of a proposal of a project's parts (issue #1668), which is a draft of a task about another subject (parts-draft-runtime.mjs). */
export const partsDraftJobId = (id) => `parts-draft-${id}`;
export const isPartsDraftJobId = (jobId) => typeof jobId === "string" && jobId.startsWith("parts-draft-") && isTaskDraftId(jobId.slice(12));
/** Whether a draft's queue data asks for parts. */
export const isPartsDraft = (data) => isTaskDraft(data) && data.taskDraft?.parts === true;
/** The same of pi's look at the goals (issue #1674, goals-draft-runtime.mjs), which is a draft of a task about the goals. */
export const goalsDraftJobId = (id) => `goals-draft-${id}`;
export const isGoalsDraft = (data) => isTaskDraft(data) && data.taskDraft?.goals === true;
/** And of the tasks pi drafts for a goal (issue #1707, plan-draft-runtime.mjs), which is a draft of several tasks at once. */
export const planDraftJobId = (id) => `plan-draft-${id}`;
export const isPlanDraft = (data) => isTaskDraft(data) && data.taskDraft?.plan === true;
/** And of a To do's steps, written anew (issue #1743, steps-draft-runtime.mjs), which is a draft about a request that waits for a person. */
export const stepsDraftJobId = (id) => `steps-draft-${id}`;
export const isStepsDraft = (data) => isTaskDraft(data) && data.taskDraft?.steps === true;
/**
 * What a draft's resolved job is about, a drafted fix (issue #1314) as a draft of a task, as a job on it names its own: `{ kind, repo }` of a repository, `{ kind: "local", folder }` of a folder, or
 * null for any other job. The draft runs in no folder and on no item, so this is what its pause windows and the limits of its repository or
 * folder and of its project are judged by.
 */
export function draftRepository(data) {
	const input = isTaskDraft(data) ? data.taskDraft?.input : data?.purpose === "fix-draft" ? data.fixDraft?.input : null;
	if (typeof input?.folder === "string") return { kind: "local", folder: input.folder };
	const member = input?.member;
	const at = typeof member === "string" ? member.indexOf(":") : -1;
	return at > 0 ? { kind: member.slice(0, at), repo: member.slice(at + 1) } : null;
}
