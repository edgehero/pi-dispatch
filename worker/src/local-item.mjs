/**
 * The reference of a task pi-dispatch keeps itself (issue #1358, `DES-FOLDER-TASK`): a project with no forge has no issue, so its
 * task is `local:<project>#<number>`, beside `github:acme/web#12`, and a page writes it `ops-15`. A leaf: the work record, the
 * lanes, the run record and the console each read a reference by this one rule.
 *
 * A run in a folder itself is written `local:<folder's name>`, and a folder may be named `ops#15`: there the name gets a slash
 * behind it (`localFolderTarget`), so no such run is ever read as one of a task.
 */
export const LOCAL_ITEM_RE = /^local:([a-z0-9][a-z0-9-]{0,31})#([1-9][0-9]{0,9})$/;

/** `local:ops#15`, or null for a project or a number that is none. */
export function localItemOf(project, number) {
	const item = `local:${project}#${number}`;
	return LOCAL_ITEM_RE.test(item) ? item : null;
}

/** `{ project, number }` of a task pi-dispatch keeps, or null for any other reference. */
export function parseLocalItem(item) {
	const m = typeof item === "string" ? LOCAL_ITEM_RE.exec(item) : null;
	return m === null ? null : { project: m[1], number: Number(m[2]) };
}

/** The task as a page writes it, `ops-15`, or null. */
export function localShort(item) {
	const at = parseLocalItem(item);
	return at === null ? null : `${at.project}-${at.number}`;
}

/** Why a run of such a task ends at pickup, free: the task was dropped, or asked for another run, before it started. */
export const FOLDER_TASK_MOVED_REASON = "folder-task-moved-on";

/** What a run in a folder itself is on, as its record says it: the folder's name, which no task's reference is. */
export function localFolderTarget(name) {
	const target = `local:${name}`;
	return LOCAL_ITEM_RE.test(target) ? `${target}/` : target;
}

/** The job of one run of a task: one id per run, so adding it twice adds one. */
export function folderTaskJobId(item, n) {
	const at = parseLocalItem(item);
	return at === null || !Number.isSafeInteger(n) || n < 1 ? null : `folder-task-${at.project}-${at.number}-${n}`;
}

/** The task a job's id is a run of, or null: what a reader of the queue knows without the job's data. */
export function itemOfFolderJob(jobId) {
	const m = /^folder-task-(.+)-([1-9][0-9]{0,9})-([1-9][0-9]{0,5})$/.exec(String(jobId));
	return m === null ? null : localItemOf(m[1], Number(m[2]));
}

/** Which run of its task a job's id is, or null. */
export function runOfFolderJob(jobId) {
	return itemOfFolderJob(jobId) === null ? null : Number(String(jobId).slice(String(jobId).lastIndexOf("-") + 1));
}

/** The run of a task a job is, `{ item, n }`, or null: a local job that names one (folder-task-runtime.mjs). */
export function folderTaskOfJob(data) {
	const ref = data?.folderTask;
	return data?.kind === "local" && ref !== null && typeof ref === "object" && LOCAL_ITEM_RE.test(ref.item ?? "") && Number.isSafeInteger(ref.n) && ref.n > 0 ? { item: ref.item, n: ref.n } : null;
}

/** The task on a folder a question's record is about (issue #1474), as its reference: `{ kind: "local", repo: <its project>, target: { type: "task", number } }`; null for any other. */
export function localItemOfRecord(record) {
	return record?.kind === "local" && record.target?.type === "task" && typeof record.repo === "string" && Number.isSafeInteger(record.target.number) ? localItemOf(record.repo, record.target.number) : null;
}
