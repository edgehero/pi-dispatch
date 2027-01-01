import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { makeRedisClient } from "../src/connection.mjs";
import { TODO_TASKS_KEPT_MS, WORK_KEPT_MS } from "../src/retention.mjs";
import { askOf, wordless } from "../src/new-task.mjs";
import { TODO_TASKS_MAX, makeTodoTasks, todoFromOf, todoTaskOf, todoTasksKey } from "../src/todo-tasks.mjs";

// Issue #1860 (REQ-LOOK-FIRST, DES-LOOK-FIRST): which tasks were made from a To do, noted once each and only by whoever made them.

const url = process.env.VALKEY_TEST_URL;
const skip = url ? false : "VALKEY_TEST_URL not set";
const ID = "a".repeat(64), OTHER = "b".repeat(64);

test("a To do is named by its record and the asking a person read, and a note is read back only whole", () => {
	assert.deepEqual(todoFromOf({ id: ID, generation: 2, more: "x" }), { id: ID, generation: 2 });
	for (const bad of [null, "x", [], {}, { id: ID }, { id: "A".repeat(64), generation: 1 }, { id: ID, generation: 0 }, { id: ID, generation: "1" }, { id: [ID], generation: 1 }]) assert.equal(todoFromOf(bad), null, JSON.stringify(bad));
	const note = { v: 1, how: "made", item: "github:acme/api#171", generation: 1, at: 5 };
	assert.deepEqual(todoTaskOf(JSON.stringify(note)), { how: "made", item: "github:acme/api#171", generation: 1, at: 5 });
	assert.equal(todoTaskOf(JSON.stringify({ ...note, item: "local:web#12" })).item, "local:web#12", "a task on a folder");
	for (const bad of [null, "", "{", "[]", ...[{ v: 2 }, { how: "ended" }, { item: "github:acme/api!171" }, { item: "github:Acme/api#1" }, { item: "https://x" }, { item: 5 }, { generation: 0 }, { at: "now" }].map((over) => JSON.stringify({ ...note, ...over }))]) assert.equal(todoTaskOf(bad), null, String(bad));
	assert.ok(TODO_TASKS_KEPT_MS > WORK_KEPT_MS, "a To do may wait longer than any record of work is kept");
});

test("an ask carries the To do through every state of it, and one that names none is an ask all the same", () => {
	const ask = { v: 1, id: "0123456789abcdef", at: "2027-01-01T00:00:00.000Z", state: "pending", mode: "open", project: "web", member: "github:acme/web", by: "ops", same: "c".repeat(64), title: "T", body: "B" };
	const todo = { id: ID, generation: 3 };
	const read = askOf(JSON.stringify({ ...ask, todo }));
	assert.deepEqual([read.v, read.todo], [1, todo], "no new version: an earlier release's host makes the task, and the To do says nothing");
	assert.deepEqual(wordless(read).todo, todo, "the page that says what became of it leads back to the same form");
	for (const bad of ["x", {}, { id: ID }, { id: ID, generation: -1 }]) assert.deepEqual([askOf(JSON.stringify({ ...ask, todo: bad })).title, askOf(JSON.stringify({ ...ask, todo: bad })).todo], ["T", undefined], "nothing waits for it");
	const start = { ...ask, mode: "item", ref: "github:acme/web#1", automation: { index: 0, digest: "d".repeat(64), flow: "fix", labels: ["pi"] }, todo };
	assert.equal(askOf(JSON.stringify(start))?.todo, undefined, "Start it makes no task");
});

test("each task is noted once for the asking it was made for, the first note stands, and none of it is a word of the To do", { skip }, async (t) => {
	const redis = makeRedisClient(url);
	const prefix = `test-todo-tasks-${randomUUID()}:`;
	t.after(async () => { const keys = await redis.keys(`${prefix}*`); if (keys.length > 0) await redis.del(...keys); redis.disconnect(); });
	let at = 1_000;
	const notes = makeTodoTasks({ redis, prefix, now: () => (at += 1) });
	const from = { id: ID, generation: 1 };
	assert.deepEqual([...(await notes.on([ID, OTHER, "x"]))], [], "one nothing came of says nothing");
	assert.equal(await notes.note(from, { how: "made", item: "github:Acme/api#171" }), "ok");
	assert.equal(await notes.note(from, { how: "added", item: "github:acme/api#166" }), "ok");
	// Tried again after the worker stalled, and more words on the one that was made from it.
	assert.equal(await notes.note(from, { how: "added", item: "github:acme/api#171" }), "ok");
	assert.equal(await notes.note({ id: ID, generation: 4 }, { how: "made", item: "local:web#12" }), "ok");
	assert.deepEqual((await notes.on([ID])).get(ID).map((n) => [n.how, n.item, n.generation]), [["made", "github:acme/api#171", 1], ["added", "github:acme/api#166", 1], ["made", "local:web#12", 4]]);
	const left = await redis.pttl(todoTasksKey(ID, prefix));
	assert.ok(left > TODO_TASKS_KEPT_MS - 60_000 && left <= TODO_TASKS_KEPT_MS);
	for (const [f, task] of [[{ id: "x", generation: 1 }, { how: "made", item: "github:a/b#1" }], [from, { how: "made", item: "github:a/b!1" }], [from, { how: "x", item: "github:a/b#1" }], [from, { how: "made", item: null }]]) assert.deepEqual(await notes.note(f, task), { error: "note-invalid" });
	// A value nobody here wrote is not drawn, and takes the others with it nowhere.
	await redis.hset(todoTasksKey(ID, prefix), "x", "{");
	assert.equal((await notes.on([ID])).get(ID).length, 3);
	const many = { id: OTHER, generation: 1 };
	for (let n = 1; n <= TODO_TASKS_MAX; n += 1) assert.equal(await notes.note(many, { how: "made", item: `github:acme/api#${n}` }), "ok");
	assert.equal(await notes.note(many, { how: "made", item: "github:acme/api#999" }), "full");
	assert.equal(await notes.note(many, { how: "made", item: "github:acme/api#1" }), "ok", "one that is there is no new one");
	const away = makeTodoTasks({ redis: { eval: async () => { throw Object.assign(new Error("x"), { code: "ECONNRESET" }); } } });
	assert.deepEqual(await away.note(from, { how: "made", item: "github:a/b#1" }), { error: "ECONNRESET" }, "never thrown: the task stands");
});
