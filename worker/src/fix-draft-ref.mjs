/**
 * How a drafted fix is named (issue #1314), by its id in the store and by its one job's. A LEAF, as task-draft-ref.mjs
 * is, so what only names one takes in none of the rest.
 */
import { isTaskDraft } from "./task-draft-ref.mjs";

export const FIX_DRAFT_KIND = "fix-draft";
const ID_RE = /^[a-f0-9]{16}$/;
export const isFixDraftId = (id) => typeof id === "string" && ID_RE.test(id);
/** The id of a draft's one job. */
export const fixDraftJobId = (id) => `fix-draft-${id}`;
export const isFixDraftJobId = (jobId) => typeof jobId === "string" && jobId.startsWith("fix-draft-") && isFixDraftId(jobId.slice(10));
/** Whether queue data is a drafted fix, its reference or the local job it resolved to (a deferral may persist either). */
export const isFixDraft = (data) => data?.kind === FIX_DRAFT_KIND || (data?.kind === "local" && data?.purpose === FIX_DRAFT_KIND);
/** Whether queue data is either draft a person asks for: a fix, or a task (issue #1358). Both are bought once, off a record of their own. */
export const isDraftJob = (data) => isTaskDraft(data) || isFixDraft(data);
