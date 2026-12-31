/**
 * What a task a person made in the console (issue #1358, new-task.mjs) leaves on its job and on its item, read by the queue's
 * builder, the pickup's checks, the run record and the follow-ups. A LEAF apart from the ask, so the receiver, which builds
 * jobs through the same queue, takes in none of the rest.
 */
import { TOKEN_NAME_RE } from "./console-tokens.mjs";
import { SKILL_NAME_RE } from "./flow-gate.mjs";
import { isProjectId } from "./project-id.mjs";

/** `startedBy` of a job New task queued. */
export const NEW_TASK_STARTED_BY = "new-task";
/** The delivery id a task's job is queued under: the console's, which no forge sends, and one for each ask. */
export const newTaskDeliveryId = (id) => `console-task-${id}`;
/** How each forge's receiver names a comment on a job (`trigger`), for a job the console or a worker makes that is one: the event, its action, and whether it says who wrote it (GitHub alone). */
export const COMMENT_DELIVERY = Object.freeze({
	github: { event: "issue_comment", action: "created", association: true },
	forgejo: { event: "issue_comment", action: "created", association: false },
	gitlab: { event: "note", action: "create", association: false },
	azure: { event: "workitem.commented", action: "commented", association: false },
});
const DELIVERY_RE = /^console-task-[a-f0-9]{16}$/;
/** Why a job that pi-dispatch's own label asked for ends: its task has its run already (`ownLabelStart`). */
export const OWN_LABEL_REASON = "task-already-started";
/** Why a task's own job ends: its item does not say this run was started for it (`taskStartStands`). */
export const TASK_NOT_STARTED_REASON = "task-not-started";
export const JOB_ID_RE = /^[A-Za-z0-9._:@-]{1,200}$/;
export const isFlowName = (v) => typeof v === "string" && SKILL_NAME_RE.test(v);
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** What a person may choose for one task, as a job and its record name it. */
export const NEW_TASK_OPTIONS = Object.freeze(["flow", "model", "maxTurns", "image"]);

/**
 * `newTask` of a job's data, rebuilt, or null: the project, the console token that confirmed it, the names of what the person
 * chose for this one task (`options`, absent for none), and, where that is another skill, the automation's own (`flow`), by
 * which the trigger is found again (`laneFlowOf`). `pictures` (issue #1697) is how many came with the task, so its run says it where they are gone,
 * and a worker that would not bring them leaves the job alone (`JOB_DATA_VALUE_VERSIONS`).
 */
export function newTaskOfJob(v) {
	if (!isObject(v) || Object.keys(v).some((k) => !["project", "by", "options", "flow", "pictures"].includes(k)) || !isProjectId(v.project) || !TOKEN_NAME_RE.test(v.by ?? "")) return null;
	if (v.options !== undefined && (!Array.isArray(v.options) || v.options.length === 0 || new Set(v.options).size !== v.options.length || !v.options.every((o) => NEW_TASK_OPTIONS.includes(o)))) return null;
	if ((v.flow !== undefined) !== (v.options?.includes("flow") === true) || (v.flow !== undefined && !isFlowName(v.flow))) return null;
	if (v.pictures !== undefined && !(Number.isSafeInteger(v.pictures) && v.pictures >= 1 && v.pictures <= 4)) return null;
	return { project: v.project, by: v.by, ...(v.pictures !== undefined && { pictures: v.pictures }), ...(v.options !== undefined && { options: NEW_TASK_OPTIONS.filter((o) => v.options.includes(o)) }), ...(v.flow !== undefined && { flow: v.flow }) };
}

/**
 * Whether a person gave this run an option of its own. Any value there is one: what a mark that does not read back means is
 * never that the run is the one the triggers file describes.
 */
export const hasOwnOptions = (data) => data?.newTask?.options !== undefined;

/**
 * The flow of the trigger that queued `job`: the job's own, but for a task a person made in the console with another skill for
 * that one task, which carries its automation's beside it (`newTask.flow`). The queue's builder alone writes that, beside
 * `startedBy`, so no event and no job of any other start names a trigger it did not come from.
 */
export const laneFlowOf = (job) => (job?.startedBy === NEW_TASK_STARTED_BY && typeof job.newTask?.flow === "string" ? job.newTask.flow : job?.flow);

/**
 * An item's note that the console opened it for a signed-in operator, on its work record (`INT-WORK-RECORD` `openedFor`),
 * rebuilt, or null: who confirmed it, when, the forge account that opened it, and, where its run was started, the labels of
 * its automation, that run's job, and which of its options the person chose. Written by the worker that opened the issue, from the forge's own answer, and by nothing else: no
 * job, no look and no forge event writes one, so an issue pi-dispatch's account opened any other way has none.
 */
export function openedForOf(record) {
	const v = record?.openedFor;
	if (!isObject(v) || !TOKEN_NAME_RE.test(v.by ?? "") || !Number.isSafeInteger(v.at)) return null;
	return { by: v.by, at: v.at, actor: typeof v.actor === "string" && v.actor !== "" ? v.actor : null, labels: Array.isArray(v.labels) ? v.labels.filter((l) => typeof l === "string") : [], jobId: typeof v.jobId === "string" && JOB_ID_RE.test(v.jobId) ? v.jobId : null, options: Array.isArray(v.options) ? NEW_TASK_OPTIONS.filter((o) => v.options.includes(o)) : [] };
}

/**
 * Whether the run New task started on this item had an option of the person's own, by the item's record: its pull request is
 * a person's to merge from then on, also after a later run on it, which works on the same branch and may push nothing.
 */
export function ownOptionsOf(record) {
	const opened = openedForOf(record);
	return opened !== null && opened.jobId !== null && opened.options.length > 0;
}

/** Whether a job is the run New task queued for an ask, and no continuation of it, which has a delivery of its own. */
export const isTaskStart = (data) => data?.startedBy === NEW_TASK_STARTED_BY && DELIVERY_RE.test(data.trigger?.deliveryId ?? "");
/** Whether the item's record says that a task's run was given up: an issue opened for a task to start, with no run named. */
export const taskGivenUp = (record) => openedForOf(record)?.jobId === null;
/** Whether the item's record says that the task's run stands: its job was seen in line, or picked up, and nobody gives it up after. */
export const taskBegun = (record) => record?.openedFor?.begun === true;

/**
 * Whether a task's own job may start, by its item's record. The worker that queues it writes the job's id there first, and one
 * that gives the task up takes it off before it says that nothing started, so a job whose add landed after that (a queue
 * that answered nothing for ten minutes) ends here instead of being a second run beside the one a person started by then.
 * Judged by the delivery, so a recovery and a retry of that run are that run; a continuation has a delivery of its own. A
 * job's id is its forge's prefix and its delivery (job-id.mjs), and the delivery ends with the ask's own 16 random letters.
 */
export function taskStartStands(data, record) {
	if (!isTaskStart(data)) return true;
	return openedForOf(record)?.jobId?.endsWith(`-${data.trigger.deliveryId}`) === true;
}

/**
 * Whether a label job is pi-dispatch's own label on a task that already has its job: the item was opened by New task and
 * started, this is a label of its automation, and the account that put it on is the one that opened it. Another label of ours
 * (an automation that chains to the next) starts its run as ever. It is the receiver's self rule
 * (`CONST-TRIGGER-AUTHOR-GATE`) asked once more where the receiver signs in as another account than the worker, so that one
 * press starts one run however late the event comes. A person's label is another account's, and starts a run as ever.
 */
export function ownLabelStart(data, record) {
	if (data?.startedBy !== undefined || data?.trigger?.matched?.type !== "label" || data.target?.type !== "issue") return false;
	const opened = openedForOf(record);
	const sender = data.trigger.sender?.id;
	const { label } = data.trigger.matched;
	return opened !== null && opened.jobId !== null && opened.labels.includes(label) && opened.actor !== null && sender !== undefined && sender !== null && String(sender).toLowerCase() === opened.actor.toLowerCase();
}
