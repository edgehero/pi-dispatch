/**
 * A person's answer to what a task on a folder asked (issue #1474, `REQ-FOLDER-TASK`, `DES-QUESTION-RECORD-IS-THE-TRUTH`): what its preview
 * has to know and what its Confirm writes. A question or a report on a forge goes to the worker as a job; here the console writes it on the
 * question's own record, and the machine that has the folder makes the run that goes on with it (`folder-task-taker.mjs`), so an answer is
 * never in a queue that could lose it, and two of them are one compare and set.
 *
 * WHERE PI GOES ON is the person's to say, with the answer: from what it changed so far, on a new copy, or from the folder as it is. It counts
 * once the sandbox that asked is closed; one that still waits goes on in itself, whatever was said.
 */
import { createHash } from "node:crypto";
import { changeSetAside, folderAskedEnd, folderTaskAsks, makeFolderTasks, folderTaskJobId, questionStep } from "@edgehero/pi-dispatch/folder-tasks";
import { localItemOfRecord, localShort, runOfFolderJob } from "@edgehero/pi-dispatch/local-item";
import { makeQuestionStore } from "@edgehero/pi-dispatch/question-record";
import { folderWorkRefusal } from "./folder-task-view.mjs";

const NOTHING = "Nothing was sent";
const UNREAD = `the deployment's Valkey did not answer, so where this task stands is not known. ${NOTHING}`;

/** Whether the task waits on this question: by its own word, whatever runs were made of an answer that came back; or its last run asked it, and its worker could not say so yet. */
const waitsOn = (task, record) => { const asks = folderTaskAsks(task); return (asks?.id === record.id && asks.generation === record.generation) || runOfFolderJob(record.askedRunId) === task.run.n; };

/** `folder` for an answer that is sent again as it was: from where it was to start its run (`start`, question-record.mjs), whatever the page says now. */
export const sentAgainFrom = (folder, start) => (start === undefined || !folder ? folder : { ...folder, fromFolder: start.folder, fromEarlier: start.earlier, uncommitted: start.uncommitted });

/** Why an answer to `record` starts nothing on its task as it stands, a sentence, or null. `task` null where there is none. */
export function folderAnswerRefusal(record, task) {
  const name = localShort(localItemOfRecord(record)) ?? "this task";
  if (task === null) return "this question's task is gone, or a newer release keeps it";
  if (task.closed) return `${name} is over: its change was ${task.closed.how === "applied" ? "applied" : "dropped"}, and its question goes with it`;
  if (!waitsOn(task, record)) return `${name} has run again since pi asked this, so nothing would go on with an answer`;
  if (task.change !== null && task.change.state !== "waiting") return `the change of ${name} is being applied to the folder`;
  return null;
}

/**
 * What an answer to the open question `record` starts, planned: `{ plan }` or `{ refusal, unread? }`. `answer` is what the shared planner judged
 * (`{ decision, choice, text }`, or `{ report }` of a To do), `folder` what came with it: the task service, and whether the next run starts from the
 * folder as it is (`fromFolder`), from an earlier change that was left out once (`fromEarlier`) and with its uncommitted work (`uncommitted`). `waits` whether the sandbox that asked still waits, `reserveOf` prices the run, on the login and the payer of the one that asked (issue #1606).
 */
export async function planFolderAnswer(record, { who, answer, folder, waits, decisionId, reserveOf }) {
  const item = localItemOfRecord(record);
  if (!folder?.tasks || item === null) return { refusal: `a task on a folder is answered on its page in the console. ${NOTHING}` };
  const got = await folder.tasks.read(item);
  if (got.unreadable) return { refusal: UNREAD, unread: true };
  const no = folderAnswerRefusal(record, got.task);
  if (no !== null) return { refusal: `${no}. ${NOTHING}` };
  // As `writeFolderAnswer` tells it, where its worker could not yet: whose change the run that asked left out is part of what is planned.
  const task = questionStep(got.task, got.task.run.n, { id: record.id, generation: record.generation }) ?? got.task;
  // Which run changed nothing has nothing to go on from; one whose sandbox waits has said nothing of it yet. An earlier run's change that
  // was left out once is taken up again only where the person says so.
  const over = task.run.state === "ended";
  const on = folder.fromFolder === true || (over && (task.change === null || (changeSetAside(task) && folder.fromEarlier !== true))) ? "folder" : "change";
  const look = folder.uncommitted === true ? await folder.tasks.look(task.folder, { exact: true }) : null;
  const stays = look === null ? null : folderWorkRefusal(look);
  if (stays !== null) return { refusal: `${stays}. ${NOTHING}` };
  // What the folder holds now against what pi changed: a run on top of it has pi's version of a file both changed.
  const seen = on === "change" && task.change !== null ? await folder.tasks.change(task) : null;
  // The very change they are shown: a later one, or an older one where this is lost, is not what they answered for.
  const base = { on, ...(over && on === "change" ? { of: task.change.n } : {}), uncommitted: look !== null, ...(look === null ? {} : { work: look.work.digest }) };
  return { task, look, seen, plan: {
    folder: true, forge: "local", target: item, n: task.run.n, continuation: folderTaskJobId(item, task.run.n + 1), decisionId, by: who, base, over, lost: folderAskedEnd(task), ...(waits ? { waits: true } : {}), ...answer,
    reserve: await reserveOf({ ...task.options, kind: "local", folder: task.folder, flow: task.flow }),
  } };
}

/**
 * Write the answer a plan of `planFolderAnswer` holds, `write` the caller's own bounded write (`storeWrite`'s): the record's compare and set is the one
 * judge, so of two people the first counts. The task is told of its question first where its worker could not say it, since the machine that
 * has the folder finds an answer by its task.
 */
export async function writeFolderAnswer(plan, { redis, now, write }) {
  const { item, id, generation } = { item: plan.target, id: plan.id, generation: plan.generation };
  const out = await write(async (client) => {
    await makeFolderTasks({ redis: client }).step(item, (t) => questionStep(t, plan.n, { id, generation }));
    return makeQuestionStore({ redis: client, now }).answer({ id, generation, decisionId: plan.decisionId, actor: { kind: "operator", id: createHash("sha256").update(plan.by).digest("hex") }, by: plan.by, base: plan.base, continuation: plan.continuation, ...(plan.report !== undefined ? { report: plan.report } : { decision: plan.decision, choice: plan.choice?.key ?? null, text: plan.text }) });
  });
  if (out.ok) return { ok: true, jobIds: [] };
  if (out.silent) return out.silent;
  const what = plan.report === undefined ? "question" : "To do";
  if (out.refused === "question-already-answered") return { invalid: `this ${what} was ${plan.report === undefined ? "answered" : "reported"} already (on another console, or by an earlier confirm); nothing more was sent` };
  if (out.refused === "question-photo-missing") return { invalid: `the photo is not kept any more: one that is not reported goes after an hour. Add it again. ${NOTHING}` };
  return { invalid: `the ${what} changed since the preview (asked again, or closed); reload it. ${NOTHING}` };
}
