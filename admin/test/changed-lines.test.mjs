import assert from "node:assert/strict";
import test from "node:test";
import { CHANGED_LINES_MAX, changedLinesOf } from "../src/changed-lines.mjs";

const call = (tool, args, more = {}) => ({ kind: "tool-call", tool, text: JSON.stringify(args), truncated: false, line: args.path ?? null, call: "c1", ...more });
const signs = (got) => got.lines.map((l) => `${l.sign}${l.text}`);

test("#1713 an edit gives its file, the lines it takes out and the lines it adds, and never one that stayed", () => {
  const got = changedLinesOf(call("edit", { path: "src/format.ts", edits: [{ oldText: "a\nold\nkeep\nz", newText: "a\nnew\nkeep\nmore\nz" }] }));
  assert.deepEqual(signs(got), ["-old", "+new", "+more"]);
  assert.deepEqual({ path: got.path, added: got.added, removed: got.removed, cut: got.cut }, { path: "src/format.ts", added: 2, removed: 1, cut: false });
});

test("#1713 several edits of one call are added up, in their order", () => {
  const got = changedLinesOf(call("edit", { path: "a", edits: [{ oldText: "one", newText: "" }, { oldText: "two", newText: "2\n3" }] }));
  assert.deepEqual(signs(got), ["-one", "-two", "+2", "+3"]);
  assert.deepEqual([got.added, got.removed], [2, 2]);
});

test("#1713 a write counts what it writes and says that what stood there is not known", () => {
  const got = changedLinesOf(call("write", { path: "b.md", content: "x\n\ny\n" }));
  assert.deepEqual([got.added, got.removed], [3, null]);
  assert.equal(changedLinesOf(call("write", { path: "empty", content: "" })).added, 0);
});

test("#1713 a call that was cut, or is not the tool's shape, keeps its file and no count, never a 0", () => {
  const cut = changedLinesOf(call("edit", { path: "long.ts", edits: [{ oldText: "a", newText: "b" }] }, { truncated: true }));
  assert.deepEqual(cut, { path: "long.ts", added: null, removed: null, lines: [], cut: true });
  for (const text of ["{\"path\":\"x\",\"edits\":[", "[]", "null", "{\"path\":\"x\"}", "{\"path\":\"x\",\"edits\":[]}", "{\"path\":\"x\",\"edits\":[{\"oldText\":1,\"newText\":\"b\"}]}", null]) {
    const got = changedLinesOf({ kind: "tool-call", tool: "edit", text, truncated: false, line: "short" });
    assert.deepEqual([got.added, got.removed, got.cut], [null, null, true], String(text));
  }
  assert.equal(changedLinesOf({ kind: "tool-call", tool: "write", text: "{", truncated: false, line: null }).path, null);
});

test("#1713 only a call of a tool that changes a file is read", () => {
  assert.equal(changedLinesOf(call("bash", { command: "sed -i s/a/b/ x" })), null);
  assert.equal(changedLinesOf({ kind: "tool-result", tool: "edit", text: "{}" }), null);
  assert.equal(changedLinesOf(null), null);
});

test("#1713 what is drawn is bounded and the counts are not", () => {
  const got = changedLinesOf(call("write", { path: "big", content: "l\n".repeat(CHANGED_LINES_MAX + 5) }));
  assert.deepEqual([got.lines.length, got.added, got.cut], [CHANGED_LINES_MAX, CHANGED_LINES_MAX + 5, true]);
  const many = (c) => Array.from({ length: 600 }, (_, i) => `${c}${i}`).join("\n");
  const far = changedLinesOf(call("edit", { path: "far", edits: [{ oldText: many("a"), newText: many("b") }] }));
  assert.deepEqual([far.added, far.removed], [600, 600]);
});
