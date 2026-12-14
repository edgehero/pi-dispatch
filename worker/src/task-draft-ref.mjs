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
/**
 * The repository a draft's resolved job reads, `{ kind, repo }` as a job on it names its own, or null for any other job. The draft has
 * no folder and no item, so this is what its pause windows and the limits of its repository and its project are judged by.
 */
export function draftRepository(data) {
	const member = isTaskDraft(data) ? data.taskDraft?.input?.member : null;
	const at = typeof member === "string" ? member.indexOf(":") : -1;
	return at > 0 ? { kind: member.slice(0, at), repo: member.slice(at + 1) } : null;
}
