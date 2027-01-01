/**
 * Which tasks were made from a To do (issue #1860, `DES-LOOK-FIRST`, `REQ-LOOK-FIRST`): a person presses Make a task of it on a To do, and its page says from then
 * on what came of that: "Made into api#171", or "Added to api#166" where the words went on a task that was there.
 *
 * ONLY WHAT IS THERE IS NOTED. Whoever made the task says so once it stands: the worker after the forge answered with the issue or took the comment
 * (`new-task-taker.mjs`), the console for a task on a folder, which it keeps itself. An ask that was refused, that nobody took or that nobody knows the end of
 * leaves nothing here, so a To do never names a task that may not be there.
 *
 * A KEY OF ITS OWN beside the request's record, which an older worker reads and writes as it always did. A hash: a field is the asking the person read and
 * the task, so a second try of the same note changes nothing, and two tasks made at once both stand. It holds references alone, no word of the To do or
 * of the task.
 *
 * WHICH ASKING (`askStands`). The same key may ask for something else later. So each note says which asking it was for, and the reader keeps those that stand.
 *
 * A leaf the console bundles: no forge client here.
 */
import { LOCAL_ITEM_RE } from "./local-item.mjs";
import { TODO_TASKS_KEPT_MS } from "./retention.mjs";
import { WORK_FORGE_ITEM_RE } from "./work-record.mjs";

export const TODO_TASKS_PREFIX = "todo:tasks:";
/** The most that are kept for one To do; past it a note is not written. */
export const TODO_TASKS_MAX = 50;
/** How a task came of it: made from it, or its words added to one that was there. */
export const TODO_TASK_HOW = Object.freeze(["made", "added"]);

const ID_RE = /^[a-f0-9]{64}$/;
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const generationOk = (v) => Number.isSafeInteger(v) && v > 0;
const itemOk = (v) => typeof v === "string" && v === v.toLowerCase() && !v.includes("!") && (WORK_FORGE_ITEM_RE.test(v) || LOCAL_ITEM_RE.test(v));

export const todoTasksKey = (id, prefix = TODO_TASKS_PREFIX) => `${prefix}${id}`;

/** The To do a task is made from, as an ask names it: `{ id, generation }`, the asking the person read. Null for anything else. */
export function todoFromOf(v) {
	return isObject(v) && typeof v.id === "string" && ID_RE.test(v.id) && generationOk(v.generation) ? { id: v.id, generation: v.generation } : null;
}

/** One note as it is kept, `{ how, item, generation, at }`, or null for a later release's or a value nobody here wrote. */
export function todoTaskOf(raw) {
	let v;
	try {
		v = JSON.parse(raw ?? "null");
	} catch {
		return null;
	}
	if (!isObject(v) || v.v !== 1 || !TODO_TASK_HOW.includes(v.how) || !itemOk(v.item) || !generationOk(v.generation) || !Number.isSafeInteger(v.at)) return null;
	return { how: v.how, item: v.item, generation: v.generation, at: v.at };
}

// The first note of a task stands: one that was made from the To do and got more of its words later was made from it.
const NOTE_SCRIPT = `
if redis.call("HEXISTS", KEYS[1], ARGV[1]) == 0 then
  if redis.call("HLEN", KEYS[1]) >= tonumber(ARGV[3]) then return "full" end
  redis.call("HSET", KEYS[1], ARGV[1], ARGV[2])
end
redis.call("PEXPIRE", KEYS[1], ARGV[4])
return "ok"`;

/** The notes over one Valkey client. `note` never throws: the task stands without it. `on` throws where Valkey did not answer. */
export function makeTodoTasks({ redis, now = Date.now, prefix = TODO_TASKS_PREFIX }) {
	return {
		/** `item` was made from the To do `from`, or got its words: "ok", "full", or `{ error }`. */
		async note(from, { how, item }) {
			const todo = todoFromOf(from);
			const name = typeof item === "string" ? item.toLowerCase() : null;
			if (todo === null || !TODO_TASK_HOW.includes(how) || !itemOk(name)) return { error: "note-invalid" };
			try {
				return String(await redis.eval(NOTE_SCRIPT, 1, todoTasksKey(todo.id, prefix), `${todo.generation}:${name}`, JSON.stringify({ v: 1, how, item: name, generation: todo.generation, at: now() }), String(TODO_TASKS_MAX), String(TODO_TASKS_KEPT_MS)));
			} catch (error) {
				return { error: error?.code ?? "valkey" };
			}
		},
		/** What is noted of each of `ids`, oldest first: a map without the ones that have none. */
		async on(ids) {
			const wanted = [...new Set(ids)].filter((id) => typeof id === "string" && ID_RE.test(id));
			const all = await Promise.all(wanted.map((id) => redis.hgetall(todoTasksKey(id, prefix))));
			return new Map(wanted.map((id, i) => [id, Object.values(all[i] ?? {}).map(todoTaskOf).filter((t) => t !== null).sort((a, b) => a.at - b.at)]).filter(([, list]) => list.length > 0));
		},
	};
}
