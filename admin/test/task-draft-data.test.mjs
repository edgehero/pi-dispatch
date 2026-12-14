// Issue #1358 part 2: a confirmed draft queues the one job that names it, on the shared queue, and says whether it may have left.
import assert from "node:assert/strict";
import { test } from "node:test";
import { enqueueTaskDraft } from "../src/task-draft-data.mjs";

const ID = "0123456789abcdef";
const queues = (add = async () => {}) => {
  const added = [];
  const opened = [];
  const queueFn = (_connection, { name }) => { opened.push(name); return { name, add: async (kind, data, opts) => { added.push({ kind, data, opts }); await add(); }, close: async () => {} }; };
  return { added, opened, opts: { url: "redis://127.0.0.1:1/0", queueFn, parseConnectionFn: () => ({}) } };
};

test("one job that names the draft and holds none of its words, under the draft's own id, with one attempt", async () => {
  const q = queues();
  assert.deepEqual(await enqueueTaskDraft(ID, q.opts), { ok: true, jobId: `task-draft-${ID}` });
  assert.deepEqual([q.opened, q.added.length], [["pi-jobs"], 1]);
  const [{ kind, data, opts }] = q.added;
  assert.deepEqual([kind, Object.keys(data).sort(), data.taskDraft, opts.jobId, opts.attempts], ["task-draft", ["dataVersion", "kind", "taskDraft"], { id: ID }, `task-draft-${ID}`, 1]);
});

test("a queue that did not answer is told apart: certainly not queued, and perhaps", async () => {
  assert.deepEqual(await enqueueTaskDraft(ID, queues(async () => { throw new Error("connection reset"); }).opts), { unknown: true });
  assert.deepEqual(await enqueueTaskDraft(ID, { url: "redis://127.0.0.1:1/0", connectTimeoutMs: 200 }), { unreachable: true });
});
