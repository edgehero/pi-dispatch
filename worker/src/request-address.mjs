/**
 * Where the console shows one request or one task, as a path (issue #1724, `INT-ON-NEEDS-PERSON-HOOK-CONTRACT`): an argument of the
 * operator's script. A leaf the worker says it by and the console is tested against, so a message never leads to a list.
 *
 * A path holds ids alone: a task's reference, a fault's id, or twelve digits of a digest over a request's own id (`requestKeyOf`), which the
 * list of what waits opens by. Never a title, a question or an answer.
 */
import { createHash } from "node:crypto";
import { WORK_ITEM_RE } from "./work-record.mjs";

export const REQUEST_ANCHOR = "need";
export const TASK_ASK_ANCHOR = "p-wkc-ask";
/** When it is done, on a task's page: what a message that it takes longer than usual is about. */
export const TASK_WHEN_ANCHOR = "p-wkc-done";
/** The list of what waits, where no single request can be named. */
export const REQUESTS_PATH = "/parked";

/** The key one request is opened by, whatever the list calls its kind. */
export const requestKeyOf = (id) => createHash("sha256").update(`request\n${id}`).digest("hex").slice(0, 12);
export const taskPath = (item) => `/tasks/${encodeURIComponent(item)}`;
const isItem = (item) => typeof item === "string" && WORK_ITEM_RE.test(item);

/** `{ event, cue, id, jobId, item, host }` -> its path: on its task where it has one, else opened in the list. A login's sign-in goes to its steps, on `host`. */
export function needAddressOf({ event, cue = null, id = null, jobId = null, item = null, host = null }) {
	if (event === "done") return isItem(item) ? taskPath(item) : REQUESTS_PATH;
	if (event === "late") return isItem(item) ? `${taskPath(item)}#${TASK_WHEN_ANCHOR}` : REQUESTS_PATH;
	// A machine's own page leads with it.
	if (event === "machine") return typeof jobId === "string" ? `/fleet/host?name=${encodeURIComponent(jobId)}` : REQUESTS_PATH;
	if (event === "fault") return typeof jobId === "string" ? `/parked/fault?id=${encodeURIComponent(jobId)}` : REQUESTS_PATH;
	if (event === "sign-in") return typeof host === "string" && host !== "" && typeof jobId === "string" ? `/settings/connections/subscriptions/sign-in?host=${encodeURIComponent(host)}&connection=${encodeURIComponent(jobId)}` : "/settings/connections/subscriptions";
	// The pull request that takes a merge out is no request of its own yet: the list has it with the automation.
	if (event === "main" && cue === "take-out") return REQUESTS_PATH;
	if (isItem(item)) return `${taskPath(item)}#${TASK_ASK_ANCHOR}`;
	return typeof id === "string" && id !== "" ? `${REQUESTS_PATH}?pick=${requestKeyOf(id)}#${REQUEST_ANCHOR}` : REQUESTS_PATH;
}
