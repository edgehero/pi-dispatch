/**
 * Make a task of a To do (issue #1860, the WorkTodoCalm and WorkNewTaskCalm cards, `DES-LOOK-FIRST`): New task filled with what a To do asks, and the To do's own
 * page saying which task came of it (`@edgehero/pi-dispatch/todo-tasks`).
 *
 * THE WAY THERE is an address with the To do's id and not a word of it (`/tasks/new?todo=`). The words are read here, for an operator's page alone, as the To
 * do's own page reads them. Nothing is made, answered or ended by opening it: the To do waits for its report as before.
 *
 * THE WAY BACK is a note that whoever made the task writes (`new-task-taker.mjs`, and `folder-task-actions.mjs` for a task on a folder). What the page gets is
 * references alone, in a read of its own (`data.todoTasks`) and never among the To do's words: a session that reads requests for a person gets those.
 */
import { askStands, makeQuestionStore } from "@edgehero/pi-dispatch/question-record";
import { isTodo } from "@edgehero/pi-dispatch/question-todo";
import { makeTodoTasks, todoFromOf } from "@edgehero/pi-dispatch/todo-tasks";
import { workItemOfRun } from "./work-view.mjs";

/** The most tasks a To do's page names; past it, it says how many more there are. */
export const TODO_TASKS_SHOWN = 5;
/** The longest title that is put in the form: a line a person reads at once. They may write another. */
export const TODO_TITLE_MAX = 120;

/** The notes over the console's held client; the store of requests is made where it is first read. Nothing here throws. */
export function makeTodoTaskService({ redis, notes = makeTodoTasks({ redis }), questions = null }) {
  let held = questions;
  const store = () => (held ??= makeQuestionStore({ redis }));
  return {
    /** What came of each of these To dos, for the asking that stands now: `{ [id]: [{ how, item }] }`, oldest first, each task once, and none for one nothing came of. Null where Valkey did not answer. */
    async of(ids) {
      try {
        const noted = await notes.on(ids);
        if (noted.size === 0) return {};
        const got = await store().readMany([...noted.keys()]);
        if (!got?.ok) return null;
        const records = new Map(got.records);
        return Object.fromEntries([...noted].flatMap(([id, list]) => {
          const record = records.get(id) ?? null;
          const rows = new Map();
          if (record !== null && record.newer !== true) for (const { how, item, generation } of list) if (askStands(record, generation) && (!rows.has(item) || how === "made")) rows.set(item, how);
          return rows.size === 0 ? [] : [[id, [...rows].map(([item, how]) => ({ how, item }))]];
        }));
      } catch {
        return null;
      }
    },
    /** Whether the To do a form was filled from still asks what the person read: true, false, or `{ unreadable: true }`. */
    async stands(from) {
      try {
        const got = await store().read(from.id);
        if (!got?.ok) return { unreadable: true };
        return Boolean(got.record) && got.newer !== true && isTodo(got.record) && got.record.state === "open" && askStands(got.record, from.generation);
      } catch {
        return { unreadable: true };
      }
    },
    /** A task that is there came of it: "ok", "full" or `{ error }`. A worker writes it for one on a forge. */
    note: (from, task) => notes.note(from, task),
  };
}

// ---- what the form is filled with --------------------------------------------------------------------------------------------

const oneLine = (text) => String(text).replace(/\s+/g, " ").trim();

/**
 * A To do's words as a task's: `{ title, body }`. Its one sentence is the title where it is short enough, else the first one, and then its text stays whole in the
 * body. Under it the steps that are still to do, as what pi wrote of each. What it costs outside, whom it is for and what was reported stay on the To do.
 */
export function todoWords({ text, todo }) {
  const whole = typeof text === "string" ? text.trim() : "";
  const line = oneLine(whole);
  const first = /^.{3,}?[.!?](?=\s)/.exec(line)?.[0] ?? line;
  const chars = [...first.replace(/\.$/, "")];
  const title = chars.length <= TODO_TITLE_MAX ? chars.join("") : `${chars.slice(0, TODO_TITLE_MAX - 1).join("").replace(/\s+\S*$/, "").trimEnd()}…`;
  const steps = (Array.isArray(todo?.steps) ? todo.steps : []).filter((step) => step?.done !== true && typeof step?.text === "string" && step.text.trim() !== "").map((step) => `- ${oneLine(step.text)}`);
  return { title, body: [title === line || title === line.replace(/\.$/, "") ? "" : whole, steps.join("\n")].filter((part) => part !== "").join("\n\n") };
}

const itemOf = (row, words) => { const item = typeof row.resident === "string" ? words?.item : workItemOfRun(row); return typeof item === "string" ? item : null; };
const waits = (row) => row !== null && row !== undefined && isTodo(row.question) && row.question.state === "open" && typeof row.project === "string";

/** Where a To do is and no word of it, `{ place: true, project, item }`, for a part of the page that is drawn again by itself; null where it waits no more. */
export const todoPlace = (row, words = null) => (waits(row) ? { place: true, project: row.project, item: itemOf(row, words) } : null);

/**
 * What New task has of the To do its address names: `{ id, generation, project, item, title, body }`, `item` the task it is on, or null. `{ gone: true }` where no such
 * To do waits now, and `{ unread: true }` where that was not read. `row` is the request as every list has it, and `words` its own, as an operator reads them.
 */
export function todoForForm(row, words) {
  const from = waits(row) ? todoFromOf({ id: row.question.id, generation: row.question.generation }) : null;
  if (from === null) return { gone: true };
  if (words === null || words === undefined || words.todo === undefined || words.todo === null) return { unread: true };
  return { ...from, project: row.project, item: itemOf(row, words), ...todoWords(words) };
}

// ---- in a preview ------------------------------------------------------------------------------------------------------------

/** A To do as a form names it, `<id>:<generation>`, or null. */
export const todoFieldOf = (value) => {
  const m = /^([a-f0-9]{64}):([1-9][0-9]{0,15})$/.exec(typeof value === "string" ? value : "");
  return m === null ? null : todoFromOf({ id: m[1], generation: Number(m[2]) });
};
export const todoField = ({ id, generation }) => `${id}:${generation}`;

/** What a To do's page says once the task is there, before it is made. */
export const TODO_TASK_LINE = "The To do it comes from stays open, and names this task once it is there";
export const TODO_TASK_GONE = "The To do it comes from is not open any more, so it does not name this task";

/**
 * What a form's `todo` is to a preview: null where it names none, `{ refusal }` for one that is none or could not be asked after, else `{ from, said }`, `from` null where the To do does not ask this any
 * more. That holds no task back: it is made, and the preview says that no To do names it.
 */
export async function todoTaskFor(value, ctx) {
  if (value === undefined) return null;
  const from = todoFieldOf(value);
  if (from === null) return { refusal: "todo must name a To do as New task's own form does, or be left out. Nothing was made" };
  const stands = typeof ctx.a.todoTasks?.stands === "function" ? await ctx.a.todoTasks.stands(from) : { unreadable: true };
  if (stands?.unreadable) return { refusal: "the To do this task comes from could not be read, so whether it would name it is not known. Nothing was made", status: 503, state: "valkey" };
  return stands ? { from, said: TODO_TASK_LINE } : { from: null, said: TODO_TASK_GONE };
}
